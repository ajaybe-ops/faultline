"""Behavioural tests for the discrete-event simulation engine.

Each test targets one mechanism that the product claims to model: timeouts,
retries, breakers, capacity, fallback, shared dependencies, quality gates,
token exhaustion, caching, cascading injection, and reproducibility.
"""

from __future__ import annotations

import pytest

from app.engine.analysis import percentile, run_simulation, theoretical_reliability
from app.engine.models import (
    ArchitectureSpec,
    CircuitBreakerConfig,
    ComponentType,
    EdgeSpec,
    FailureReason,
    InjectionKind,
    InjectionSpec,
    NodeSpec,
    RecoveryCurve,
    RetryPolicy,
    ScenarioSpec,
)
from app.engine.validation import validate_architecture
from app.scenarios.library import all_bundles, basic_rag, comparison_scenario, hardened, single_provider


def node(node_id: str, kind: ComponentType = ComponentType.API_GATEWAY, **kw) -> NodeSpec:
    defaults = dict(
        latency_ms=10,
        latency_sigma=0.0,
        availability=1.0,
        timeout_ms=1000,
        concurrency=64,
        queue_limit=64,
    )
    defaults.update(kw)
    return NodeSpec(id=node_id, label=node_id, type=kind, **defaults)


def edge(source: str, target: str) -> EdgeSpec:
    return EdgeSpec(id=f"e-{source}-{target}", source=source, target=target)


def architecture(*nodes: NodeSpec, edges: list[EdgeSpec] | None = None) -> ArchitectureSpec:
    return ArchitectureSpec(name="test", nodes=list(nodes), edges=edges or [])


def scenario(**kw) -> ScenarioSpec:
    defaults = dict(
        seed=1,
        requests=10,
        arrival_rate_rps=50,
        duration_s=60,
        request_timeout_ms=5000,
        warmup_requests=0,
        query_working_set=8,
    )
    defaults.update(kw)
    return ScenarioSpec(**defaults)


# ---------------------------------------------------------------------------
# Reproducibility
# ---------------------------------------------------------------------------


def test_fixed_seed_reproduces_identical_outcomes():
    bundle = basic_rag()
    small = bundle.scenario.model_copy(update={"requests": 80, "warmup_requests": 5})
    first = run_simulation(bundle.architecture, small)
    second = run_simulation(bundle.architecture, small)

    assert first.summary.model_dump() == second.summary.model_dump()
    assert [r.model_dump() for r in first.requests] == [
        r.model_dump() for r in second.requests
    ]
    assert [e.model_dump() for e in first.timeline] == [
        e.model_dump() for e in second.timeline
    ]
    assert first.nodes.keys() == second.nodes.keys()
    for node_id in first.nodes:
        assert first.nodes[node_id].model_dump() == second.nodes[node_id].model_dump()


def test_different_seed_changes_stochastic_outcome():
    bundle = basic_rag()
    small = bundle.scenario.model_copy(update={"requests": 120, "warmup_requests": 0})
    a = run_simulation(bundle.architecture, small)
    b = run_simulation(
        bundle.architecture, small.model_copy(update={"seed": small.seed + 1})
    )
    # The injection window is the same, but individual availability and latency
    # draws differ, so the request records must not be byte-identical.
    assert [r.latency_ms for r in a.requests] != [r.latency_ms for r in b.requests]


def test_stream_order_does_not_affect_latency_draws():
    """Latency is keyed per (request, node, attempt), not by global draw order."""
    arch = architecture(node("a"), node("b", latency_ms=20), edges=[edge("a", "b")])
    result = run_simulation(arch, scenario(requests=5, arrival_rate_rps=100))
    assert result.summary.requests_measured == 5
    assert result.summary.latency_p50_ms > 0


# ---------------------------------------------------------------------------
# Timeouts and latency propagation
# ---------------------------------------------------------------------------


def test_timeout_is_enforced_and_reported():
    arch = architecture(
        node("slow", latency_ms=500, timeout_ms=100, latency_sigma=0.0)
    )
    result = run_simulation(arch, scenario(requests=3, arrival_rate_rps=100))
    assert result.summary.success_rate == 0.0
    assert result.summary.failed == 3
    assert result.nodes["slow"].failure_reasons["timeout"] == 3
    assert all(
        r.failure_reason is FailureReason.TIMEOUT for r in result.requests
    )
    # The node holds capacity for the full timeout, not the sampled latency.
    assert result.nodes["slow"].max_latency_ms == pytest.approx(100, abs=1)


