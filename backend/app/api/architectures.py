"""Architecture CRUD and validation endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..billing.paywall import AccountContext, current_account
from ..engine.models import ArchitectureSpec, InjectionSpec
from ..engine.validation import validate_architecture
from ..services import repository
from ..services.database import get_session
from .schemas import ArchitecturePayload, ArchitectureValidateRequest

router = APIRouter(prefix="/api/architectures", tags=["architectures"])


def _to_spec(payload: ArchitecturePayload, architecture_id: str | None = None) -> ArchitectureSpec:
    spec = ArchitectureSpec(
        name=payload.name,
        description=payload.description,
        nodes=payload.nodes,
        edges=payload.edges,
    )
    if architecture_id:
        spec.id = architecture_id
    return spec


def _spec_from_row(row) -> ArchitectureSpec:
    return ArchitectureSpec.model_validate(row.spec)


@router.get("")
def list_architectures(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    rows = repository.list_architectures(
        session, limit=limit, offset=offset, account_id=account.account_id
    )
    items = []
    for row in rows:
        spec = _spec_from_row(row)
        report = validate_architecture(spec)
        items.append(
            {
                "id": row.id,
                "name": row.name,
                "description": row.description,
                "version": row.version,
                "node_count": len(spec.nodes),
                "edge_count": len(spec.edges),
                "updated_at": row.updated_at,
                "created_at": row.created_at,
                "valid": report.valid,
                "error_count": len(report.errors),
                "warning_count": len(report.warnings),
            }
        )
    return {
        "items": items,
        "total": repository.count_architectures(session, account_id=account.account_id),
        "limit": limit,
        "offset": offset,
    }


@router.post("", status_code=201)
def create_architecture(
    payload: ArchitecturePayload,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    spec = _to_spec(payload)
    # IDs are globally unique in the table, so the existence check is unscoped.
    if repository.get_architecture(session, spec.id) is not None:
        raise HTTPException(status_code=409, detail="architecture id already exists")
    report = validate_architecture(spec)
    row = repository.create_architecture(session, spec, account_id=account.account_id)
    return {
        "architecture": _spec_from_row(row).model_dump(mode="json"),
        "validation": report.model_dump(mode="json"),
    }


@router.post("/validate")
def validate_unsaved(payload: ArchitectureValidateRequest):
    spec = _to_spec(payload.architecture)
    report = validate_architecture(spec, payload.injections)
    return report.model_dump(mode="json")


@router.get("/{architecture_id}")
def get_architecture(
    architecture_id: str,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    row = repository.get_architecture(
        session, architecture_id, account_id=account.account_id
    )
    if row is None:
        raise HTTPException(status_code=404, detail="architecture not found")
    spec = _spec_from_row(row)
    report = validate_architecture(spec)
    return {
        "architecture": spec.model_dump(mode="json"),
        "validation": report.model_dump(mode="json"),
    }


@router.put("/{architecture_id}")
def update_architecture(
    architecture_id: str,
    payload: ArchitecturePayload,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    existing = repository.get_architecture(
        session, architecture_id, account_id=account.account_id
    )
    if existing is None:
        raise HTTPException(status_code=404, detail="architecture not found")
    spec = _to_spec(payload, architecture_id=architecture_id)
    spec.created_at = existing.created_at
    report = validate_architecture(spec)
    row = repository.update_architecture(
        session, architecture_id, spec, account_id=account.account_id
    )
    return {
        "architecture": _spec_from_row(row).model_dump(mode="json"),
        "validation": report.model_dump(mode="json"),
    }


@router.delete("/{architecture_id}", status_code=204)
def delete_architecture(
    architecture_id: str,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    if not repository.delete_architecture(
        session, architecture_id, account_id=account.account_id
    ):
        raise HTTPException(status_code=404, detail="architecture not found")
    return None


@router.post("/{architecture_id}/validate")
def validate_saved(
    architecture_id: str,
    injections: list[InjectionSpec] | None = None,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    row = repository.get_architecture(
        session, architecture_id, account_id=account.account_id
    )
    if row is None:
        raise HTTPException(status_code=404, detail="architecture not found")
    report = validate_architecture(_spec_from_row(row), injections or [])
    return report.model_dump(mode="json")
