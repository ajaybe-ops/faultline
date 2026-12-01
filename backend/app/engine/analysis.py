"""Derive measured metrics, causality, and recommendations from a run.

Nothing here invents data. Every number is computed from request records,
node counters, or the event log produced by the simulator. Theoretical
reliability estimates are kept in a separate, clearly-labelled block.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from typing import Any

from .breaker import BreakerState
from .models import (
    ArchitectureSpec,
    FailureReason,
    NodeSummary,
    PropagationEdge,
    Recommendation,
    RecoveryEvent,
    RequestRecord,
    RootCause,
    ScenarioSpec,
    SimulationResult,
    Summary,
)
from .simulator import NodeRuntime, SimulationEngine

LIMITATIONS = [
    "All figures are synthetic simulation output, not production telemetry.",
    "Latency is sampled from a median-preserving lognormal distribution; it is "
    "not a trace replay.",
    "Component failures are modelled as independent draws except where a shared "
    "failure_domain or an explicit dependency is configured.",
    "Dependency fan-out is evaluated sequentially, so parallel branch latency is "
    "conservative (sum rather than max).",
    "Cost figures are user-configured estimates, not provider invoices.",
    "The theoretical reliability figure assumes independence and ignores "
    "timeouts, queues, retries and correlated outages.",
]


def percentile(values: list[float], q: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    if len(ordered) == 1:
        return round(ordered[0], 2)
    position = (len(ordered) - 1) * q
    low = math.floor(position)
    high = math.ceil(position)
    if low == high:
        return round(ordered[low], 2)
    blended = ordered[low] + (ordered[high] - ordered[low]) * (position - low)
    return round(blended, 2)


def _mean(values: list[float]) -> float:
    return round(sum(values) / len(values), 2) if values else 0.0


def _node_status(
    runtime: NodeRuntime,
    breaker: Any,
    impacted: int,
) -> tuple[str, str]:
    calls = runtime.calls
    if breaker.enabled and breaker.state is BreakerState.OPEN:
        return "isolated", "circuit breaker is OPEN; calls are fast-failing"
    if breaker.enabled and breaker.state is BreakerState.HALF_OPEN:
        return "recovering", "circuit breaker is HALF_OPEN and probing recovery"
    if calls == 0:
        if impacted > 0:
            return "degraded", "never executed: blocked by upstream failures"
        return "healthy", "no measured calls"
    failure_rate = runtime.failures / calls
    tail = runtime.call_log[max(0, int(len(runtime.call_log) * 0.8)) :]
    tail_failures = sum(1 for _, ok, _ in tail if not ok)
    tail_rate = tail_failures / len(tail) if tail else 0.0
    if failure_rate >= 0.8 or (tail_rate >= 0.6 and len(tail) >= 3):
        return "failed", f"{failure_rate:.0%} of calls failed ({runtime.failures}/{calls})"
    span_start = runtime.call_log[0][0]
    span_end = runtime.call_log[-1][0]
    last_failure_t = max(
        (t for t, ok, _ in runtime.call_log if not ok), default=None
    )
    late_failure = (
        last_failure_t is not None
        and last_failure_t >= span_start + 0.65 * max(0.001, span_end - span_start)
    )
    if late_failure and all(ok for _, ok, _ in runtime.call_log[-3:]):
        return (
            "recovering",
            f"failed earlier ({runtime.failures}/{calls}) but recent calls succeed",
        )
    if runtime.low_quality / max(1, calls) >= 0.2:
        return (
            "degraded",
            f"{runtime.low_quality} of {calls} calls returned low-quality output",
        )
    if failure_rate > 0.02:
        return "degraded", f"{failure_rate:.1%} of calls failed ({runtime.failures}/{calls})"
    return "healthy", f"{runtime.successes}/{calls} calls succeeded"


def _measured_requests(engine: SimulationEngine) -> list[RequestRecord]:
    return [r for r in engine.requests if not r.warmup]


def _summary(
    engine: SimulationEngine,
    measured: list[RequestRecord],
    node_summaries: dict[str, NodeSummary],
) -> Summary:
    total = len(engine.requests)
    count = len(measured)
    succeeded = sum(1 for r in measured if r.success)
    failed = count - succeeded
    success_rate = succeeded / count if count else 0.0
    latencies = [r.latency_ms for r in measured]
    failures = [r for r in measured if not r.success]
    first_failure = min((r.completed_at for r in failures), default=None)
    last_failure = max((r.completed_at for r in failures), default=None)

    first_start = min((r.started_at for r in measured), default=0.0)
    last_end = max((r.completed_at for r in measured), default=0.0)
    window_s = max(0.001, last_end - first_start)

    injection_window = engine.injections.failure_window
    recovery_time_ms: float | None = None
    if injection_window and failed:
        injection_end = injection_window[1]
        after = [
            r.completed_at
            for r in measured
            if r.success and r.completed_at >= injection_end
        ]
        if after:
            recovery_time_ms = round((min(after) - injection_end) * 1000.0, 1)

    resilience = success_rate * 100.0
    if failed and injection_window:
        if recovery_time_ms is None:
            resilience *= 0.6
        elif recovery_time_ms > 10_000:
            resilience *= 0.85

    total_cost = round(sum(r.cost for r in measured), 6)
    degraded = sum(1 for r in measured if r.success and r.quality < 0.7)

    return Summary(
        requests_total=total,
        requests_measured=count,
        succeeded=succeeded,
        failed=failed,
        success_rate=round(success_rate, 4),
        failure_rate=round(1.0 - success_rate, 4),
        availability=round(success_rate, 4),
        latency_p50_ms=percentile(latencies, 0.5),
        latency_p95_ms=percentile(latencies, 0.95),
        latency_p99_ms=percentile(latencies, 0.99),
        latency_avg_ms=_mean(latencies),
        throughput_rps=round(count / window_s, 2),
        goodput_rps=round(succeeded / window_s, 2),
        simulated_window_s=round(window_s, 2),
        first_failure_at_s=round(first_failure, 3) if first_failure is not None else None,
        last_failure_at_s=round(last_failure, 3) if last_failure is not None else None,
        recovery_time_ms=recovery_time_ms,
        total_cost=total_cost,
        cost_per_request=round(total_cost / count, 6) if count else 0.0,
        retries=sum(r.retries for r in measured),
        fallback_activations=sum(1 for r in measured if r.fallback_used),
        circuit_opens=sum(ns.breaker_opens for ns in node_summaries.values()),
        degraded_successes=degraded,
        failed_components=[
            nid
            for nid, ns in node_summaries.items()
            if ns.status in ("failed", "isolated")
        ],
        error_budget_burn_rate=(
            round((1.0 - success_rate) / 0.01, 2) if count else None
        ),
        resilience_score=round(min(100.0, max(0.0, resilience)), 1),
    )


def _node_summaries(
    engine: SimulationEngine,
    measured: list[RequestRecord],
    window_s: float,
) -> dict[str, NodeSummary]:
    impacted_unique: Counter = Counter()
    for request in measured:
        for node_id in {f["node_id"] for f in request.failure_chain}:
            impacted_unique[node_id] += 1

    summaries: dict[str, NodeSummary] = {}
    for node_id, node in engine.nodes.items():
        runtime = engine.runtime[node_id]
        breaker = engine.breakers[node_id]
        status, status_reason = _node_status(
            runtime, breaker, impacted_unique.get(node_id, 0)
        )
        calls = runtime.calls
        summaries[node_id] = NodeSummary(
            id=node_id,
            label=node.label,
            type=node.type,
            calls=calls,
            successes=runtime.successes,
            failures=runtime.failures,
            failure_rate=round(runtime.failures / calls, 4) if calls else 0.0,
            failure_reasons=dict(runtime.failure_reasons),
            retries=runtime.retries,
            avg_latency_ms=_mean(runtime.latencies),
            p50_latency_ms=percentile(runtime.latencies, 0.5),
            p95_latency_ms=percentile(runtime.latencies, 0.95),
            max_latency_ms=round(max(runtime.latencies), 2) if runtime.latencies else 0.0,
            avg_queue_ms=_mean(runtime.queue_times),
            busy_ms=round(runtime.service_ms, 2),
            utilization=(
                round(
                    min(
                        1.0,
                        runtime.service_ms
                        / max(0.001, window_s * 1000.0 * node.concurrency),
                    ),
                    4,
                )
                if calls
                else 0.0
            ),
            breaker_opens=runtime.breaker_opens,
            breaker_state=breaker.state.value,
            fallback_activations=runtime.fallback_activations,
            cache_hits=runtime.cache_hits,
            originated_failures=runtime.originated,
            impacted_failures=impacted_unique.get(node_id, 0),
            cost=round(runtime.cost, 6),
            status=status,  # type: ignore[arg-type]
            status_reason=status_reason,
        )
    return summaries


def _propagation(
    engine: SimulationEngine, measured: list[RequestRecord]
) -> list[PropagationEdge]:
    edges: dict[tuple[str, str], dict[str, Any]] = {}
    for request in measured:
        seen: set[tuple[str, str]] = set()
        for failure in request.failure_chain:
            caused_by = failure.get("caused_by")
            target = failure["node_id"]
            if not caused_by or caused_by == target:
                continue
            key = (caused_by, target)
            if key in seen:
                continue
            seen.add(key)
            entry = edges.setdefault(
                key,
                {"count": 0, "reasons": Counter(), "example": request.id},
            )
            entry["count"] += 1
            entry["reasons"][failure["reason"]] += 1
    return [
        PropagationEdge(
            source=source,
            target=target,
            count=data["count"],
            reasons=dict(data["reasons"]),
            example_request=data["example"],
        )
        for (source, target), data in sorted(
            edges.items(), key=lambda kv: kv[1]["count"], reverse=True
        )
    ]


def _root_causes(
    engine: SimulationEngine, measured: list[RequestRecord]
) -> list[RootCause]:
    originated: Counter = Counter()
    impacted: Counter = Counter()
    reasons: dict[str, Counter] = defaultdict(Counter)
    injection_labels: dict[str, set[str]] = defaultdict(set)
    failure_times: dict[str, list[float]] = defaultdict(list)

    for request in measured:
        seen_origins: set[tuple[str, str]] = set()
        chain_nodes = {f["node_id"] for f in request.failure_chain}
        for failure in request.failure_chain:
            node_id = failure["node_id"]
            reasons[node_id][failure["reason"]] += 1
            failure_times[node_id].append(failure["t"])
            key = (node_id, failure["reason"])
            if failure.get("origin") and key not in seen_origins:
                originated[node_id] += 1
                seen_origins.add(key)
        for node_id in chain_nodes:
            impacted[node_id] += 1

    candidates = [nid for nid in engine.nodes if nid in originated or nid in impacted]
    for node_id in candidates:
        node = engine.nodes[node_id]
        for t in failure_times.get(node_id, []):
            for inj in engine.injections.active_at(node, t):
                injection_labels[node_id].add(inj.label)

    max_score = max(
        (originated[n] * 2.0 + impacted[n] for n in candidates), default=1.0
    )
    root_causes: list[RootCause] = []
    for node_id in candidates:
        node = engine.nodes[node_id]
        score = (originated[node_id] * 2.0 + impacted[node_id]) / max_score
        top_reason = (
            reasons[node_id].most_common(1)[0][0] if reasons[node_id] else "unknown"
        )
        explanation = (
            f"{node.label} originated {originated[node_id]} failed request(s) and "
            f"appeared in {impacted[node_id]} failure chain(s). "
            f"Dominant reason: {top_reason.replace('_', ' ')}."
        )
        if injection_labels[node_id]:
            explanation += (
                " Active injections: " + ", ".join(sorted(injection_labels[node_id])) + "."
            )
        root_causes.append(
            RootCause(
                node_id=node_id,
                label=node.label,
                score=round(score, 3),
                originated_failures=originated[node_id],
                impacted_failures=impacted[node_id],
                failure_reasons=dict(reasons[node_id]),
                injections=sorted(injection_labels[node_id]),
                explanation=explanation,
            )
        )
    return sorted(
        root_causes,
        key=lambda rc: (
            rc.originated_failures,
            rc.impacted_failures,
            rc.score,
            rc.node_id,
        ),
        reverse=True,
    )[:8]


def _recommendations(
    engine: SimulationEngine,
    summary: Summary,
    nodes: dict[str, NodeSummary],
    root_causes: list[RootCause],
) -> list[Recommendation]:
    recs: list[Recommendation] = []
    used: set[str] = set()

    def add(
        rec_id: str,
        title: str,
        category: str,
        priority: str,
        evidence: str,
        action: str,
    ) -> None:
        if rec_id in used:
            return
        used.add(rec_id)
        recs.append(
            Recommendation(
                id=rec_id,
                title=title,
                category=category,  # type: ignore[arg-type]
                priority=priority,  # type: ignore[arg-type]
                evidence=evidence,
                action=action,
            )
        )

    for node_id, ns in nodes.items():
        node = engine.nodes[node_id]
        if ns.failures == 0:
            continue
        if not node.circuit_breaker.enabled and ns.failures >= 3:
            add(
                f"breaker-{node_id}",
                f"Add a circuit breaker to {node.label}",
                "circuit_breaker",
                "high" if ns.failure_rate > 0.2 else "medium",
                f"{ns.failures} of {ns.calls} calls to {node.label} failed "
                f"({ns.failure_rate:.0%}) with no breaker configured.",
                "Enable the circuit breaker and set a failure threshold so "
                "dependent requests fast-fail instead of waiting for timeouts.",
            )
        if node.retry.max_attempts == 1 and ns.failures >= 3:
            add(
                f"retry-{node_id}",
                f"Add bounded retries to {node.label}",
                "retry",
                "medium",
                f"{node.label} has no retries and failed {ns.failures} time(s).",
                "Allow 2-3 attempts with exponential backoff and a retry budget "
                "to avoid amplifying an outage.",
            )
        if not node.fallback_id and ns.failure_rate >= 0.1:
            add(
                f"fallback-{node_id}",
                f"Add a fallback path for {node.label}",
                "redundancy",
                "high",
                f"{ns.failure_rate:.0%} of calls to {node.label} failed and it has "
                "no fallback configured.",
                "Route to a secondary provider, replica, or a degraded-mode "
                "response when the primary fails.",
            )
        if ns.failure_reasons.get("overloaded") or ns.failure_reasons.get("queue_timeout"):
            add(
                f"capacity-{node_id}",
                f"Increase capacity at {node.label}",
                "capacity",
                "high",
                f"{ns.failure_reasons.get('overloaded', 0)} overload rejections and "
                f"{ns.failure_reasons.get('queue_timeout', 0)} queue timeouts observed.",
                "Raise concurrency/queue limits or shed load earlier; verify the "
                "downstream service can absorb the additional concurrency.",
            )
        if ns.failure_reasons.get("timeout") and ns.p95_latency_ms > node.timeout_ms * 0.7:
            add(
                f"timeout-{node_id}",
                f"Revisit the timeout budget for {node.label}",
                "timeout",
                "medium",
                f"p95 latency is {ns.p95_latency_ms:.0f} ms against a "
                f"{node.timeout_ms:.0f} ms timeout, producing "
                f"{ns.failure_reasons.get('timeout', 0)} timeouts.",
                "Either reduce service latency or use a timeout that matches the "
                "request deadline, and pair it with a fallback.",
            )
        if ns.failure_reasons.get("token_exhausted"):
            add(
                f"tokens-{node_id}",
                f"Add token budgeting for {node.label}",
                "capacity",
                "high",
                f"{ns.failure_reasons['token_exhausted']} calls exhausted the token budget.",
                "Reserve context budget, truncate retrieved context, and fail over "
                "to a smaller model when the limit is reached.",
            )
        if ns.status in ("degraded", "recovering") and node.type.value == "retriever":
            add(
                f"quality-{node_id}",
                f"Guard retrieval quality at {node.label}",
                "quality",
                "medium",
                f"{ns.status_reason}. {summary.degraded_successes} request(s) "
                "succeeded with quality below 0.70.",
                "Add a validator threshold, rerank before generation, and serve a "
                "safe refusal or cached answer when quality is low.",
            )

    # Correlated failure domains are a structural risk.
    domains: dict[str, list[str]] = defaultdict(list)
    for node_id, node in engine.nodes.items():
        if node.failure_domain:
            domains[node.failure_domain].append(node_id)
    for domain, members in domains.items():
        failing = [m for m in members if nodes[m].failures > 0]
        if len(failing) >= 2:
            add(
                f"domain-{domain}",
                f"Remove correlated risk in failure domain '{domain}'",
                "redundancy",
                "high",
                f"{len(failing)} components in domain '{domain}' failed together "
                f"({', '.join(failing)}).",
                "Place replicas in a different zone/provider and ensure fallback "
                "routing crosses the failure domain boundary.",
            )

    if summary.success_rate < 0.99:
        add(
            "slo",
            "Success rate is below the 99% SLO assumption",
            "redundancy",
            "high",
            f"Measured success rate is {summary.success_rate:.2%} "
            f"({summary.failed} failed of {summary.requests_measured}).",
            "Address the highest-scoring root cause first; the error-budget burn "
            f"rate is {summary.error_budget_burn_rate}× a 99% SLO.",
        )

    if summary.success_rate >= 0.99 and summary.failed_components:
        add(
            "isolated-covered",
            "Failover covered an isolated component",
            "redundancy",
            "low",
            f"{len(summary.failed_components)} component(s) ended in a failed or "
            f"isolated state ({', '.join(summary.failed_components)}) while the "
            f"overall success rate stayed at {summary.success_rate:.2%}.",
            "Verify failback behavior, replica headroom, and the cost of running "
            "on the fallback path for an extended period.",
        )

    if not recs:
        add(
            "healthy",
            "Architecture survived the scenario",
            "redundancy",
            "low",
            f"No component failures were observed across "
            f"{summary.requests_measured} measured requests.",
            "Increase injection severity or duration to probe the next weakest "
            "link; a clean run at low severity is not proof of resilience.",
        )
    priority_order = {"high": 0, "medium": 1, "low": 2}
    return sorted(recs, key=lambda r: priority_order[r.priority])[:8]


def _recovery_events(
    engine: SimulationEngine, measured: list[RequestRecord]
) -> list[RecoveryEvent]:
    events: list[RecoveryEvent] = []
    for event in engine._breaker_events:  # noqa: SLF001 - same package
        if event["state"] == "CLOSED":
            events.append(
                RecoveryEvent(
                    t=event["t"],
                    kind="circuit_closed",
                    node_id=event["node_id"],
                    message=f"{event['node_id']} circuit closed after successful probes",
                )
            )
    for event in engine.events:
        if event.type == "fallback_succeeded":
            events.append(
                RecoveryEvent(
                    t=event.t,
                    kind="fallback",
                    node_id=event.node_id,
                    message=event.message,
                )
            )
        elif event.type == "injection_recovered":
            events.append(
                RecoveryEvent(
                    t=event.t,
                    kind="injection_recovered",
                    node_id=None,
                    message=event.message,
                )
            )

    ordered = sorted(measured, key=lambda r: r.completed_at)
    last_failure_index = -1
    for index, request in enumerate(ordered):
        if not request.success:
            last_failure_index = index
    if last_failure_index >= 0 and last_failure_index < len(ordered) - 1:
        recovered = ordered[last_failure_index + 1]
        events.append(
            RecoveryEvent(
                t=round(recovered.completed_at, 4),
                kind="traffic_recovered",
                node_id=None,
                message=(
                    f"first successful request after the final failure "
                    f"(request {recovered.id})"
                ),
            )
        )
    return sorted(events, key=lambda e: e.t)[:200]


def _bottlenecks(
    nodes: dict[str, NodeSummary], measured_count: int
) -> list[dict[str, Any]]:
    total_service = sum(ns.busy_ms for ns in nodes.values()) or 1.0
    total_impact = sum(ns.impacted_failures for ns in nodes.values()) or 1.0
    rows = []
    for ns in nodes.values():
        rows.append(
            {
                "node_id": ns.id,
                "label": ns.label,
                "type": ns.type.value,
                "latency_share": round(ns.busy_ms / total_service, 4),
                "failure_share": round(ns.impacted_failures / total_impact, 4),
                "p95_latency_ms": ns.p95_latency_ms,
                "failure_rate": ns.failure_rate,
                "status": ns.status,
                "score": round(
                    0.55 * (ns.busy_ms / total_service)
                    + 0.45 * (ns.impacted_failures / total_impact),
                    4,
                ),
                "requests_measured": measured_count,
            }
        )
    return sorted(rows, key=lambda r: (r["score"], r["node_id"]), reverse=True)[:5]


def theoretical_reliability(architecture: ArchitectureSpec) -> dict[str, Any]:
    """Series/parallel independence estimate. Labelled as theoretical."""

    nodes = {n.id: n for n in architecture.nodes}
    deps: dict[str, list[str]] = {n.id: [] for n in architecture.nodes}
    out_degree: Counter = Counter()
    for edge in architecture.edges:
        if edge.source in deps and edge.target in deps:
            deps[edge.target].append(edge.source)
            out_degree[edge.source] += 1
    fallback_targets = {n.fallback_id for n in architecture.nodes if n.fallback_id in nodes}
    terminals = [
        nid for nid in nodes if out_degree[nid] == 0 and nid not in fallback_targets
    ]
    memo: dict[str, float] = {}

    def reliability(node_id: str, stack: frozenset[str] = frozenset()) -> float:
        if node_id in memo:
            return memo[node_id]
        if node_id in stack:
            return 0.0
        node = nodes[node_id]
        stack = stack | {node_id}
        child_values = [reliability(d, stack) for d in deps.get(node_id, [])]
        if not child_values:
            deps_reliability = 1.0
        elif node.dependency_mode == "any":
            deps_reliability = 1.0 - math.prod(1.0 - value for value in child_values)
        else:
            deps_reliability = math.prod(child_values)
        value = node.availability * deps_reliability
        if node.fallback_id and node.fallback_id in nodes:
            fallback_value = reliability(node.fallback_id, stack)
            value = 1.0 - (1.0 - value) * (1.0 - fallback_value)
        memo[node_id] = value
        return value

    overall = math.prod(reliability(t) for t in terminals) if terminals else 0.0
    return {
        "label": "theoretical",
        "reliability": round(overall, 6),
        "availability_percent": round(overall * 100, 4),
        "method": "series/parallel independence estimate from configured availability",
        "assumptions": [
            "component failures are independent",
            "ignores timeouts, queueing, retries, breakers and correlated outages",
            "shared dependencies are counted once per path",
        ],
        "note": "Not a measured outcome. Compare with the simulation results.",
    }


def analyze(engine: SimulationEngine, wall_time_ms: float) -> SimulationResult:
    measured = _measured_requests(engine)
    first_start = min((r.started_at for r in measured), default=0.0)
    last_end = max((r.completed_at for r in measured), default=0.0)
    window_s = max(0.001, last_end - first_start)
    nodes = _node_summaries(engine, measured, window_s)
    summary = _summary(engine, measured, nodes)
    propagation = _propagation(engine, measured)
    root_causes = _root_causes(engine, measured)
    recommendations = _recommendations(engine, summary, nodes, root_causes)
    recovery = _recovery_events(engine, measured)
    bottlenecks = _bottlenecks(nodes, len(measured))

    return SimulationResult(
        simulation_id="",
        architecture_id=engine.arch.id,
        architecture_name=engine.arch.name,
        architecture=engine.arch,
        scenario=engine.scenario,
        summary=summary,
        nodes=nodes,
        requests=engine.requests,
        timeline=engine.events,
        propagation=propagation,
        root_causes=root_causes,
        recommendations=recommendations,
        recovery_events=recovery,
        bottlenecks=bottlenecks,
        theoretical=theoretical_reliability(engine.arch),
        limitations=LIMITATIONS,
        wall_time_ms=round(wall_time_ms, 2),
    )


def run_simulation(
    architecture: ArchitectureSpec,
    scenario: ScenarioSpec,
    progress=None,
) -> SimulationResult:
    engine = SimulationEngine(architecture, scenario, progress=progress)
    return engine.run()
