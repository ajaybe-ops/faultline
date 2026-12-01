"""Command Center aggregation and service health."""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..billing.paywall import AccountContext, current_account
from ..config import settings
from ..services import repository
from ..services.database import engine, get_session

router = APIRouter(prefix="/api", tags=["overview"])


@router.get("/health")
def health():
    return {
        "status": "ok",
        "service": "faultline-api",
        "version": settings.version,
        "database": engine.dialect.name,
        "engine": {
            "name": "faultline deterministic discrete-event engine",
            "model": "directed graph · per-attempt RNG streams · event heap",
            "simulated_data": True,
        },
        "time": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/overview")
def overview(
    session: Session = Depends(get_session),
    account: AccountContext = Depends(current_account),
):
    completed = repository.recent_completed(
        session, limit=24, account_id=account.account_id
    )
    pairs = [
        (row, row.summary_json.get("summary", {}))
        for row in completed
        if row.summary_json and row.summary_json.get("summary")
    ]
    summaries = [summary for _, summary in pairs]
    total_simulations = repository.count_simulations(
        session, account_id=account.account_id
    )
    active = repository.count_simulations(
        session, status="running", account_id=account.account_id
    ) + repository.count_simulations(
        session, status="queued", account_id=account.account_id
    )
    architectures = repository.count_architectures(
        session, account_id=account.account_id
    )

    mean_resilience = (
        round(
            sum(float(s.get("resilience_score") or 0) for s in summaries)
            / len(summaries),
            1,
        )
        if summaries
        else None
    )
    failing = [
        s
        for row, s in pairs
        if (s.get("failed") or 0) > 0 and (row.scenario or {}).get("injections")
    ]
    recovered = [s for s in failing if s.get("recovery_time_ms") is not None]
    recovery_success_rate = (
        round(len(recovered) / len(failing), 4) if failing else None
    )

    latest = completed[0] if completed else None
    failed_components: list[dict] = []
    if latest and latest.summary_json:
        compact_nodes = latest.summary_json.get("nodes", {})
        for node_id in latest.summary_json.get("failed_components", []):
            node = compact_nodes.get(node_id, {})
            failed_components.append(
                {
                    "id": node_id,
                    "label": node.get("label", node_id),
                    "status": node.get("status", "failed"),
                    "simulation_id": latest.id,
                }
            )

    health_counts: dict[str, Counter] = defaultdict(Counter)
    labels: dict[str, str] = {}
    for row in completed:
        compact_nodes = (row.summary_json or {}).get("nodes", {})
        for node_id, node in compact_nodes.items():
            label = node.get("label", node_id)
            labels[node_id] = label
            health_counts[node_id][node.get("status", "healthy")] += 1
    system_health = [
        {
            "node_id": node_id,
            "label": labels[node_id],
            "healthy": counts.get("healthy", 0),
            "degraded": counts.get("degraded", 0),
            "failed": counts.get("failed", 0),
            "recovering": counts.get("recovering", 0),
            "isolated": counts.get("isolated", 0),
            "observed_in": sum(counts.values()),
        }
        for node_id, counts in health_counts.items()
    ]
    system_health.sort(
        key=lambda item: (
            item["failed"] + item["isolated"],
            item["degraded"],
        ),
        reverse=True,
    )

    hotspot_totals: dict[str, dict] = {}
    for row in completed:
        for cause in (row.summary_json or {}).get("root_causes", []):
            entry = hotspot_totals.setdefault(
                cause.get("node_id", "unknown"),
                {
                    "node_id": cause.get("node_id", "unknown"),
                    "label": cause.get("label", cause.get("node_id", "unknown")),
                    "originated_failures": 0,
                    "impacted_failures": 0,
                    "simulations": 0,
                },
            )
            entry["originated_failures"] += cause.get("originated_failures", 0)
            entry["impacted_failures"] += cause.get("impacted_failures", 0)
            entry["simulations"] += 1
    hotspots = sorted(
        hotspot_totals.values(),
        key=lambda item: (item["originated_failures"], item["impacted_failures"]),
        reverse=True,
    )[:6]

    activity: dict[str, dict] = {}
    for row in completed:
        key = row.created_at.date().isoformat()
        bucket = activity.setdefault(
            key, {"date": key, "simulations": 0, "success_rate_sum": 0.0}
        )
        summary = (row.summary_json or {}).get("summary", {})
        bucket["simulations"] += 1
        bucket["success_rate_sum"] += float(summary.get("success_rate") or 0)
    activity_rows = [
        {
            "date": key,
            "simulations": value["simulations"],
            "success_rate": round(value["success_rate_sum"] / value["simulations"], 4),
        }
        for key, value in sorted(activity.items())
    ]

    recent = []
    for row in completed[:8]:
        summary = (row.summary_json or {}).get("summary", {})
        recent.append(
            {
                "id": row.id,
                "name": row.name,
                "architecture_name": row.architecture_name,
                "created_at": row.created_at,
                "seed": (row.scenario or {}).get("seed"),
                "success_rate": summary.get("success_rate"),
                "resilience_score": summary.get("resilience_score"),
                "p95_latency_ms": summary.get("latency_p95_ms"),
                "recovery_time_ms": summary.get("recovery_time_ms"),
                "failed_components": summary.get("failed_components", []),
                "status": row.status,
            }
        )

    return {
        "data_source": "simulation",
        "simulated": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "totals": {
            "simulations": total_simulations,
            "architectures": architectures,
            "active_experiments": active,
            "resilience_score": mean_resilience,
            "recovery_success_rate": recovery_success_rate,
            "failed_components": len(failed_components),
            "requests_simulated": sum(int(s.get("requests_total") or 0) for s in summaries),
            "failures_observed": sum(int(s.get("failed") or 0) for s in summaries),
        },
        "failed_component_details": failed_components,
        "system_health": system_health,
        "hotspots": hotspots,
        "activity": activity_rows,
        "recent": recent,
        "methodology": {
            "resilience_score": (
                "100 × measured success rate; reduced to 85% when recovery took "
                "longer than 10 s and to 60% when the system never recovered."
            ),
            "availability": "Measured success rate of the simulated request cohort.",
            "recovery_success_rate": (
                "Share of simulations with failures where at least one request "
                "succeeded after the final injection window."
            ),
        },
    }