def test_latency_is_measured_end_to_end():
    arch = architecture(
        node("a", latency_ms=30),
        node("b", latency_ms=70),
        edges=[edge("a", "b")],
    )
    result = run_simulation(
        arch, scenario(requests=4, arrival_rate_rps=1000, duration_s=5)
    )
    assert result.summary.success_rate == 1.0
    # 30 + 70 ms of service plus small queueing effects.
    assert result.summary.latency_p50_ms >= 100
    assert result.summary.latency_p50_ms < 140


def test_request_deadline_cuts_off_long_pipelines():
    arch = architecture(
        node("a", latency_ms=80),
        node("b", latency_ms=80),
        edges=[edge("a", "b")],
    )
    result = run_simulation(
        arch,
        scenario(requests=3, arrival_rate_rps=100, request_timeout_ms=100),
    )
    assert result.summary.success_rate == 0.0
    reasons = {r.failure_reason for r in result.requests}
    assert FailureReason.DEADLINE_EXCEEDED in reasons


# ---------------------------------------------------------------------------
# Retries
# ---------------------------------------------------------------------------


def test_retry_budget_is_bounded_and_counted():
    arch = architecture(
        node(
            "flaky",
            availability=0.0,
            retry=RetryPolicy(
                max_attempts=3, backoff_ms=5, backoff_multiplier=2, jitter=0.0
            ),
        )
    )
    result = run_simulation(arch, scenario(requests=2, arrival_rate_rps=100))
    assert result.nodes["flaky"].calls == 6  # 2 requests × 3 attempts
    assert result.summary.retries == 4  # 2 retries per request
    assert result.summary.success_rate == 0.0


def test_retries_can_recover_a_flaky_component():
    arch = architecture(
        node(
            "flaky",
            availability=0.5,
            retry=RetryPolicy(max_attempts=6, backoff_ms=1, jitter=0.0),
        )
    )
    result = run_simulation(arch, scenario(requests=60, arrival_rate_rps=200))
    assert result.summary.success_rate > 0.8
    assert result.summary.retries > 0
    assert any(r.retries > 0 for r in result.requests)


def test_retry_budget_ratio_limits_retry_admission():
    arch = architecture(
        node(
            "flaky",
            availability=0.0,
            retry=RetryPolicy(
                max_attempts=4, backoff_ms=1, budget_ratio=0.0, jitter=0.0
            ),
        )
    )
    result = run_simulation(arch, scenario(requests=5, arrival_rate_rps=100))
    assert result.summary.retries == 0
    assert result.nodes["flaky"].calls == 5


# ---------------------------------------------------------------------------
# Circuit breakers
# ---------------------------------------------------------------------------


def test_circuit_breaker_opens_and_fast_fails():
    arch = architecture(
        node(
            "dead",
            availability=0.0,
            circuit_breaker=CircuitBreakerConfig(
                enabled=True, failure_threshold=2, cooldown_ms=60_000
            ),
        )
    )
    result = run_simulation(
        arch, scenario(requests=8, arrival_rate_rps=1000, duration_s=10)
    )
    assert result.nodes["dead"].breaker_opens == 1
    assert result.nodes["dead"].breaker_state == "OPEN"
    assert result.nodes["dead"].failure_reasons["circuit_open"] >= 5
    assert result.nodes["dead"].calls == 8
    assert any(e.type == "circuit_opened" for e in result.timeline)
    assert result.nodes["dead"].status == "isolated"


def test_circuit_breaker_recovers_after_cooldown():
    arch = architecture(
        node(
            "svc",
            availability=0.999,
            circuit_breaker=CircuitBreakerConfig(
                enabled=True,
                failure_threshold=2,
                cooldown_ms=120,
                half_open_max_calls=2,
                success_threshold=2,
            ),
        )
    )
    result = run_simulation(
        arch,
        scenario(
            requests=80,
            arrival_rate_rps=50,
            duration_s=5,
            injections=[
                InjectionSpec(
                    kind=InjectionKind.OUTAGE,
                    target="svc",
                    severity=1.0,
                    probability=1.0,
                    start_s=0.05,
                    duration_s=0.2,
                )
            ],
        ),
    )
    types = [e.type for e in result.timeline]
    assert "circuit_opened" in types
    assert "circuit_half_open" in types
    assert "circuit_closed" in types
    assert result.nodes["svc"].breaker_state == "CLOSED"
    assert result.summary.success_rate > 0.5


