"""Persistence helpers. All functions take an explicit session."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from ..engine.models import ArchitectureSpec, ScenarioSpec, utcnow
from ..models.db import (
    ArchitectureRow,
    ComparisonRow,
    SimulationRow,
    UsageEventRow,
)
from ..billing import metering


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def create_architecture(
    session: Session, spec: ArchitectureSpec, account_id: str = "local"
) -> ArchitectureRow:
    row = ArchitectureRow(
        id=spec.id,
        account_id=account_id,
        name=spec.name,
        description=spec.description,
        spec=spec.model_dump(mode="json"),
        version=spec.version,
        created_at=spec.created_at,
        updated_at=spec.updated_at,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def update_architecture(
    session: Session,
    architecture_id: str,
    spec: ArchitectureSpec,
    account_id: str | None = None,
) -> ArchitectureRow | None:
    row = get_architecture(session, architecture_id, account_id=account_id)
    if row is None:
        return None
    spec.id = row.id
    spec.version = row.version + 1
    spec.updated_at = utcnow()
    spec.created_at = row.created_at
    row.name = spec.name
    row.description = spec.description
    row.spec = spec.model_dump(mode="json")
    row.version = spec.version
    row.updated_at = spec.updated_at
    session.commit()
    session.refresh(row)
    return row


def delete_architecture(
    session: Session, architecture_id: str, account_id: str | None = None
) -> bool:
    row = get_architecture(session, architecture_id, account_id=account_id)
    if row is None:
        return False
    session.delete(row)
    session.commit()
    return True


def get_architecture(
    session: Session, architecture_id: str, account_id: str | None = None
) -> ArchitectureRow | None:
    if account_id is None:
        return session.get(ArchitectureRow, architecture_id)
    return session.scalar(
        select(ArchitectureRow).where(
            ArchitectureRow.id == architecture_id,
            ArchitectureRow.account_id == account_id,
        )
    )


def list_architectures(
    session: Session,
    limit: int = 50,
    offset: int = 0,
    account_id: str | None = None,
) -> list[ArchitectureRow]:
    stmt = select(ArchitectureRow).order_by(desc(ArchitectureRow.updated_at))
    if account_id is not None:
        stmt = stmt.where(ArchitectureRow.account_id == account_id)
    stmt = stmt.limit(limit).offset(offset)
    return list(session.scalars(stmt))


def count_architectures(session: Session, account_id: str | None = None) -> int:
    stmt = select(func.count()).select_from(ArchitectureRow)
    if account_id is not None:
        stmt = stmt.where(ArchitectureRow.account_id == account_id)
    return int(session.scalar(stmt) or 0)


def create_simulation(
    session: Session,
    *,
    architecture: ArchitectureSpec,
    scenario: ScenarioSpec,
    name: str,
    architecture_id: str | None,
    account_id: str = "local",
    reserve_credits: bool = False,
) -> SimulationRow:
    row = SimulationRow(
        id=new_id("sim"),
        name=name or scenario.name,
        architecture_id=architecture_id,
        architecture_name=architecture.name,
        architecture_snapshot=architecture.model_dump(mode="json"),
        scenario=scenario.model_dump(mode="json"),
        status="queued",
        progress=0.0,
        account_id=account_id,
    )
    session.add(row)
    if reserve_credits:
        # One transaction: either the run and its reservation both exist, or
        # neither does. The UNIQUE on simulation_id makes a retry impossible.
        metering.reserve(
            session,
            account_id=account_id,
            simulation_id=row.id,
            requests=metering.billable_requests(
                scenario.requests, scenario.warmup_requests
            ),
            architecture=row.architecture_snapshot,
            scenario=row.scenario,
        )
    session.commit()
    session.refresh(row)
    return row


def mark_running(session: Session, simulation_id: str) -> None:
    row = session.get(SimulationRow, simulation_id)
    if row is None:
        return
    row.status = "running"
    row.started_at = utcnow()
    session.commit()


def set_progress(session: Session, simulation_id: str, progress: float) -> None:
    row = session.get(SimulationRow, simulation_id)
    if row is None or row.status not in ("queued", "running"):
        return
    row.progress = max(0.0, min(1.0, progress))
    session.commit()


def mark_completed(
    session: Session, simulation_id: str, result: dict, summary: dict
) -> None:
    row = session.get(SimulationRow, simulation_id)
    if row is None or row.status == "completed":
        return  # idempotent: a retry cannot double-bill

    row.status = "completed"
    row.progress = 1.0
    row.result = result
    row.summary_json = summary
    row.completed_at = utcnow()
    row.error = None

    # Same transaction as the status flip. If this raises, neither the
    # completion nor the metering change is committed.
    metering.finalize(session, simulation_id=simulation_id, result=result)
    session.commit()


def mark_failed(session: Session, simulation_id: str, error: str) -> None:
    row = session.get(SimulationRow, simulation_id)
    if row is None:
        return
    row.status = "failed"
    row.error = error[:8000]
    row.completed_at = utcnow()
    metering.release(session, simulation_id=simulation_id)
    session.commit()


def get_simulation(
    session: Session, simulation_id: str, account_id: str | None = None
) -> SimulationRow | None:
    if account_id is None:
        return session.get(SimulationRow, simulation_id)
    return session.scalar(
        select(SimulationRow).where(
            SimulationRow.id == simulation_id,
            SimulationRow.account_id == account_id,
        )
    )


def list_simulations(
    session: Session,
    *,
    limit: int = 20,
    offset: int = 0,
    status: str | None = None,
    architecture_id: str | None = None,
    account_id: str | None = None,
) -> list[SimulationRow]:
    stmt = select(SimulationRow).order_by(desc(SimulationRow.created_at))
    if status:
        stmt = stmt.where(SimulationRow.status == status)
    if architecture_id:
        stmt = stmt.where(SimulationRow.architecture_id == architecture_id)
    if account_id is not None:
        stmt = stmt.where(SimulationRow.account_id == account_id)
    stmt = stmt.limit(limit).offset(offset)
    return list(session.scalars(stmt))


def count_simulations(
    session: Session, status: str | None = None, account_id: str | None = None
) -> int:
    stmt = select(func.count()).select_from(SimulationRow)
    if status:
        stmt = stmt.where(SimulationRow.status == status)
    if account_id is not None:
        stmt = stmt.where(SimulationRow.account_id == account_id)
    return int(session.scalar(stmt) or 0)


def recent_completed(
    session: Session, limit: int = 20, account_id: str | None = None
) -> list[SimulationRow]:
    stmt = select(SimulationRow).where(SimulationRow.status == "completed")
    if account_id is not None:
        stmt = stmt.where(SimulationRow.account_id == account_id)
    stmt = stmt.order_by(desc(SimulationRow.created_at)).limit(limit)
    return list(session.scalars(stmt))


def save_comparison(
    session: Session,
    *,
    name: str,
    scenario: ScenarioSpec,
    result: dict,
    account_id: str = "local",
    bill: bool = False,
    credits: int = 0,
    requests: int = 0,
    config_sha256: str = "",
) -> ComparisonRow:
    row = ComparisonRow(
        id=new_id("cmp"),
        name=name,
        scenario=scenario.model_dump(mode="json"),
        result=result,
        account_id=account_id,
    )
    session.add(row)
    if bill:
        session.add(
            UsageEventRow(
                id=f"use_{uuid.uuid4().hex[:12]}",
                account_id=account_id,
                simulation_id=f"cmp:{row.id}",
                credits=credits,
                requests=requests,
                config_sha256=config_sha256 or "0" * 64,
                engine_version=metering.engine_version(),
                stripe_state="pending",
            )
        )
    session.commit()
    session.refresh(row)
    return row


def get_comparison(
    session: Session, comparison_id: str, account_id: str | None = None
) -> ComparisonRow | None:
    if account_id is None:
        return session.get(ComparisonRow, comparison_id)
    return session.scalar(
        select(ComparisonRow).where(
            ComparisonRow.id == comparison_id,
            ComparisonRow.account_id == account_id,
        )
    )


def list_comparisons(
    session: Session, limit: int = 20, account_id: str | None = None
) -> list[ComparisonRow]:
    stmt = select(ComparisonRow)
    if account_id is not None:
        stmt = stmt.where(ComparisonRow.account_id == account_id)
    stmt = stmt.order_by(desc(ComparisonRow.created_at)).limit(limit)
    return list(session.scalars(stmt))


def compact_summary(result: dict) -> dict:
    """Small projection stored next to a simulation for fast listings."""
    summary = result.get("summary", {})
    nodes = result.get("nodes", {})
    root_causes = result.get("root_causes", [])
    return {
        "summary": summary,
        "nodes": {
            node_id: {
                "label": node.get("label"),
                "type": node.get("type"),
                "status": node.get("status"),
                "failure_rate": node.get("failure_rate"),
                "p95_latency_ms": node.get("p95_latency_ms"),
                "breaker_state": node.get("breaker_state"),
            }
            for node_id, node in nodes.items()
        },
        "root_causes": root_causes[:3],
        "failed_components": summary.get("failed_components", []),
        "wall_time_ms": result.get("wall_time_ms"),
    }


def utc_stamp() -> datetime:
    return utcnow()
