"""Executable reference scenarios shipped with FAULTLINE.

Each entry pairs a complete architecture with a reproducible scenario
(seed, load profile, injections). These are used by the UI's example loader,
by the test-suite, and by the seed script that populates the Command Center.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from ..engine.models import (
    ArchitectureSpec,
    CircuitBreakerConfig,
    ComponentType,
    EdgeSpec,
    InjectionKind,
    InjectionSpec,
    NodeSpec,
    RecoveryCurve,
    RetryPolicy,
    ScenarioSpec,
)


@dataclass
class ScenarioBundle:
    key: str
    name: str
    description: str
    architecture: ArchitectureSpec
    scenario: ScenarioSpec
    tags: list[str] = field(default_factory=list)
    expected: str = ""


def _node(
    node_id: str,
    label: str,
    kind: ComponentType,
    x: float,
    y: float = 160.0,
    **kwargs,
) -> NodeSpec:
    return NodeSpec(id=node_id, label=label, type=kind, x=x, y=y, **kwargs)


def _edge(source: str, target: str) -> EdgeSpec:
    return EdgeSpec(id=f"e-{source}-{target}", source=source, target=target)


def _chain(*node_ids: str) -> list[EdgeSpec]:
    return [_edge(a, b) for a, b in zip(node_ids, node_ids[1:])]


def _arch(name: str, description: str, nodes: list[NodeSpec], edges: list[EdgeSpec]) -> ArchitectureSpec:
    return ArchitectureSpec(name=name, description=description, nodes=nodes, edges=edges)


# ---------------------------------------------------------------------------
# Reusable component presets
# ---------------------------------------------------------------------------


def gateway(x: float = 40, **kw) -> NodeSpec:
    defaults = dict(
        latency_ms=6,
        latency_sigma=0.25,
        availability=0.9995,
        timeout_ms=1_000,
        concurrency=256,
        queue_limit=512,
        queue_timeout_ms=800,
    )
    defaults.update(kw)
    return _node("gateway", "API Gateway", ComponentType.API_GATEWAY, x, **defaults)


def embedding(x: float = 260, **kw) -> NodeSpec:
    defaults = dict(
        latency_ms=40,
        latency_sigma=0.3,
        availability=0.999,
        timeout_ms=2_000,
        concurrency=32,
        queue_limit=128,
        queue_timeout_ms=1_000,
        cost_per_call=0.00002,
        retry=RetryPolicy(max_attempts=2, backoff_ms=120, budget_ratio=0.8),
    )
    defaults.update(kw)
    return _node("embedding", "Embedding Service", ComponentType.EMBEDDING, x, **defaults)


def vector_db(node_id: str = "vdb", label: str = "Vector Database", x: float = 480, **kw) -> NodeSpec:
    defaults = dict(
        latency_ms=24,
        latency_sigma=0.5,
        availability=0.9995,
        timeout_ms=150,
        concurrency=64,
        queue_limit=256,
        queue_timeout_ms=1_200,
        cost_per_call=0.000005,
    )
    defaults.update(kw)
    return _node(node_id, label, ComponentType.VECTOR_DB, x, **defaults)


def retriever(x: float = 700, **kw) -> NodeSpec:
    defaults = dict(
        latency_ms=14,
        latency_sigma=0.3,
        availability=0.999,
        timeout_ms=1_500,
        concurrency=64,
        cost_per_call=0.00001,
    )
    defaults.update(kw)
    return _node("retriever", "Retriever", ComponentType.RETRIEVER, x, **defaults)


def reranker(x: float = 920, **kw) -> NodeSpec:
    defaults = dict(
        latency_ms=38,
        latency_sigma=0.35,
        availability=0.998,
        timeout_ms=1_500,
        concurrency=32,
        cost_per_call=0.00002,
    )
    defaults.update(kw)
    return _node("reranker", "Reranker", ComponentType.RERANKER, x, **defaults)


def llm(
    node_id: str = "llm",
    label: str = "LLM Provider",
    x: float = 1_140,
    **kw,
) -> NodeSpec:
    defaults = dict(
        latency_ms=620,
        latency_sigma=0.45,
        availability=0.997,
        timeout_ms=4_000,
        concurrency=16,
        queue_limit=64,
        queue_timeout_ms=2_500,
        cost_per_call=0.0021,
        tokens_per_call=1_400,
        token_limit=8_000,
        retry=RetryPolicy(max_attempts=2, backoff_ms=300, budget_ratio=0.9),
        circuit_breaker=CircuitBreakerConfig(
            enabled=True, failure_threshold=6, cooldown_ms=6_000
        ),
    )
    defaults.update(kw)
    return _node(node_id, label, ComponentType.LLM, x, **defaults)


def validator(x: float = 1_360, **kw) -> NodeSpec:
    defaults = dict(
        latency_ms=8,
        latency_sigma=0.2,
        availability=0.9995,
        timeout_ms=800,
        concurrency=64,
        min_quality=0.62,
        cost_per_call=0.000002,
    )
    defaults.update(kw)
    return _node("validator", "Response Validator", ComponentType.VALIDATOR, x, **defaults)


# ---------------------------------------------------------------------------
# 1. Basic RAG
# ---------------------------------------------------------------------------


def basic_rag() -> ScenarioBundle:
    nodes = [
        gateway(),
        embedding(),
        vector_db(),
        retriever(),
        reranker(),
        llm(),
        validator(),
    ]
    edges = _chain("gateway", "embedding", "vdb", "retriever", "reranker", "llm", "validator")
    arch = _arch(
        "Basic RAG Pipeline",
        "A conventional retrieval-augmented generation path with no redundancy.",
        nodes,
        edges,
    )
    scenario = ScenarioSpec(
        name="Vector DB latency storm",
        description=(
            "The vector database slows by roughly 8× for 12 seconds. Its 150 ms "
            "timeout turns the slowdown into dependency failures up the stack."
        ),
        seed=20261,
        requests=520,
        arrival_rate_rps=20,
        duration_s=40,
        request_timeout_ms=8_000,
        warmup_requests=20,
        query_working_set=64,
        injections=[
            InjectionSpec(
                id="inj-vdb-latency",
                kind=InjectionKind.LATENCY,
                target="vdb",
                label="Vector DB latency storm",
                severity=0.85,
                probability=1.0,
                start_s=4,
                duration_s=12,
                recovery=RecoveryCurve.LINEAR,
                recovery_s=4,
            )
        ],
    )
    return ScenarioBundle(
        key="basic-rag",
        name="Basic RAG system",
        description=arch.description,
        architecture=arch,
        scenario=scenario,
        tags=["rag", "latency", "timeout"],
        expected=(
            "Requests during the injection fail at the retriever because the "
            "vector DB call exceeds its timeout; throughput recovers as the "
            "linear recovery ramp ends."
        ),
    )


# ---------------------------------------------------------------------------
# 2. Multi-provider LLM fallback
# ---------------------------------------------------------------------------


def multi_provider() -> ScenarioBundle:
    nodes = [
        gateway(),
        embedding(),
        vector_db(),
        retriever(),
        llm(
            fallback_id="llm_backup",
            x=1_100,
            circuit_breaker=CircuitBreakerConfig(
                enabled=True, failure_threshold=4, cooldown_ms=4_000
            ),
            retry=RetryPolicy(max_attempts=2, backoff_ms=250, budget_ratio=0.9),
        ),
        _node(
            "llm_backup",
            "LLM Fallback Provider",
            ComponentType.FALLBACK,
            1_100,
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
        ),
        validator(x=1_320),
    ]
    edges = _chain("gateway", "embedding", "vdb", "retriever", "llm", "validator")
    edges.append(_edge("retriever", "llm_backup"))
    arch = _arch(
        "Multi-Provider LLM Fallback",
        "Primary LLM with a breaker and a secondary provider on a different quota.",
        nodes,
        edges,
    )
    scenario = ScenarioSpec(
        name="Primary provider outage",
        description=(
            "The primary LLM fails 85% of calls for 14 seconds. Breakers and "
            "retries decide whether the fallback absorbs the traffic."
        ),
        seed=771,
        requests=520,
        arrival_rate_rps=18,
        duration_s=40,
        request_timeout_ms=12_000,
        warmup_requests=20,
        query_working_set=48,
        injections=[
            InjectionSpec(
                id="inj-llm-outage",
                kind=InjectionKind.OUTAGE,
                target="llm",
                label="Primary LLM outage",
                severity=0.85,
                probability=1.0,
                start_s=4,
                duration_s=14,
            ),
            InjectionSpec(
                id="inj-backup-latency",
                kind=InjectionKind.LATENCY,
                target="llm_backup",
                label="Fallback provider slowdown",
                severity=0.35,
                probability=0.5,
                start_s=10,
                duration_s=6,
                recovery=RecoveryCurve.LINEAR,
                recovery_s=3,
            ),
        ],
    )
    return ScenarioBundle(
        key="multi-provider",
        name="Multi-provider LLM fallback",
        description=arch.description,
        architecture=arch,
        scenario=scenario,
        tags=["llm", "fallback", "circuit-breaker"],
        expected=(
            "Fallback requests succeed while the primary breaker is open; the "
            "secondary slowdown creates a smaller secondary dip."
        ),
    )


# ---------------------------------------------------------------------------
# 3. Database outage
# ---------------------------------------------------------------------------


def db_outage() -> ScenarioBundle:
    nodes = [
        gateway(),
        embedding(),
        vector_db(
            "vdb_primary",
            "Vector DB Primary",
            480,
            timeout_ms=200,
            circuit_breaker=CircuitBreakerConfig(
                enabled=True, failure_threshold=2, cooldown_ms=5_000
            ),
            retry=RetryPolicy(max_attempts=2, backoff_ms=100, budget_ratio=0.5),
        ),
        _node(
            "vdb_replica",
            "Vector DB Replica",
            ComponentType.FALLBACK,
            480,
            320,
            latency_ms=31,
            latency_sigma=0.45,
            availability=0.999,
            timeout_ms=300,
            concurrency=48,
            cost_per_call=0.000008,
            circuit_breaker=CircuitBreakerConfig(
                enabled=True, failure_threshold=3, cooldown_ms=4_000
            ),
        ),
        retriever(x=700),
        llm(x=920),
        validator(x=1_140),
    ]
    nodes[2].fallback_id = "vdb_replica"
    edges = _chain("gateway", "embedding", "vdb_primary", "retriever", "llm", "validator")
    edges.append(_edge("embedding", "vdb_replica"))
    arch = _arch(
        "Vector DB with Replica Failover",
        "Primary vector database with a breaker and a warm replica fallback.",
        nodes,
        edges,
    )
    scenario = ScenarioSpec(
        name="Primary database unavailability",
        description=(
            "The primary vector database is hard-down for 12 seconds. The "
            "breaker should trip, failover should take over, and the circuit "
            "should close after recovery."
        ),
        seed=4242,
        requests=520,
        arrival_rate_rps=18,
        duration_s=40,
        request_timeout_ms=9_000,
        warmup_requests=15,
        query_working_set=48,
        injections=[
            InjectionSpec(
                id="inj-db-down",
                kind=InjectionKind.DB_UNAVAILABLE,
                target="vdb_primary",
                label="Primary vector DB down",
                severity=1.0,
                probability=1.0,
                start_s=3,
                duration_s=12,
            )
        ],
    )
    return ScenarioBundle(
        key="db-outage",
        name="Database outage with replica failover",
        description=arch.description,
        architecture=arch,
        scenario=scenario,
        tags=["database", "failover", "circuit-breaker"],
        expected=(
            "Primary calls fail fast once the breaker opens, replica calls keep "
            "the pipeline available, and the primary circuit closes after the "
            "outage window."
        ),
    )


# ---------------------------------------------------------------------------
# 4. Rate-limited agent with retries
# ---------------------------------------------------------------------------


def rate_limited_agent() -> ScenarioBundle:
    nodes = [
        gateway(),
        _node(
            "task_queue",
            "Task Queue",
            ComponentType.QUEUE,
            240,
            latency_ms=3,
            latency_sigma=0.2,
            availability=0.9999,
            timeout_ms=500,
            concurrency=64,
            queue_limit=512,
        ),
        _node(
            "tool_executor",
            "Tool Executor",
            ComponentType.TOOL_EXECUTOR,
            460,
            latency_ms=110,
            latency_sigma=0.6,
            availability=0.995,
            timeout_ms=1_200,
            concurrency=8,
            queue_limit=16,
            queue_timeout_ms=500,
            cost_per_call=0.0005,
            retry=RetryPolicy(
                max_attempts=4,
                backoff_ms=180,
                backoff_multiplier=2.0,
                jitter=0.35,
                budget_ratio=0.5,
            ),
            circuit_breaker=CircuitBreakerConfig(
                enabled=True, failure_threshold=6, cooldown_ms=3_000
            ),
        ),
        llm(
            x=700,
            latency_ms=480,
            timeout_ms=3_500,
            concurrency=12,
            queue_limit=32,
            retry=RetryPolicy(max_attempts=2, backoff_ms=250, budget_ratio=0.7),
            tokens_per_call=900,
            token_limit=6_000,
        ),
        validator(x=940, min_quality=0.55),
    ]
    edges = _chain("gateway", "task_queue", "tool_executor", "llm", "validator")
    arch = _arch(
        "Rate-Limited Agent",
        "Tool-using agent with bounded retries, a breaker, and a token budget.",
        nodes,
        edges,
    )
    scenario = ScenarioSpec(
        name="Rate limiting plus token exhaustion",
        description=(
            "The tool executor is rate-limited for 12 seconds while the LLM "
            "token budget is partially exhausted. Retry budgets and the queue "
            "limit determine whether the agent degrades or collapses."
        ),
        seed=9091,
        requests=600,
        arrival_rate_rps=22,
        duration_s=40,
        request_timeout_ms=10_000,
        warmup_requests=20,
        query_working_set=32,
        injections=[
            InjectionSpec(
                id="inj-tool-rate-limit",
                kind=InjectionKind.RATE_LIMIT,
                target="tool_executor",
                label="Tool API rate limit",
                severity=0.65,
                probability=0.9,
                start_s=4,
                duration_s=12,
            ),
            InjectionSpec(
                id="inj-token-exhaustion",
                kind=InjectionKind.TOKEN_EXHAUSTION,
                target="llm",
                label="Token budget exhaustion",
                severity=0.35,
                probability=0.6,
                start_s=9,
                duration_s=8,
            ),
        ],
    )
    return ScenarioBundle(
        key="rate-limited-agent",
        name="Rate-limited AI agent with retries",
        description=arch.description,
        architecture=arch,
        scenario=scenario,
        tags=["agent", "rate-limit", "retry", "tokens"],
        expected=(
            "Retries absorb some rate limits, but the bounded queue and retry "
            "budget produce overload and queue-timeout failures under load."
        ),
    )


# ---------------------------------------------------------------------------
# 5. Cascading failure
# ---------------------------------------------------------------------------


def cascading() -> ScenarioBundle:
    nodes = [
        gateway(),
        embedding(failure_domain="region-a"),
        vector_db(failure_domain="region-a"),
        retriever(failure_domain="region-a"),
        reranker(failure_domain="region-a"),
        llm(failure_domain="region-a"),
        _node(
            "tool_executor",
            "Tool Executor",
            ComponentType.TOOL_EXECUTOR,
            1_360,
            latency_ms=90,
            latency_sigma=0.4,
            availability=0.997,
            timeout_ms=1_000,
            concurrency=16,
            queue_limit=32,
            queue_timeout_ms=700,
            cost_per_call=0.0004,
        ),
        validator(x=1_580),
    ]
    edges = _chain(
        "gateway",
        "embedding",
        "vdb",
        "retriever",
        "reranker",
        "llm",
        "tool_executor",
        "validator",
    )
    arch = _arch(
        "Cascading Multi-Service RAG",
        "Eight-stage pipeline sharing a single regional failure domain.",
        nodes,
        edges,
    )
    scenario = ScenarioSpec(
        name="Regional cascade",
        description=(
            "A staged outage walks from the vector database to the LLM, one "
            "component every 1.2 seconds, exposing the shared regional domain."
        ),
        seed=5150,
        requests=600,
        arrival_rate_rps=20,
        duration_s=45,
        request_timeout_ms=12_000,
        warmup_requests=20,
        query_working_set=64,
        injections=[
            InjectionSpec(
                id="inj-cascade",
                kind=InjectionKind.CASCADING,
                target="region-a",
                label="Regional cascade",
                severity=0.95,
                probability=1.0,
                start_s=5,
                duration_s=12,
                stagger_s=1.2,
                chain=["vdb", "retriever", "reranker", "llm"],
                recovery=RecoveryCurve.LINEAR,
                recovery_s=5,
            )
        ],
    )
    return ScenarioBundle(
        key="cascading-failure",
        name="Cascading failure across services",
        description=arch.description,
        architecture=arch,
        scenario=scenario,
        tags=["cascading", "shared-dependency", "recovery"],
        expected=(
            "Failures propagate upstream stage by stage; the failure chains show "
            "whether the root cause is the database or the shared region."
        ),
    )


# ---------------------------------------------------------------------------
# Comparison pair
# ---------------------------------------------------------------------------


def single_provider() -> ArchitectureSpec:
    nodes = [
        gateway(),
        embedding(),
        vector_db(timeout_ms=200),
        retriever(),
        llm(
            circuit_breaker=CircuitBreakerConfig(enabled=False),
            retry=RetryPolicy(max_attempts=1),
        ),
        validator(),
    ]
    edges = _chain("gateway", "embedding", "vdb", "retriever", "llm", "validator")
    return _arch(
        "A · Single Provider",
        "No fallback, no retries, no breakers, no cache.",
        nodes,
        edges,
    )


def hardened() -> ArchitectureSpec:
    nodes = [
        gateway(),
        embedding(),
        vector_db(
            timeout_ms=200,
            circuit_breaker=CircuitBreakerConfig(
                enabled=True, failure_threshold=3, cooldown_ms=4_000
            ),
            retry=RetryPolicy(max_attempts=2, backoff_ms=120, budget_ratio=0.6),
        ),
        retriever(),
        llm(
            x=1_140,
            fallback_id="llm_backup",
            retry=RetryPolicy(max_attempts=2, backoff_ms=250, budget_ratio=0.9),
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
        ),
        validator(x=1_360),
        _node(
            "response_cache",
            "Response Cache",
            ComponentType.CACHE,
            1_580,
            latency_ms=2,
            latency_sigma=0.2,
            availability=0.9999,
            timeout_ms=100,
            concurrency=128,
            cache_ttl_ms=8_000,
            cache_capacity=256,
            cost_per_call=0.0,
        ),
    ]
    edges = _chain(
        "gateway", "embedding", "vdb", "retriever", "llm", "validator", "response_cache"
    )
    edges.append(_edge("retriever", "llm_backup"))
    arch = _arch(
        "B · Hardened",
        "Replica-capable DB with breaker, LLM fallback, bounded retries, and a response cache.",
        nodes,
        edges,
    )
    return arch


def comparison_scenario() -> ScenarioSpec:
    return ScenarioSpec(
        name="LLM outage · A/B",
        description=(
            "Identical load and injection applied to both architectures: the "
            "primary LLM fails 80% of calls for 15 seconds."
        ),
        seed=8080,
        requests=600,
        arrival_rate_rps=20,
        duration_s=40,
        request_timeout_ms=12_000,
        warmup_requests=20,
        query_working_set=48,
        injections=[
            InjectionSpec(
                id="inj-compare-llm",
                kind=InjectionKind.OUTAGE,
                target="llm",
                label="Primary LLM outage",
                severity=0.8,
                probability=1.0,
                start_s=5,
                duration_s=15,
            )
        ],
    )


def all_bundles() -> list[ScenarioBundle]:
    return [
        basic_rag(),
        multi_provider(),
        db_outage(),
        rate_limited_agent(),
        cascading(),
    ]


def catalog() -> dict[str, dict]:
    return {
        bundle.key: {
            "key": bundle.key,
            "name": bundle.name,
            "description": bundle.description,
            "tags": bundle.tags,
            "expected": bundle.expected,
            "architecture": bundle.architecture.model_dump(mode="json"),
            "scenario": bundle.scenario.model_dump(mode="json"),
        }
        for bundle in all_bundles()
    }


def comparison_catalog() -> dict[str, dict]:
    scenario = comparison_scenario()
    return {
        "scenario": scenario.model_dump(mode="json"),
        "architectures": {
            "a": single_provider().model_dump(mode="json"),
            "b": hardened().model_dump(mode="json"),
        },
    }
