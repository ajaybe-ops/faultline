"""Simulation execution, polling, event access, and A/B comparison."""

from __future__ import annotations

import threading
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..config import settings
from ..billing.metering import (
    billable_requests,
    credits_for_comparison,
    credits_for_requests,
    hash_config,
)
from ..billing.paywall import AccountContext, current_account, enforce_credits
from ..engine.models import ArchitectureSpec, ScenarioSpec
from ..engine.validation import validate_architecture
from ..services import repository, runner
from ..services.comparison import compare_architectures
from ..services.database import get_session
from .schemas import ArchitecturePayload, CompareRequest, SimulationCreateRequest

router = APIRouter(prefix="/api/simulations", tags=["simulations"])

# Comparisons run inline and are CPU-bound. Bound how many can run at once in
# this process; extra requests get 503 instead of contending for the GIL.
_compare_slots = (
    threading.BoundedSemaphore(settings.compare_concurrency)
    if settings.compare_concurrency > 0
    else None
)


def _payload_to_spec(payload: ArchitecturePayload) -> ArchitectureSpec:
    return ArchitectureSpec(
        name=payload.name,
        description=payload.description,
        nodes=payload.nodes,
        edges=payload.edges,
    )


def _resolve_architecture(
    session: Session,
    architecture_id: str | None,
    payload: ArchitecturePayload | None,
    account_id: str,
) -> tuple[ArchitectureSpec, str | None]:
    if architecture_id:
        row = repository.get_architecture(
            session, architecture_id, account_id=account_id
        )
        if row is None:
            raise HTTPException(status_code=404, detail="architecture not found")
        return ArchitectureSpec.model_validate(row.spec), row.id
    assert payload is not None
    return _payload_to_spec(payload), None


def _simulation_meta(row) -> dict[str, Any]:
    return {
        "id": row.id,
        "name": row.name,
        "status": row.status,
        "progress": row.progress,
        "architecture_id": row.architecture_id,
        "architecture_name": row.architecture_name,
        "error": row.error,
        "created_at": row.created_at,
        "started_at": row.started_at,
        "completed_at": row.completed_at,
    }


@router.post("", status_code=202)
def create_simulation(
    payload: SimulationCreateRequest,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    if payload.scenario.requests > settings.max_inline_requests:
        raise HTTPException(
            status_code=422,
            detail=f"requests must be <= {settings.max_inline_requests}",
        )
    # 402 before any work is queued. Variable cost, so it is checked here
    # rather than in a dependency that cannot see the request body. Bill the
    # same measured size the reservation will use, so a run that fits the
    # remaining quota is not refused because warmup was counted twice.
    enforce_credits(
        session,
        account,
        credits_for_requests(
            billable_requests(payload.scenario.requests, payload.scenario.warmup_requests)
        ),
    )
    architecture, architecture_id = _resolve_architecture(
        session, payload.architecture_id, payload.architecture, account.account_id
    )
    report = validate_architecture(architecture, payload.scenario.injections)
    if not report.valid:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "invalid_architecture",
                "message": "architecture cannot be simulated",
                "errors": [issue.model_dump() for issue in report.errors],
                "warnings": [issue.model_dump() for issue in report.warnings],
            },
        )
    if not runner.has_capacity():
        raise HTTPException(
            status_code=429,
            detail={
                "code": "capacity_saturated",
                "message": "simulation capacity saturated; retry shortly",
            },
            headers={"Retry-After": "5"},
        )
    row = repository.create_simulation(
        session,
        architecture=architecture,
        scenario=payload.scenario,
        name=payload.name,
        architecture_id=architecture_id,
        account_id=account.account_id,
        reserve_credits=not account.local,
    )
    try:
        runner.submit(row.id)
    except runner.QueueFullError as exc:
        repository.mark_failed(session, row.id, "queue full at admission")
        raise HTTPException(
            status_code=429,
            detail={
                "code": "capacity_saturated",
                "message": "simulation capacity saturated; retry shortly",
            },
            headers={"Retry-After": "5"},
        ) from exc
    return {
        "simulation": _simulation_meta(row),
        "warnings": [issue.model_dump() for issue in report.warnings],
        "poll": f"/api/simulations/{row.id}",
        "events": f"/api/simulations/{row.id}/events",
    }