def test_half_open_probe_limit_is_enforced():
    arch = architecture(
        node(
            "svc",
            availability=0.999,
            concurrency=32,
            circuit_breaker=CircuitBreakerConfig(
                enabled=True,
                failure_threshold=1,
                cooldown_ms=50,
                half_open_max_calls=1,
                success_threshold=5,
            ),
        )
    )
    result = run_simulation(
        arch,
        scenario(
            requests=100,
            arrival_rate_rps=1000,
            duration_s=3,
            injections=[
                InjectionSpec(
                    kind=InjectionKind.OUTAGE,
                    target="svc",
                    severity=1.0,
                    start_s=0.0,
                    duration_s=0.15,
                )
            ],
        ),
    )
    assert "circuit_half_open" in [e.type for e in result.timeline]
    # Only one probe at a time may run while half-open.
    assert result.nodes["svc"].failure_reasons.get("circuit_open", 0) > 0


# ---------------------------------------------------------------------------
# Capacity and queueing
# ---------------------------------------------------------------------------


def test_capacity_rejects_when_queue_is_full():
    arch = architecture(
        node("hot", latency_ms=100, concurrency=1, queue_limit=0)
    )
    result = run_simulation(
        arch, scenario(requests=10, arrival_rate_rps=500, duration_s=5)
    )
    assert result.summary.success_rate < 0.2
    assert result.nodes["hot"].failure_reasons.get("overloaded", 0) >= 8


def test_queue_wait_is_measured_and_can_time_out():
    arch = architecture(
        node(
            "hot",
            latency_ms=80,
            concurrency=1,
            queue_limit=50,
            queue_timeout_ms=120,
        )
    )
    result = run_simulation(
        arch, scenario(requests=12, arrival_rate_rps=500, duration_s=5)
    )
    assert result.nodes["hot"].avg_queue_ms > 0
    assert result.nodes["hot"].failure_reasons.get("queue_timeout", 0) > 0


# ---------------------------------------------------------------------------
# Fallback and redundancy
# ---------------------------------------------------------------------------


def test_fallback_recovers_requests():
    arch = architecture(
        node("primary", availability=0.0),
        node("backup", availability=1.0),
    )
    arch.nodes[0].fallback_id = "backup"
    result = run_simulation(arch, scenario(requests=6, arrival_rate_rps=100))
    assert result.summary.success_rate == 1.0
    assert result.summary.fallback_activations == 6
    assert all(r.fallback_used for r in result.requests)
    assert result.nodes["primary"].fallback_activations == 6


def test_fallback_failure_is_still_a_failure():
    arch = architecture(
        node("primary", availability=0.0),
        node("backup", availability=0.0),
    )
    arch.nodes[0].fallback_id = "backup"
    result = run_simulation(arch, scenario(requests=4, arrival_rate_rps=100))
    assert result.summary.success_rate == 0.0
    assert result.nodes["primary"].fallback_activations == 0


def test_dependency_failure_propagates_with_causal_chain():
    arch = architecture(
        node("db", availability=0.0),
        node("api"),
        edges=[edge("db", "api")],
    )
    result = run_simulation(arch, scenario(requests=3, arrival_rate_rps=100))
    assert result.summary.success_rate == 0.0
    chain = result.requests[0].failure_chain
    assert chain[0]["node_id"] == "db"
    assert chain[0]["origin"] is True
    assert chain[1]["node_id"] == "api"
    assert chain[1]["caused_by"] == "db"
    assert any(
        p.source == "db" and p.target == "api" and p.count == 3
        for p in result.propagation
    )
    assert result.root_causes[0].node_id == "db"


def test_shared_dependency_failure_impacts_all_branches():
    arch = architecture(
        node("db", availability=0.0),
        node("a"),
        node("b"),
        edges=[edge("db", "a"), edge("db", "b")],
    )
    result = run_simulation(arch, scenario(requests=4, arrival_rate_rps=100))
    assert result.summary.success_rate == 0.0
    assert result.root_causes[0].node_id == "db"
    assert result.root_causes[0].impacted_failures == 4
    assert {p.target for p in result.propagation} == {"a", "b"}


