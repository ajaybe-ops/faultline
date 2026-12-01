"""Experiment report endpoints (JSON and Markdown)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy.orm import Session

from ..billing.paywall import AccountContext, current_account
from ..services import repository
from ..services.database import get_session
from ..services.reports import build_report, report_markdown

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.get("")
def list_reports(
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    rows = repository.list_simulations(
        session,
        limit=limit,
        offset=offset,
        status="completed",
        account_id=account.account_id,
    )
    items = []
    for row in rows:
        summary = (row.summary_json or {}).get("summary", {})
        items.append(
            {
                "id": row.id,
                "simulation_id": row.id,
                "name": row.name,
                "architecture_name": row.architecture_name,
                "created_at": row.created_at,
                "seed": (row.scenario or {}).get("seed"),
                "success_rate": summary.get("success_rate"),
                "resilience_score": summary.get("resilience_score"),
                "recovery_time_ms": summary.get("recovery_time_ms"),
                "failed_components": summary.get("failed_components", []),
                "downloads": {
                    "json": f"/api/reports/{row.id}?format=json",
                    "markdown": f"/api/reports/{row.id}?format=markdown",
                },
            }
        )
    return {
        "items": items,
        "total": repository.count_simulations(
            session, status="completed", account_id=account.account_id
        ),
        "limit": limit,
        "offset": offset,
    }


@router.get("/{simulation_id}")
def get_report(
    simulation_id: str,
    format: str = Query("json", pattern="^(json|markdown)$"),
    download: bool = False,
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    row = repository.get_simulation(
        session, simulation_id, account_id=account.account_id
    )
    if row is None:
        raise HTTPException(status_code=404, detail="simulation not found")
    if row.status != "completed" or not row.result:
        raise HTTPException(
            status_code=409,
            detail=f"report unavailable while simulation is {row.status}",
        )
    disposition = "attachment" if download else "inline"
    if format == "markdown":
        markdown = report_markdown(row.result)
        return PlainTextResponse(
            markdown,
            media_type="text/markdown; charset=utf-8",
            headers={
                "Content-Disposition": (
                    f'{disposition}; filename="faultline-report-{simulation_id}.md"'
                )
            },
        )
    report = build_report(row.result)
    return JSONResponse(
        report,
        headers={
            "Content-Disposition": (
                f'{disposition}; filename="faultline-report-{simulation_id}.json"'
            )
        },
    )