@router.get("")
def list_simulations(
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    status: str | None = Query(None, pattern="^(queued|running|completed|failed)$"),
    architecture_id: str | None = None,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    rows = repository.list_simulations(
        session,
        limit=limit,
        offset=offset,
        status=status,
        architecture_id=architecture_id,
        account_id=account.account_id,
    )
    items = []
    for row in rows:
        summary = (row.summary_json or {}).get("summary")
        items.append(
            {
                **_simulation_meta(row),
                "seed": (row.scenario or {}).get("seed"),
                "summary": summary,
                "failed_components": (summary or {}).get("failed_components", []),
            }
        )
    return {
        "items": items,
        "total": repository.count_simulations(
            session, status, account_id=account.account_id
        ),
        "limit": limit,
        "offset": offset,
    }


@router.get("/comparisons")
def list_comparisons(
    limit: int = Query(20, ge=1, le=100),
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    rows = repository.list_comparisons(
        session, limit=limit, account_id=account.account_id
    )
    return {
        "items": [
            {
                "id": row.id,
                "name": row.name,
                "created_at": row.created_at,
                "scenario": row.scenario,
                "winner": row.result.get("winner"),
                "verdict": row.result.get("verdict"),
            }
            for row in rows
        ]
    }


@router.get("/comparisons/{comparison_id}")
def get_comparison(
    comparison_id: str,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    row = repository.get_comparison(
        session, comparison_id, account_id=account.account_id
    )
    if row is None:
        raise HTTPException(status_code=404, detail="comparison not found")
    return {"comparison": row.result, "id": row.id, "created_at": row.created_at}


@router.get("/{simulation_id}")
def get_simulation(
    simulation_id: str,
    include_timeline: bool = False,
    include_requests: bool = False,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    row = repository.get_simulation(
        session, simulation_id, account_id=account.account_id
    )
    if row is None:
        raise HTTPException(status_code=404, detail="simulation not found")
    response: dict[str, Any] = {"simulation": _simulation_meta(row), "result": None}
    if row.status == "completed" and row.result:
        result = dict(row.result)
        timeline = result.pop("timeline", [])
        requests = result.pop("requests", [])
        result["event_count"] = len(timeline)
        result["request_count"] = len(requests)
        if include_timeline:
            result["timeline"] = timeline
        if include_requests:
            result["requests"] = requests
        response["result"] = result
    return response


@router.get("/{simulation_id}/events")
def get_events(
    simulation_id: str,
    limit: int = Query(200, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    node_id: str | None = None,
    request_id: int | None = None,
    types: str | None = Query(None, description="comma-separated event types"),
    severity: str | None = Query(None, pattern="^(info|warning|error|success)$"),
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    row = repository.get_simulation(
        session, simulation_id, account_id=account.account_id
    )
    if row is None:
        raise HTTPException(status_code=404, detail="simulation not found")
    if not row.result:
        return {"items": [], "total": 0, "limit": limit, "offset": offset, "status": row.status}
    events = row.result.get("timeline", [])
    allowed_types = {t.strip() for t in types.split(",")} if types else None
    filtered = []
    for event in events:
        if node_id and event.get("node_id") != node_id:
            continue
        if request_id is not None and event.get("request_id") != request_id:
            continue
        if allowed_types and event.get("type") not in allowed_types:
            continue
        if severity and event.get("severity") != severity:
            continue
        filtered.append(event)
    return {
        "items": filtered[offset : offset + limit],
        "total": len(filtered),
        "limit": limit,
        "offset": offset,
        "status": row.status,
    }


@router.get("/{simulation_id}/requests")
def get_requests(
    simulation_id: str,
    limit: int = Query(200, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    success: bool | None = None,
    failed_node: str | None = None,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    row = repository.get_simulation(
        session, simulation_id, account_id=account.account_id
    )
    if row is None:
        raise HTTPException(status_code=404, detail="simulation not found")
    if not row.result:
        return {"items": [], "total": 0, "limit": limit, "offset": offset, "status": row.status}
    requests = row.result.get("requests", [])
    filtered = [
        request
        for request in requests
        if (success is None or request.get("success") is success)
        and (failed_node is None or request.get("failed_node") == failed_node)
    ]
    return {
        "items": filtered[offset : offset + limit],
        "total": len(filtered),
        "limit": limit,
        "offset": offset,
        "status": row.status,
    }


@router.post("/compare")
def compare(
    payload: CompareRequest,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    if payload.scenario.requests > settings.max_compare_requests:
        raise HTTPException(
            status_code=422,
            detail=f"comparison requests must be <= {settings.max_compare_requests}",
        )
    architecture_a, _ = _resolve_architecture(
        session, payload.architecture_a_id, payload.architecture_a, account.account_id
    )
    architecture_b, _ = _resolve_architecture(
        session, payload.architecture_b_id, payload.architecture_b, account.account_id
    )
    # Bill measured (post-warmup) requests per arm, not the requested size.
    measured_per_arm = billable_requests(
        payload.scenario.requests, payload.scenario.warmup_requests
    )
    cost = credits_for_comparison(measured_per_arm, measured_per_arm)
    enforce_credits(session, account, cost)
    if _compare_slots is not None and not _compare_slots.acquire(blocking=False):
        raise HTTPException(
            status_code=503,
            detail={
                "code": "comparison_busy",
                "message": "comparison capacity saturated; retry shortly",
            },
            headers={"Retry-After": "5"},
        )
    try:
        try:
            result = compare_architectures(
                architecture_a,
                architecture_b,
                payload.scenario,
                name=payload.name,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        row = repository.save_comparison(
            session,
            name=result.name,
            scenario=payload.scenario,
            result=result.model_dump(mode="json"),
            account_id=account.account_id,
            bill=not account.local,
            credits=cost,
            requests=measured_per_arm * 2,
            config_sha256=hash_config(
                architecture_a.model_dump(mode="json"),
                payload.scenario.model_dump(mode="json"),
            ),
        )
    finally:
        if _compare_slots is not None:
            _compare_slots.release()
    return {"comparison": result.model_dump(mode="json"), "id": row.id}