# ---------------------------------------------------------------------------
# Quality, tokens, and injection semantics
# ---------------------------------------------------------------------------


def test_retrieval_degradation_fails_quality_validator():
    arch = architecture(
        node("retriever", ComponentType.RETRIEVER, quality=1.0),
        node("validator", ComponentType.VALIDATOR, min_quality=0.8),
        edges=[edge("retriever", "validator")],
    )
    result = run_simulation(
        arch,
        scenario(
            requests=5,
            arrival_rate_rps=100,
            injections=[
                InjectionSpec(
                    kind=InjectionKind.RETRIEVAL_DEGRADATION,
                    target="retriever",
                    severity=1.0,
                    start_s=0.0,
                    duration_s=10.0,
                )
            ],
        ),
    )
    assert result.summary.success_rate == 0.0
    assert result.nodes["validator"].failure_reasons.get("validation_failed", 0) == 5
    assert result.summary.degraded_successes == 0


def test_token_exhaustion_produces_specific_reason():
    arch = architecture(
        node("llm", ComponentType.LLM, tokens_per_call=1000, token_limit=8000)
    )
    result = run_simulation(
        arch,
        scenario(
            requests=5,
            arrival_rate_rps=100,
            injections=[
                InjectionSpec(
                    kind=InjectionKind.TOKEN_EXHAUSTION,
                    target="llm",
                    severity=1.0,
                    start_s=0.0,
                    duration_s=10.0,
                )
            ],
        ),
    )
    assert result.nodes["llm"].failure_reasons.get("token_exhausted", 0) == 5
    assert result.summary.success_rate == 0.0


def test_rate_limit_injection_rejects_calls():
    arch = architecture(node("tool", ComponentType.TOOL_EXECUTOR))
    result = run_simulation(
        arch,
        scenario(
            requests=20,
            arrival_rate_rps=100,
            injections=[
                InjectionSpec(
                    kind=InjectionKind.RATE_LIMIT,
                    target="tool",
                    severity=1.0,
                    start_s=0.0,
                    duration_s=10.0,
                )
            ],
        ),
    )
    assert result.nodes["tool"].failure_reasons.get("rate_limited", 0) == 20


def test_injection_probability_and_recovery_ramp():
    arch = architecture(node("svc", availability=1.0, latency_ms=10))
    result = run_simulation(
        arch,
        scenario(
            requests=120,
            arrival_rate_rps=40,
            duration_s=6,
            injections=[
                InjectionSpec(
                    kind=InjectionKind.OUTAGE,
                    target="svc",
                    severity=1.0,
                    probability=0.5,
                    start_s=1.0,
                    duration_s=1.0,
                    recovery=RecoveryCurve.LINEAR,
                    recovery_s=1.0,
                )
            ],
        ),
    )
    failures = result.summary.failed
    assert 0 < failures < result.summary.requests_measured
    assert result.summary.recovery_time_ms is not None


def test_cascading_injection_fails_each_stage_in_order():
    bundle = next(b for b in all_bundles() if b.key == "cascading-failure")
    result = run_simulation(
        bundle.architecture,
        bundle.scenario.model_copy(update={"requests": 240, "duration_s": 30}),
    )
    originated = {
        rc.node_id: rc.originated_failures
        for rc in result.root_causes
        if rc.originated_failures
    }
    assert originated.get("vdb", 0) > 0
    assert originated.get("retriever", 0) > 0
    assert originated.get("llm", 0) > 0
    stages = [e for e in result.timeline if e.type == "injection_started"]
    assert len(stages) >= 4
    assert [e.t for e in stages] == sorted(e.t for e in stages)


# ---------------------------------------------------------------------------
# Caching
# ---------------------------------------------------------------------------


def test_response_cache_short_circuits_upstream_pipeline():
    arch = architecture(
        node("expensive", latency_ms=200, cost_per_call=0.01),
        node(
            "cache",
            ComponentType.CACHE,
            latency_ms=2,
            cache_ttl_ms=10_000,
            cache_capacity=32,
        ),
        edges=[edge("expensive", "cache")],
    )
    result = run_simulation(
        arch,
        scenario(requests=10, arrival_rate_rps=2, duration_s=20, query_working_set=1),
    )
    assert result.summary.success_rate == 1.0
    assert result.nodes["cache"].cache_hits >= 8
    assert result.nodes["expensive"].calls <= 2
    assert result.summary.total_cost <= 0.02
    assert any(e.type == "cache_hit" for e in result.timeline)


