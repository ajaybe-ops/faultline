"""Cross-tenant isolation for the cloud build.

These tests override ``current_account`` with two different accounts and assert
that list/get endpoints never return the other tenant's rows. The same code
runs with ``account_id='local'`` in the OSS build, where every row is local and
behaviour is unchanged.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.billing.paywall import AccountContext, current_account
from app.main import app
from app.models.db import (
    ArchitectureRow,
    Base,
    ComparisonRow,
    SimulationRow,
)
from app.services.database import get_session


def _rows() -> list:
    snapshot = {"name": "Test architecture", "nodes": [], "edges": []}
    return [
        ArchitectureRow(
            id="arch_a", account_id="acct_a", name="A", spec=snapshot
        ),
        ArchitectureRow(
            id="arch_b", account_id="acct_b", name="B", spec=snapshot
        ),
        SimulationRow(
            id="sim_a",
            account_id="acct_a",
            name="A run",
            architecture_snapshot=snapshot,
            scenario={"seed": 42},
            status="completed",
            summary_json={"summary": {"success_rate": 1.0}},
            result={"seed": 42},
        ),
        SimulationRow(
            id="sim_b",
            account_id="acct_b",
            name="B run",
            architecture_snapshot=snapshot,
            scenario={"seed": 42},
            status="completed",
            summary_json={"summary": {"success_rate": 1.0}},
            result={"seed": 42},
        ),
        ComparisonRow(
            id="cmp_a",
            account_id="acct_a",
            name="A compare",
            scenario={"seed": 42},
            result={"winner": "A"},
        ),
        ComparisonRow(
            id="cmp_b",
            account_id="acct_b",
            name="B compare",
            scenario={"seed": 42},
            result={"winner": "B"},
        ),
    ]


@pytest.fixture()
def tenant_client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as seed_session:
        seed_session.add_all(_rows())
        seed_session.commit()

    def override_session():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    def override_account() -> AccountContext:
        return AccountContext(
            account_id="acct_a",
            plan="free",
            credits_included=100,
            lane="shared",
        )

    app.dependency_overrides[get_session] = override_session
    app.dependency_overrides[current_account] = override_account
    # No ``with``: skip app lifespan so this does not start a second runner.
    client = TestClient(app)
    try:
        yield client
    finally:
        client.close()
        app.dependency_overrides.clear()


def test_architectures_are_scoped(tenant_client: TestClient):
    body = tenant_client.get("/api/architectures").json()
    assert [item["id"] for item in body["items"]] == ["arch_a"]
    assert body["total"] == 1
    assert tenant_client.get("/api/architectures/arch_b").status_code == 404
    assert tenant_client.get("/api/architectures/arch_a").status_code == 200


def test_simulations_and_reports_are_scoped(tenant_client: TestClient):
    body = tenant_client.get("/api/simulations").json()
    assert [item["id"] for item in body["items"]] == ["sim_a"]
    assert body["total"] == 1
    assert tenant_client.get("/api/simulations/sim_b").status_code == 404
    assert tenant_client.get("/api/simulations/sim_a").status_code == 200

    reports = tenant_client.get("/api/reports").json()
    assert [item["id"] for item in reports["items"]] == ["sim_a"]
    assert reports["total"] == 1
    assert tenant_client.get("/api/reports/sim_b").status_code == 404


def test_comparisons_and_overview_are_scoped(tenant_client: TestClient):
    body = tenant_client.get("/api/simulations/comparisons").json()
    assert [item["id"] for item in body["items"]] == ["cmp_a"]
    assert (
        tenant_client.get("/api/simulations/comparisons/cmp_b").status_code == 404
    )

    overview = tenant_client.get("/api/overview").json()
    assert overview["totals"]["simulations"] == 1
    assert overview["totals"]["architectures"] == 1
    assert [run["id"] for run in overview["recent"]] == ["sim_a"]
