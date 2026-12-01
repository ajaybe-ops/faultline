"""Core domain models for FAULTLINE.

These models are shared by the API layer and the simulation engine. They are
deliberately explicit: every knob that changes a simulated outcome is a typed,
validated field rather than an opaque dictionary.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ComponentType(str, Enum):
    API_GATEWAY = "api_gateway"
    LLM = "llm"
    EMBEDDING = "embedding"
    VECTOR_DB = "vector_db"
    RETRIEVER = "retriever"
    RERANKER = "reranker"
    CACHE = "cache"
    QUEUE = "queue"
    TOOL_EXECUTOR = "tool_executor"
    VALIDATOR = "validator"
    FALLBACK = "fallback"


class FailureReason(str, Enum):
    UNAVAILABLE = "unavailable"
    TIMEOUT = "timeout"
    RATE_LIMITED = "rate_limited"
    OVERLOADED = "overloaded"
    QUEUE_TIMEOUT = "queue_timeout"
    MALFORMED_RESPONSE = "malformed_response"
    VALIDATION_FAILED = "validation_failed"
    TOKEN_EXHAUSTED = "token_exhausted"
    DEPENDENCY_FAILURE = "dependency_failure"
    CIRCUIT_OPEN = "circuit_open"
    DEADLINE_EXCEEDED = "deadline_exceeded"
    CACHE_MISS = "cache_miss"
    CONFIGURATION_ERROR = "configuration_error"
    INTERNAL_ERROR = "internal_error"


RETRYABLE_REASONS: tuple[FailureReason, ...] = (
    FailureReason.UNAVAILABLE,
    FailureReason.TIMEOUT,
    FailureReason.RATE_LIMITED,
    FailureReason.OVERLOADED,
    FailureReason.QUEUE_TIMEOUT,
    FailureReason.INTERNAL_ERROR,
    FailureReason.MALFORMED_RESPONSE,
)


class InjectionKind(str, Enum):
    OUTAGE = "outage"
    LATENCY = "latency"
    TIMEOUT = "timeout"
    RATE_LIMIT = "rate_limit"
    DB_UNAVAILABLE = "db_unavailable"
    MALFORMED = "malformed"
    RETRIEVAL_DEGRADATION = "retrieval_degradation"
    TOKEN_EXHAUSTION = "token_exhaustion"
    DEPENDENCY_FAILURE = "dependency_failure"
    CASCADING = "cascading"


class RecoveryCurve(str, Enum):
    STEP = "step"
    LINEAR = "linear"


class RetryPolicy(BaseModel):
    """Retry configuration for a single node.

    ``max_attempts`` counts the first call, so 3 means one call plus two
    retries. ``budget_ratio`` limits the fraction of requests that may retry,
    which is how real teams stop retry storms from amplifying an outage.
    """

    model_config = ConfigDict(extra="forbid")

    max_attempts: Annotated[int, Field(ge=1, le=10)] = 1
    backoff_ms: Annotated[float, Field(ge=0, le=60_000)] = 200.0
    backoff_multiplier: Annotated[float, Field(ge=1, le=10)] = 2.0
    jitter: Annotated[float, Field(ge=0, le=1)] = 0.2
    budget_ratio: Annotated[float, Field(ge=0, le=1)] = 1.0
    retry_on: list[FailureReason] = Field(
        default_factory=lambda: list(RETRYABLE_REASONS)
    )


class CircuitBreakerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    failure_threshold: Annotated[int, Field(ge=1, le=1000)] = 5
    cooldown_ms: Annotated[float, Field(ge=0, le=600_000)] = 10_000.0
    half_open_max_calls: Annotated[int, Field(ge=1, le=100)] = 2
    success_threshold: Annotated[int, Field(ge=1, le=100)] = 2


class NodeSpec(BaseModel):
    """A single component in the architecture graph."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=80, pattern=r"^[a-zA-Z0-9_\-]+$")
    label: str = Field(min_length=1, max_length=80)
    type: ComponentType
    description: str = ""

    # Layout (React Flow coordinates). Kept here so architectures round-trip.
    x: float = 0.0
    y: float = 0.0

    # Performance model
    latency_ms: Annotated[float, Field(gt=0, le=600_000)] = 50.0
    latency_sigma: Annotated[float, Field(ge=0, le=2)] = 0.35
    timeout_ms: Annotated[float, Field(gt=0, le=600_000)] = 5_000.0
    availability: Annotated[float, Field(ge=0, le=1)] = 0.999
    failure_probability: Annotated[float, Field(ge=0, le=1)] = 0.0

    # Capacity / queueing
    concurrency: Annotated[int, Field(ge=1, le=10_000)] = 32
    queue_limit: Annotated[int, Field(ge=0, le=100_000)] = 256
    queue_timeout_ms: Annotated[float, Field(ge=0, le=600_000)] = 1_500.0

    # Resilience
    retry: RetryPolicy = Field(default_factory=RetryPolicy)
    circuit_breaker: CircuitBreakerConfig = Field(
        default_factory=CircuitBreakerConfig
    )
    fallback_id: str | None = None
    dependency_mode: Literal["all", "any"] = "all"
    failure_domain: str = ""

    # Quality / semantics
    quality: Annotated[float, Field(ge=0, le=1)] = 1.0
    min_quality: Annotated[float, Field(ge=0, le=1)] = 0.0
    cache_ttl_ms: Annotated[float, Field(ge=0, le=86_400_000)] = 0.0
    cache_capacity: Annotated[int, Field(ge=1, le=100_000)] = 1_000

    # Cost model (estimates only, clearly labelled in the UI)
    cost_per_call: Annotated[float, Field(ge=0, le=1_000)] = 0.0
    tokens_per_call: Annotated[int, Field(ge=0, le=10_000_000)] = 0
    token_limit: Annotated[int, Field(ge=0, le=10_000_000)] = 0

    @field_validator("fallback_id")
    @classmethod
    def _fallback_not_blank(cls, v: str | None) -> str | None:
        return v or None

    @model_validator(mode="after")
    def _semantic_checks(self) -> "NodeSpec":
        if self.fallback_id == self.id:
            raise ValueError("a node cannot fall back to itself")
        if self.token_limit and self.tokens_per_call > self.token_limit:
            raise ValueError(
                f"node '{self.id}' requires {self.tokens_per_call} tokens per call "
                f"but its token_limit is {self.token_limit}"
            )
        return self


class EdgeSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    source: str
    target: str


class ArchitectureSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(default_factory=lambda: f"arch_{uuid.uuid4().hex[:12]}")
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    nodes: list[NodeSpec] = Field(default_factory=list)
    edges: list[EdgeSpec] = Field(default_factory=list)
    version: int = 1
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class InjectionSpec(BaseModel):
    """A time-bounded perturbation applied to matching components."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(default_factory=lambda: f"inj_{uuid.uuid4().hex[:8]}")
    kind: InjectionKind
    target: str = Field(
        min_length=1,
        description="Node id, 'domain:<name>', or '*' for all components.",
    )
    label: str = ""
    severity: Annotated[float, Field(gt=0, le=1)] = 0.8
    probability: Annotated[float, Field(gt=0, le=1)] = 1.0
    start_s: Annotated[float, Field(ge=0, le=86_400)] = 5.0
    duration_s: Annotated[float, Field(gt=0, le=86_400)] = 20.0
    recovery: RecoveryCurve = RecoveryCurve.STEP
    recovery_s: Annotated[float, Field(ge=0, le=86_400)] = 0.0
    chain: list[str] = Field(
        default_factory=list,
        description="For cascading injections: ordered node ids to fail in sequence.",
    )
    stagger_s: Annotated[float, Field(ge=0, le=600)] = 0.5

    @field_validator("label")
    @classmethod
    def _default_label(cls, v: str, info) -> str:
        if v:
            return v
        kind = info.data.get("kind")
        return kind.value if kind is not None else "injection"

    @model_validator(mode="after")
    def _cascading_needs_chain(self) -> "InjectionSpec":
        if self.kind == InjectionKind.CASCADING and len(self.chain) < 2:
            raise ValueError("cascading injections require a chain of >= 2 node ids")
        return self


class ScenarioSpec(BaseModel):
    """Everything needed to reproduce a simulation, minus the architecture."""

    model_config = ConfigDict(extra="forbid")

    name: str = "Untitled experiment"
    description: str = ""
    seed: Annotated[int, Field(ge=0, le=2**32 - 1)] = 1337
    requests: Annotated[int, Field(ge=1, le=20_000)] = 200
    arrival_rate_rps: Annotated[float, Field(gt=0, le=10_000)] = 20.0
    duration_s: Annotated[float, Field(gt=0, le=86_400)] = 60.0
    request_timeout_ms: Annotated[float, Field(gt=0, le=600_000)] = 30_000.0
    warmup_requests: Annotated[int, Field(ge=0, le=20_000)] = 0
    query_working_set: Annotated[int, Field(ge=1, le=100_000)] = 64
    injections: list[InjectionSpec] = Field(default_factory=list)

    @model_validator(mode="after")
    def _warmup_lt_requests(self) -> "ScenarioSpec":
        if self.warmup_requests >= self.requests:
            raise ValueError("warmup_requests must be smaller than requests")
        return self


# ---------------------------------------------------------------------------
# Runtime result models
# ---------------------------------------------------------------------------


class NodeResult(BaseModel):
    ok: bool
    node_id: str
    reason: FailureReason | None = None
    latency_ms: float = 0.0
    service_ms: float = 0.0
    queue_ms: float = 0.0
    quality: float = 1.0
    attempts: int = 1
    fallback_used: bool = False
    cache_hit: bool = False
    origin: bool = False
    caused_by: str | None = None
    detail: str = ""


class TimelineEvent(BaseModel):
    seq: int
    t: float  # simulated seconds
    type: str
    node_id: str | None = None
    request_id: int | None = None
    severity: Literal["info", "warning", "error", "success"] = "info"
    message: str = ""
    data: dict[str, Any] = Field(default_factory=dict)


class RequestRecord(BaseModel):
    id: int
    started_at: float
    completed_at: float
    success: bool
    latency_ms: float
    quality: float = 1.0
    failed_node: str | None = None
    failure_reason: FailureReason | None = None
    failure_chain: list[dict[str, Any]] = Field(default_factory=list)
    retries: int = 0
    fallback_used: bool = False
    cache_hits: int = 0
    cost: float = 0.0
    warmup: bool = False


class NodeSummary(BaseModel):
    id: str
    label: str
    type: ComponentType
    calls: int = 0
    successes: int = 0
    failures: int = 0
    failure_rate: float = 0.0
    failure_reasons: dict[str, int] = Field(default_factory=dict)
    retries: int = 0
    avg_latency_ms: float = 0.0
    p50_latency_ms: float = 0.0
    p95_latency_ms: float = 0.0
    max_latency_ms: float = 0.0
    avg_queue_ms: float = 0.0
    busy_ms: float = 0.0
    utilization: float = 0.0
    breaker_opens: int = 0
    breaker_state: str = "CLOSED"
    fallback_activations: int = 0
    cache_hits: int = 0
    originated_failures: int = 0
    impacted_failures: int = 0
    cost: float = 0.0
    status: Literal["healthy", "degraded", "failed", "recovering", "isolated"] = (
        "healthy"
    )
    status_reason: str = ""


class Summary(BaseModel):
    source: Literal["simulation"] = "simulation"
    simulated: bool = True
    requests_total: int = 0
    requests_measured: int = 0
    succeeded: int = 0
    failed: int = 0
    success_rate: float = 0.0
    failure_rate: float = 0.0
    availability: float = 0.0
    latency_p50_ms: float = 0.0
    latency_p95_ms: float = 0.0
    latency_p99_ms: float = 0.0
    latency_avg_ms: float = 0.0
    throughput_rps: float = 0.0
    goodput_rps: float = 0.0
    simulated_window_s: float = 0.0
    first_failure_at_s: float | None = None
    last_failure_at_s: float | None = None
    recovery_time_ms: float | None = None
    total_cost: float = 0.0
    cost_per_request: float = 0.0
    retries: int = 0
    fallback_activations: int = 0
    circuit_opens: int = 0
    degraded_successes: int = 0
    failed_components: list[str] = Field(default_factory=list)
    error_budget_burn_rate: float | None = None
    resilience_score: float = 0.0
    resilience_formula: str = (
        "100 × success_rate, reduced to 85% when recovery exceeded 10s "
        "and 60% when the system never recovered"
    )


class PropagationEdge(BaseModel):
    source: str
    target: str
    count: int
    reasons: dict[str, int] = Field(default_factory=dict)
    example_request: int | None = None


class RootCause(BaseModel):
    node_id: str
    label: str
    score: float
    originated_failures: int
    impacted_failures: int
    failure_reasons: dict[str, int] = Field(default_factory=dict)
    injections: list[str] = Field(default_factory=list)
    explanation: str = ""


class Recommendation(BaseModel):
    id: str
    title: str
    category: Literal[
        "redundancy", "retry", "circuit_breaker", "capacity", "timeout", "quality", "cost"
    ]
    priority: Literal["high", "medium", "low"]
    evidence: str
    action: str
    measured_basis: str = "simulation"


class RecoveryEvent(BaseModel):
    t: float
    kind: str
    node_id: str | None = None
    message: str = ""


class SimulationResult(BaseModel):
    simulation_id: str
    architecture_id: str
    architecture_name: str
    architecture: ArchitectureSpec
    scenario: ScenarioSpec
    status: Literal["completed", "failed"] = "completed"
    summary: Summary
    nodes: dict[str, NodeSummary] = Field(default_factory=dict)
    requests: list[RequestRecord] = Field(default_factory=list)
    timeline: list[TimelineEvent] = Field(default_factory=list)
    propagation: list[PropagationEdge] = Field(default_factory=list)
    root_causes: list[RootCause] = Field(default_factory=list)
    recommendations: list[Recommendation] = Field(default_factory=list)
    recovery_events: list[RecoveryEvent] = Field(default_factory=list)
    bottlenecks: list[dict[str, Any]] = Field(default_factory=list)
    theoretical: dict[str, Any] = Field(default_factory=dict)
    limitations: list[str] = Field(default_factory=list)
    wall_time_ms: float = 0.0
    created_at: datetime = Field(default_factory=utcnow)


class ComparisonResult(BaseModel):
    id: str
    name: str
    scenario: ScenarioSpec
    architecture_a: ArchitectureSpec
    architecture_b: ArchitectureSpec
    a: dict[str, Any]
    b: dict[str, Any]
    deltas: dict[str, Any]
    winner: Literal["a", "b", "tie"]
    verdict: str
    notes: list[str] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=utcnow)
