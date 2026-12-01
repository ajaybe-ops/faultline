"""Persistence helpers. All functions take an explicit session."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from ..engine.models import ArchitectureSpec, ScenarioSpec, utcnow
from ..models.db import ArchitectureRow, ComparisonRow, SimulationRow


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def create_architecture(session: Session, spec: ArchitectureSpec) -> ArchitectureRow:
    row = ArchitectureRow(
        id=spec.id,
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
    session: Session, architecture_id: str, spec: ArchitectureSpec
) -> ArchitectureRow | None:
    row = session.get(ArchitectureRow, architecture_id)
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


def delete_architecture(session: Session, architecture_id: str) -> bool:
    row = session.get(ArchitectureRow, architecture_id)
    if row is None:
        return False
    session.delete(row)
    session.commit()
    return True


def get_architecture(session: Session, architecture_id: str) -> ArchitectureRow | None:
    return session.get(ArchitectureRow, architecture_id)


def list_architectures(
    session: Session, limit: int = 50, offset: int = 0
) -> list[ArchitectureRow]:
    stmt = (
        select(ArchitectureRow)
        .order_by(desc(ArchitectureRow.updated_at))
        .limit(limit)
        .offset(offset)
    )
    return list(session.scalars(stmt))


def count_architectures(session: Session) -> int:
    return int(session.scalar(select(func.count()).select_from(ArchitectureRow)) or 0)


def create_simulation(
    session: Session,
    *,
    architecture: ArchitectureSpec,
    scenario: ScenarioSpec,
    name: str,
    architecture_id: str | None,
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
    )
    session.add(row)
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
    if row is None:
        return
    row.status = "completed"
    row.progress = 1.0
    row.result = result
    row.summary_json = summary
    row.completed_at = utcnow()
    row.error = None
    session.commit()


def mark_failed(session: Session, simulation_id: str, error: str) -> None:
    row = session.get(SimulationRow, simulation_id)
    if row is None:
        return
    row.status = "failed"
    row.error = error[:8000]
    row.completed_at = utcnow()
    session.commit()


def get_simulation(session: Session, simulation_id: str) -> SimulationRow | None:
    return session.get(SimulationRow, simulation_id)


def list_simulations(
    session: Session,
    *,
    limit: int = 20,
    offset: int = 0,
    status: str | None = None,
    architecture_id: str | None = None,
) -> list[SimulationRow]:
    stmt = select(SimulationRow).order_by(desc(SimulationRow.created_at))
    if status:
        stmt = stmt.where(SimulationRow.status == status)
    if architecture_id:
        stmt = stmt.where(SimulationRow.architecture_id == architecture_id)
    stmt = stmt.limit(limit).offset(offset)
    return list(session.scalars(stmt))


def count_simulations(session: Session, status: str | None = None) -> int:
    stmt = select(func.count()).select_from(SimulationRow)
    if status:
        stmt = stmt.where(SimulationRow.status == status)
    return int(session.scalar(stmt) or 0)


def recent_completed(session: Session, limit: int = 20) -> list[SimulationRow]:
    stmt = (
        select(SimulationRow)
        .where(SimulationRow.status == "completed")
        .order_by(desc(SimulationRow.created_at))
        .limit(limit)
    )
    return list(session.scalars(stmt))


def save_comparison(
    session: Session,
    *,
    name: str,
    scenario: ScenarioSpec,
    result: dict,
) -> ComparisonRow:
    row = ComparisonRow(
        id=new_id("cmp"),
        name=name,
        scenario=scenario.model_dump(mode="json"),
        result=result,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def get_comparison(session: Session, comparison_id: str) -> ComparisonRow | None:
    return session.get(ComparisonRow, comparison_id)


def list_comparisons(session: Session, limit: int = 20) -> list[ComparisonRow]:
    stmt = select(ComparisonRow).order_by(desc(ComparisonRow.created_at)).limit(limit)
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
