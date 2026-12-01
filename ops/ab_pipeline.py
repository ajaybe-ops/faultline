"""Build, validate, and run the FAULTLINE remediation A/B experiment.

This produces the JSON artifacts consumed by the API and the console scripts:

    ops/architecture-a.json   original architecture (single VDB, starved fallback)
    ops/architecture-b.json   remediated architecture (replica + cache + budgeted fallback)
    ops/scenario-seed42.json  one scenario object shared by both arms
    ops/compare-request.json  POST /api/simulations/compare payload
    ops/ab-results.json       measured output of this particular run

Run from the repository root:

    backend/.venv/Scripts/python.exe ops/ab_pipeline.py
    # or: cd backend && .venv/Scripts/python.exe ../ops/ab_pipeline.py

Everything is simulated. The numbers written here are engine output for the
scenario below, not production telemetry.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.engine.analysis import run_simulation  # noqa: E402
from app.engine.models import (  # noqa: E402
    ArchitectureSpec,
    CircuitBreakerConfig,
    ComponentType,
    EdgeSpec,
    InjectionKind,
    InjectionSpec,
    RecoveryCurve,
    RetryPolicy,
    ScenarioSpec,
    SimulationResult,
)
from app.engine.validation import validate_architecture  # noqa: E402
from app.scenarios.library import (  # noqa: E402
    embedding,
    gateway,
    llm,
    retriever,
    validator,
    vector_db,
    _node,
)
from app.services.comparison import compare_architectures  # noqa: E402

OPS = ROOT / "ops"
OPS.mkdir(exist_ok=True)

# ---------------------------------------------------------------------------
# Shared scenario: seed 42, combined vector-DB latency + LLM timeout.
# The original injection plan can be substituted verbatim; keep the seed.
# ---------------------------------------------------------------------------

INJECTIONS = [
    InjectionSpec(
        id="inj-vdb-down",
        kind=InjectionKind.DB_UNAVAILABLE,
        target="vdb",
        label="Primary vector DB unavailable",
        severity=1.0,
        probability=1.0,
        start_s=4,
        duration_s=12,
    ),
    InjectionSpec(
        id="inj-llm-timeout",
        kind=InjectionKind.TIMEOUT,
        target="llm",
        label="Primary LLM timeout storm",
        severity=0.90,
        probability=1.0,
        start_s=4,
        duration_s=14,
    ),
]


def scenario(request_timeout_ms: int = 12_000, seed: int = 42) -> ScenarioSpec:
    return ScenarioSpec(
        name="Vector DB outage + LLM timeout",
        description=(
            "Primary vector DB is unavailable for 12 s while the primary LLM "
            "times out 90% of calls for 14 s. The fallback must be reachable "
            "inside the request deadline and retrieval must survive the outage."
        ),
        seed=seed,
        requests=520,
        arrival_rate_rps=20,
        duration_s=40,
        request_timeout_ms=request_timeout_ms,
        warmup_requests=20,
        # Deliberately large working set: a tiny set would let the cache hide
        # the primary outage, so the replica would never be exercised.
        query_working_set=4_096,
        injections=INJECTIONS,
    )


def edge(source: str, target: str) -> EdgeSpec:
    return EdgeSpec(id=f"e-{source}-{target}", source=source, target=target)


# ---------------------------------------------------------------------------
# A: the flawed original — no replica, no cache, retries starve the fallback.
# ---------------------------------------------------------------------------


def architecture_a() -> ArchitectureSpec:
    nodes = [
        gateway(),
        embedding(),
        vector_db(),  # timeout 150 ms, no breaker
        retriever(),
        llm(
            fallback_id="llm_backup",
            timeout_ms=4_000,
            retry=RetryPolicy(max_attempts=5, backoff_ms=300, budget_ratio=1.0),
            circuit_breaker=CircuitBreakerConfig(enabled=False),
            failure_domain="llm",
        ),
        _node(
            "llm_backup",
            "LLM Fallback Provider",
            ComponentType.FALLBACK,
            1_140,
            320,
            latency_ms=840,
            latency_sigma=0.4,
            availability=0.995,
            timeout_ms=4_500,
            concurrency=24,
            queue_limit=64,
            queue_timeout_ms=2_500,
            cost_per_call=0.0032,
            tokens_per_call=1_400,
            token_limit=8_000,
            retry=RetryPolicy(max_attempts=2, backoff_ms=400, budget_ratio=0.7),
            circuit_breaker=CircuitBreakerConfig(
                enabled=True, failure_threshold=5, cooldown_ms=5_000
            ),
            failure_domain="llm",  # same domain as the primary: correlated risk
        ),
        validator(),
    ]
    edges = [
        edge("gateway", "embedding"),
        edge("embedding", "vdb"),
        edge("vdb", "retriever"),
        edge("retriever", "llm"),
        edge("llm", "validator"),
    ]
    return ArchitectureSpec(
        name="A · Original architecture",
        description="Single vector DB, no cache, fallback starved by primary retries.",
        nodes=nodes,
        edges=edges,
    )


# ---------------------------------------------------------------------------
# B: replica + read-through cache + deadline-budgeted fallback.
# ---------------------------------------------------------------------------


def architecture_b() -> ArchitectureSpec:
    # Failover sizing: 20 rps x ~1.5 s fallback p95 x 2x headroom = 60 -> 64.
    fallback_concurrency = 64
    nodes = [
        gateway(),
        embedding(),
        vector_db(
            timeout_ms=2_000,
            failure_domain="vdb-primary",
            concurrency=96,
            queue_limit=256,
        ),
        vector_db(
            "vdb_replica",
            "Vector DB Replica",
            480,
            timeout_ms=2_000,
            failure_domain="vdb-replica",
            concurrency=96,
            queue_limit=256,
        ),
        _node(
            "cache",
            "Retrieval Cache",
            ComponentType.CACHE,
            620,
            320,
            latency_ms=8,
            latency_sigma=0.2,
            availability=0.9995,
            timeout_ms=500,
            concurrency=256,
            queue_limit=1_024,
            queue_timeout_ms=200,
            cache_ttl_ms=300_000,
            cache_capacity=4_096,
            failure_domain="cache",
        ),
        retriever(dependency_mode="any", failure_domain="retrieval"),
        llm(
            fallback_id="llm_backup",
            timeout_ms=3_000,
            retry=RetryPolicy(max_attempts=2, backoff_ms=200, budget_ratio=0.5),
            circuit_breaker=CircuitBreakerConfig(
                enabled=True, failure_threshold=4, cooldown_ms=8_000
            ),
            failure_domain="llm-primary",
        ),
        _node(
            "llm_backup",
            "LLM Fallback Provider",
            ComponentType.FALLBACK,
            1_140,
            320,
            latency_ms=840,
            latency_sigma=0.4,
            availability=0.999,
            timeout_ms=3_000,
            concurrency=fallback_concurrency,
            queue_limit=256,
            queue_timeout_ms=2_000,
            cost_per_call=0.0032,
            tokens_per_call=1_400,
            token_limit=8_000,
            retry=RetryPolicy(max_attempts=2, backoff_ms=300, budget_ratio=0.4),
            circuit_breaker=CircuitBreakerConfig(
                enabled=True, failure_threshold=5, cooldown_ms=5_000
            ),
            failure_domain="llm-fallback",
        ),
        validator(min_quality=0.55),
    ]
    edges = [
        edge("gateway", "embedding"),
        edge("embedding", "vdb"),
        edge("embedding", "vdb_replica"),
        # Read-through cache: a hit on `cache` skips its dependency (vdb).
        edge("vdb", "cache"),
        # Failover: cache (primary path) first, replica second, `any` accepts either.
        edge("cache", "retriever"),
        edge("vdb_replica", "retriever"),
        edge("retriever", "llm"),
        edge("llm", "validator"),
    ]
    return ArchitectureSpec(
        name="B · Replicated & budgeted",
        description=(
            "VDB replica with any-mode failover, read-through cache, and a "
            "fallback that fits inside the 12 s request deadline."
        ),
        nodes=nodes,
        edges=edges,
    )


# ---------------------------------------------------------------------------
# Reporting
# ---------------------------------------------------------------------------


def _node_view(result: SimulationResult, node_id: str) -> dict:
    node = result.nodes.get(node_id)
    if node is None:
        return {}
    return {
        "calls": node.calls,
        "successes": node.successes,
        "failures": node.failures,
        "failure_rate": node.failure_rate,
        "originated": node.originated_failures,
        "reasons": node.failure_reasons,
        "breaker": node.breaker_state,
        "fallback_activations": node.fallback_activations,
        "cache_hits": node.cache_hits,
        "p95_ms": node.p95_latency_ms,
        "status": node.status,
    }


def fatal_requests_for(result: SimulationResult, node_id: str) -> int:
    """Failed requests whose causal chain contains the node.

    This is the metric that matters for a redundancy fix: the failed primary
    still *originates* failures, but they should no longer kill requests.
    """
    return sum(
        1
        for request in result.requests
        if not request.success
        and any(failure.get("node_id") == node_id for failure in request.failure_chain)
    )


def summarize(label: str, result: SimulationResult) -> dict:
    s = result.summary
    return {
        "label": label,
        "seed": result.scenario.seed,
        "requests_measured": s.requests_measured,
        "failed": s.failed,
        "success_rate": s.success_rate,
        "resilience_score": s.resilience_score,
        "recovery_time_ms": s.recovery_time_ms,
        "p95_ms": s.latency_p95_ms,
        "degraded_successes": s.degraded_successes,
        "failed_components": s.failed_components,
        "fallback_activations": s.fallback_activations,
        "vdb_fatal_requests": fatal_requests_for(result, "vdb"),
        "nodes": {
            nid: _node_view(result, nid)
            for nid in ("vdb", "vdb_replica", "cache", "retriever", "llm", "llm_backup")
        },
    }


def pct(value: float | None) -> str:
    return "—" if value is None else f"{value:.1%}"


def main() -> dict:
    a = architecture_a()
    b = architecture_b()

    report_a = validate_architecture(a, INJECTIONS)
    report_b = validate_architecture(b, INJECTIONS)
    for name, report in (("A", report_a), ("B", report_b)):
        print(f"\n{name} validation: valid={report.valid}")
        for issue in report.errors:
            print(f"  ERROR   {issue.code}: {issue.message}")
        for issue in report.warnings:
            print(f"  warning {issue.code}: {issue.message}")
    if not (report_a.valid and report_b.valid):
        raise SystemExit("architecture did not validate; refusing to run")

    shared = scenario(12_000)
    original_budget = scenario(8_000)

    print("\nRunning A at original 8 s deadline, A at 12 s, and B at 12 s ...")
    a8 = run_simulation(a, original_budget)
    a12 = run_simulation(a, shared)
    b12 = run_simulation(b, shared)

    # The platform's compare endpoint runs both arms under one scenario object.
    comparison = compare_architectures(a, b, shared, "A/B · seed 42 remediation")

    rows = [summarize("A @ 8000 ms (original)", a8), summarize("A @ 12000 ms", a12), summarize("B @ 12000 ms", b12)]
    for row in rows:
        print(
            f"\n{row['label']}: success={pct(row['success_rate'])} "
            f"failed={row['failed']} score={row['resilience_score']} "
            f"recovery={row['recovery_time_ms']} ms p95={row['p95_ms']:.0f} ms"
        )
        for nid in ("vdb", "vdb_replica", "cache", "llm", "llm_backup"):
            view = row["nodes"][nid]
            if not view:
                continue
            reasons = ", ".join(f"{k}={v}" for k, v in sorted(view["reasons"].items())) or "none"
            print(
                f"  {nid:<12} calls={view['calls']:<5} fail={view['failures']:<5} "
                f"rate={pct(view['failure_rate']):<7} origin={view['originated']:<5} "
                f"breaker={view['breaker']:<10} status={view['status']:<10} "
                f"reasons[{reasons}]"
            )

    # Acceptance gates measured on the fair comparison: same seed + same deadline.
    # Note: `originated_failures` at a failed primary does NOT drop when you add
    # a replica — the primary still originates failures. The gate must measure
    # request-level impact instead.
    base_fatal = fatal_requests_for(a12, "vdb") or 1
    new_fatal = fatal_requests_for(b12, "vdb")
    impact_drop = 1.0 - (new_fatal / base_fatal)
    fallback = b12.nodes["llm_backup"]
    fallback_success = (
        fallback.successes / fallback.calls if fallback.calls else 0.0
    )
    uncovered_failed = [
        node_id
        for node_id in b12.summary.failed_components
        if node_id not in {"vdb", "llm", "vdb_replica"}
        and b12.nodes[node_id].fallback_activations == 0
    ]
    gates = {
        "vdb_fatal_request_impact_drop_ge_70pct": {
            "value": round(impact_drop, 4),
            "baseline_failed_requests": base_fatal,
            "candidate_failed_requests": new_fatal,
            "pass": impact_drop >= 0.70,
        },
        "fallback_success_ge_80pct": {
            "value": round(fallback_success, 4),
            "calls": fallback.calls,
            "pass": fallback.calls > 0 and fallback_success >= 0.80,
        },
        "overall_success_ge_95pct": {
            "value": b12.summary.success_rate,
            "pass": b12.summary.success_rate >= 0.95,
        },
        "p95_within_request_deadline": {
            "value": b12.summary.latency_p95_ms,
            "deadline_ms": shared.request_timeout_ms,
            "pass": b12.summary.latency_p95_ms < shared.request_timeout_ms,
        },
        "recovery_le_10s": {
            "value": b12.summary.recovery_time_ms,
            "pass": b12.summary.recovery_time_ms is not None
            and b12.summary.recovery_time_ms <= 10_000,
        },
        "no_uncovered_failed_components": {
            "value": b12.summary.failed_components,
            "uncovered": uncovered_failed,
            "pass": not uncovered_failed,
        },
    }

    print("\nAcceptance gates (B vs A at the same 12 s deadline):")
    for key, gate in gates.items():
        print(f"  {'PASS' if gate['pass'] else 'FAIL'}  {key}: {gate['value']}")

    payload = {
        "note": (
            "Simulated engine output. Seed 42. Reproducible with the same "
            "architecture JSON and scenario JSON."
        ),
        "validation": {
            "a": report_a.model_dump(mode="json"),
            "b": report_b.model_dump(mode="json"),
        },
        "runs": rows,
        "comparison": {
            "verdict": comparison.verdict,
            "winner": comparison.winner,
            "deltas": comparison.deltas,
        },
        "gates": gates,
    }
    (OPS / "ab-results.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")

    # API payload: only name/description/nodes/edges are accepted per arm.
    def arm(spec: ArchitectureSpec) -> dict:
        return {
            "name": spec.name,
            "description": spec.description,
            "nodes": [n.model_dump(mode="json") for n in spec.nodes],
            "edges": [e.model_dump(mode="json") for e in spec.edges],
        }

    files = {
        "architecture-a.json": arm(a),
        "architecture-b.json": arm(b),
        "scenario-seed42.json": shared.model_dump(mode="json"),
        "compare-request.json": {
            "name": "A/B · seed 42 remediation",
            "architecture_a": arm(a),
            "architecture_b": arm(b),
            "scenario": shared.model_dump(mode="json"),
        },
    }
    for filename, data in files.items():
        (OPS / filename).write_text(json.dumps(data, indent=2), encoding="utf-8")
        print(f"wrote ops/{filename}")

    print("\nwrote ops/ab-results.json")
    return payload


if __name__ == "__main__":
    main()
