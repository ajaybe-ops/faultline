"""API integration tests: CRUD, async execution, events, reports, compare."""

from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.scenarios.library import (
    basic_rag,
    comparison_scenario,
    hardened,
    single_provider,
)


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def _small_scenario(requests: int = 40, seed: int = 7) -> dict:
    return {
        "name": "API test run",
        "description": "small deterministic run",
        "seed": seed,
        "requests": requests,
        "arrival_rate_rps": 20,
        "duration_s": 20,
        "request_timeout_ms": 8000,
        "warmup_requests": 2,
        "query_working_set": 16,
        "injections": [
            {
                "kind": "outage",
                "target": "llm",
                "severity": 0.9,
                "probability": 1.0,
                "start_s": 1.0,
                "duration_s": 4.0,
            }
        ],
    }


def _wait_for(client: TestClient, simulation_id: str, timeout: float = 20.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        response = client.get(f"/api/simulations/{simulation_id}")
        assert response.status_code == 200
        body = response.json()
        if body["simulation"]["status"] in ("completed", "failed"):
            return body
        time.sleep(0.1)
    raise AssertionError("simulation did not finish in time")


def test_health_and_meta(client):
    health = client.get("/api/health").json()
    assert health["status"] == "ok"
    assert health["engine"]["simulated_data"] is True
    assert client.get("/api").json()["name"] == "FAULTLINE"


def test_architecture_crud_and_validation(client):
    bundle = basic_rag()
    payload = {
        "name": bundle.architecture.name,
        "description": "api test",
        "nodes": [n.model_dump(mode="json") for n in bundle.architecture.nodes],
        "edges": [e.model_dump(mode="json") for e in bundle.architecture.edges],
    }
    created = client.post("/api/architectures", json=payload)
    assert created.status_code == 201
    architecture_id = created.json()["architecture"]["id"]
    assert created.json()["validation"]["valid"] is True

    fetched = client.get(f"/api/architectures/{architecture_id}")
    assert fetched.status_code == 200
    assert len(fetched.json()["architecture"]["nodes"]) == len(payload["nodes"])

    payload["description"] = "updated"
    updated = client.put(f"/api/architectures/{architecture_id}", json=payload)
    assert updated.status_code == 200
    assert updated.json()["architecture"]["version"] == 2

    invalid = {
        "name": "cycle",
        "nodes": [
            {"id": "a", "label": "A", "type": "api_gateway"},
            {"id": "b", "label": "B", "type": "llm"},
        ],
        "edges": [
            {"id": "e1", "source": "a", "target": "b"},
            {"id": "e2", "source": "b", "target": "a"},
        ],
    }
    validation = client.post("/api/architectures/validate", json={"architecture": invalid})
    assert validation.status_code == 200
    assert validation.json()["valid"] is False
    assert any(issue["code"] == "cycle" for issue in validation.json()["errors"])

    deleted = client.delete(f"/api/architectures/{architecture_id}")
    assert deleted.status_code == 204
    assert client.get(f"/api/architectures/{architecture_id}").status_code == 404


def test_simulation_lifecycle_events_and_report(client):
    bundle = basic_rag()
    payload = {
        "name": bundle.architecture.name,
        "nodes": [n.model_dump(mode="json") for n in bundle.architecture.nodes],
        "edges": [e.model_dump(mode="json") for e in bundle.architecture.edges],
    }
    created = client.post("/api/simulations", json={
        "architecture": payload,
        "scenario": _small_scenario(requests=50),
        "name": "API lifecycle",
    })
    assert created.status_code == 202, created.text
    simulation_id = created.json()["simulation"]["id"]
    assert created.json()["simulation"]["status"] in ("queued", "running")

    body = _wait_for(client, simulation_id)
    assert body["simulation"]["status"] == "completed"
    assert body["result"] is not None
    summary = body["result"]["summary"]
    assert summary["simulated"] is True
    assert summary["requests_measured"] == 48
    assert 0 <= summary["success_rate"] <= 1
    assert summary["resilience_score"] >= 0

    events = client.get(f"/api/simulations/{simulation_id}/events?limit=10").json()
    assert events["total"] > 0
    assert len(events["items"]) == 10
    failures = client.get(
        f"/api/simulations/{simulation_id}/events?types=node_failed&limit=5"
    ).json()
    assert all(item["type"] == "node_failed" for item in failures["items"])

    requests = client.get(f"/api/simulations/{simulation_id}/requests?limit=5").json()
    assert len(requests["items"]) == 5

    report_json = client.get(f"/api/reports/{simulation_id}?format=json")
    assert report_json.status_code == 200
    report = report_json.json()
    assert report["data_source"] == "simulation"
    assert report["reproducibility"]["seed"] == 7
    assert len(report["reproducibility"]["config_sha256"]) == 64

    report_md = client.get(f"/api/reports/{simulation_id}?format=markdown")
    assert report_md.status_code == 200
    assert "FAULTLINE — Experiment Report" in report_md.text
    assert "Simulated data" in report_md.text


def test_invalid_architecture_is_rejected_for_simulation(client):
    invalid = {
        "name": "invalid",
        "nodes": [
            {"id": "a", "label": "A", "type": "api_gateway"},
            {"id": "b", "label": "B", "type": "llm"},
        ],
        "edges": [
            {"id": "e1", "source": "a", "target": "b"},
            {"id": "e2", "source": "b", "target": "a"},
        ],
    }
    response = client.post("/api/simulations", json={
        "architecture": invalid,
        "scenario": _small_scenario(requests=5),
    })
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_architecture"


def test_comparison_endpoint(client):
    scenario = comparison_scenario().model_copy(
        update={"requests": 120, "warmup_requests": 5}
    ).model_dump(mode="json")
    response = client.post("/api/simulations/compare", json={
        "architecture_a": single_provider().model_dump(mode="json"),
        "architecture_b": hardened().model_dump(mode="json"),
        "scenario": scenario,
        "name": "API comparison",
    })
    assert response.status_code == 200, response.text
    body = response.json()
    comparison = body["comparison"]
    assert comparison["winner"] in ("a", "b", "tie")
    assert comparison["b"]["summary"]["success_rate"] > comparison["a"]["summary"]["success_rate"]
    assert comparison["deltas"]["success_rate_pp_display"] > 0
    assert "timeline" not in comparison["a"]

    fetched = client.get(f"/api/simulations/comparisons/{body['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["comparison"]["verdict"]


def test_overview_and_examples(client):
    overview = client.get("/api/overview").json()
    assert overview["data_source"] == "simulation"
    assert overview["totals"]["simulations"] >= 1
    assert isinstance(overview["system_health"], list)

    examples = client.get("/api/examples").json()
    assert len(examples["scenarios"]) == 5
    keys = {item["key"] for item in examples["scenarios"]}
    assert {"basic-rag", "multi-provider", "db-outage", "rate-limited-agent", "cascading-failure"} <= keys
    assert "architectures" in examples["comparison"]


def test_validation_errors_are_structured(client):
    response = client.post("/api/simulations", json={"scenario": {"requests": 0}})
    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "validation_error"
    assert body["error"]["details"]


def test_simulation_admission_returns_429_when_saturated(client, monkeypatch):
    from app.api import simulations as simulations_api

    bundle = basic_rag()
    payload = {
        "architecture": {
            "name": bundle.architecture.name,
            "nodes": [n.model_dump(mode="json") for n in bundle.architecture.nodes],
            "edges": [e.model_dump(mode="json") for e in bundle.architecture.edges],
        },
        "scenario": _small_scenario(requests=5),
    }
    monkeypatch.setattr(simulations_api.runner, "has_capacity", lambda: False)
    response = client.post("/api/simulations", json=payload)
    assert response.status_code == 429
    assert response.headers.get("retry-after") == "5"
    assert "capacity" in response.json()["error"]["message"]