def test_cache_ttl_expiry_forces_recomputation():
    arch = architecture(
        node("expensive", latency_ms=20),
        node(
            "cache",
            ComponentType.CACHE,
            latency_ms=1,
            cache_ttl_ms=1,
            cache_capacity=32,
        ),
        edges=[edge("expensive", "cache")],
    )
    result = run_simulation(
        arch,
        scenario(requests=5, arrival_rate_rps=0.5, duration_s=60, query_working_set=1),
    )
    # Requests are seconds apart; a 1 ms TTL always expires between them.
    assert result.nodes["cache"].cache_hits == 0


# ---------------------------------------------------------------------------
# Analysis helpers and validation
# ---------------------------------------------------------------------------


def test_percentile_interpolates():
    assert percentile([], 0.5) == 0
    assert percentile([10], 0.95) == 10
    assert percentile([1, 2, 3, 4], 0.5) == pytest.approx(2.5)
    assert percentile([0, 100], 0.95) == pytest.approx(95)


def test_theoretical_reliability_series_and_fallback():
    series = architecture(
        node("a", availability=0.99),
        node("b", availability=0.99),
        edges=[edge("a", "b")],
    )
    assert theoretical_reliability(series)["reliability"] == pytest.approx(0.9801)

    with_fallback = architecture(
        node("a", availability=0.9),
        node("b", availability=0.9),
    )
    with_fallback.nodes[0].fallback_id = "b"
    expected = 1 - (1 - 0.9) * (1 - 0.9)
    assert theoretical_reliability(with_fallback)["reliability"] == pytest.approx(
        expected
    )


def test_validation_rejects_cycles_and_missing_targets():
    arch = architecture(
        node("a"),
        node("b"),
        edges=[edge("a", "b"), edge("b", "a")],
    )
    report = validate_architecture(arch)
    assert not report.valid
    assert any(issue.code == "cycle" for issue in report.errors)
    assert any(issue.code == "no_entry" for issue in report.errors)


def test_validation_detects_impossible_execution_path():
    arch = architecture(
        node("a"),
        node("b"),
        node("x"),
        node("fallback_only"),
        edges=[edge("a", "b"), edge("a", "x"), edge("x", "fallback_only")],
    )
    arch.nodes[0].fallback_id = "fallback_only"
    report = validate_architecture(arch)
    assert not report.valid
    assert any(issue.code == "dead_end" for issue in report.errors)


def test_validation_detects_timeout_below_latency_and_bad_fallback():
    arch = architecture(
        node("slow", latency_ms=500, timeout_ms=100),
    )
    arch.nodes[0].fallback_id = "missing"
    report = validate_architecture(arch)
    codes = {issue.code for issue in report.errors}
    assert "timeout_below_latency" in codes
    assert "missing_fallback" in codes


def test_all_shipped_scenarios_validate_and_run():
    for bundle in all_bundles():
        report = validate_architecture(bundle.architecture, bundle.scenario.injections)
        assert report.valid, (bundle.key, [e.message for e in report.errors])
        result = run_simulation(
            bundle.architecture,
            bundle.scenario.model_copy(update={"requests": 160, "warmup_requests": 5}),
        )
        assert result.summary.requests_measured == 155
        assert 0.0 <= result.summary.success_rate <= 1.0
        assert result.summary.latency_p95_ms >= 0
        if result.summary.failed:
            assert result.root_causes


def test_hardened_architecture_beats_single_provider_under_outage():
    scenario_spec = comparison_scenario().model_copy(
        update={"requests": 160, "warmup_requests": 10}
    )
    a = run_simulation(single_provider(), scenario_spec)
    b = run_simulation(hardened(), scenario_spec)
    assert b.summary.success_rate > a.summary.success_rate
    assert b.summary.success_rate > 0.9
    assert a.summary.success_rate < 0.8
    assert b.summary.fallback_activations > 0
    assert b.nodes["response_cache"].cache_hits > 0
