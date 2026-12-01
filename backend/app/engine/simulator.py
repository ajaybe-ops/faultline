"""The FAULTLINE discrete-event simulation engine.

Execution model
---------------
* A request targets every terminal node (out-degree zero, excluding nodes
  that are only used as fallbacks).
* A node first resolves its dependencies, then performs its own operation.
  Dependencies are memoized per request, so a diamond-shaped graph never
  calls the same component twice for one request.
* ``dependency_mode="all"`` requires every dependency; ``"any"`` is a
  failover chain over the declared edge order (primary, then replicas).
* Each attempt can fail from availability, injected faults, rate limits,
  queue exhaustion, timeout, validation, or token limits.
* Retries, circuit breakers, queueing and fallbacks are all real state
  machines driven by the event loop.

Everything a simulation reports is derived from emitted events and request
records. There are no scripted visual states.
"""

from __future__ import annotations

import math
import time
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Callable, Generator

from .breaker import BreakerState, CircuitBreaker
from .injections import InjectionEngine
from .models import (
    ArchitectureSpec,
    FailureReason,
    NodeResult,
    NodeSpec,
    RequestRecord,
    ScenarioSpec,
    SimulationResult,
    TimelineEvent,
    utcnow,
)
from .rng import seed_stream
from .scheduler import Acquire, Call, Resource, Scheduler, Sleep

ProgressCallback = Callable[[float], None]


@dataclass
class RequestState:
    id: int
    started_at: float
    deadline_at: float
    query_key: int
    warmup: bool
    memo: dict[str, NodeResult] = field(default_factory=dict)
    in_progress: set[str] = field(default_factory=set)
    failures: list[dict[str, Any]] = field(default_factory=list)
    path: list[str] = field(default_factory=list)
    retries: int = 0
    fallback_used: bool = False
    cache_hits: int = 0
    cost: float = 0.0
    fallback_chain: set[str] = field(default_factory=set)

    @property
    def deadline_s(self) -> float:
        return self.deadline_at


@dataclass
class NodeRuntime:
    calls: int = 0
    successes: int = 0
    failures: int = 0
    failure_reasons: Counter = field(default_factory=Counter)
    retries: int = 0
    latencies: list[float] = field(default_factory=list)
    queue_times: list[float] = field(default_factory=list)
    service_ms: float = 0.0
    breaker_opens: int = 0
    fallback_activations: int = 0
    cache_hits: int = 0
    low_quality: int = 0
    originated: int = 0
    impacted: int = 0
    cost: float = 0.0
    call_log: list[tuple[float, bool, str | None]] = field(default_factory=list)


class SimulationEngine:
    """Run one architecture under one scenario."""

    def __init__(
        self,
        architecture: ArchitectureSpec,
        scenario: ScenarioSpec,
        progress: ProgressCallback | None = None,
    ) -> None:
        self.arch = architecture
        self.scenario = scenario
        self.progress = progress
        self.scheduler = Scheduler()
        self.nodes: dict[str, NodeSpec] = {n.id: n for n in architecture.nodes}
        if not self.nodes:
            raise ValueError("architecture has no nodes")

        self.deps: dict[str, list[str]] = {nid: [] for nid in self.nodes}
        self.out: dict[str, list[str]] = {nid: [] for nid in self.nodes}
        for edge in architecture.edges:
            self.deps[edge.target].append(edge.source)
            self.out[edge.source].append(edge.target)

        fallback_targets = {
            n.fallback_id for n in architecture.nodes if n.fallback_id in self.nodes
        }
        self.terminals = [
            nid
            for nid, n in self.nodes.items()
            if not self.out[nid] and nid not in fallback_targets
        ]
        if not self.terminals:
            raise ValueError(
                "architecture has no terminal component; add a node with no outgoing edge"
            )

        self.injections = InjectionEngine(scenario.injections)
        self.breakers = {
            nid: CircuitBreaker(nid, n.circuit_breaker) for nid, n in self.nodes.items()
        }
        self.resources = {
            nid: Resource(nid, n.concurrency, n.queue_limit, self.scheduler)
            for nid, n in self.nodes.items()
        }
        self.cache: dict[str, dict[int, tuple[float, float]]] = {
            nid: {} for nid, n in self.nodes.items() if n.type.value == "cache"
        }

        self.runtime: dict[str, NodeRuntime] = {nid: NodeRuntime() for nid in self.nodes}
        self.events: list[TimelineEvent] = []
        self.requests: list[RequestRecord] = []
        self.scheduled_requests = 0
        self.completed_requests = 0
        self.started_at = 0.0
        self._sim_start_wall = 0.0
        self._last_progress = -1.0
        self._breaker_events: list[dict[str, Any]] = []
        self._cache_evictions = 0

    # ------------------------------------------------------------------
    # Event log
    # ------------------------------------------------------------------

    def _emit(
        self,
        type: str,
        message: str = "",
        *,
        node_id: str | None = None,
        request_id: int | None = None,
        severity: str = "info",
        **data: Any,
    ) -> None:
        self.events.append(
            TimelineEvent(
                seq=len(self.events) + 1,
                t=round(self.scheduler.now, 4),
                type=type,
                node_id=node_id,
                request_id=request_id,
                severity=severity,  # type: ignore[arg-type]
                message=message,
                data=data,
            )
        )

    # ------------------------------------------------------------------
    # Setup
    # ------------------------------------------------------------------

    def _schedule_injections(self) -> None:
        for inj in self.injections.resolved:
            self.scheduler.schedule_at(
                inj.start_s,
                self._emit_injection,
                "injection_started",
                inj.label,
                inj.target,
                inj.kind.value,
                inj.parent_id,
            )
            self.scheduler.schedule_at(
                inj.end_s,
                self._emit_injection,
                "injection_ended",
                inj.label,
                inj.target,
                inj.kind.value,
                inj.parent_id,
            )
            if inj.recovery_s > 0:
                self.scheduler.schedule_at(
                    inj.recovered_s,
                    self._emit_injection,
                    "injection_recovered",
                    inj.label,
                    inj.target,
                    inj.kind.value,
                    inj.parent_id,
                )

    def _emit_injection(
        self, type: str, label: str, target: str, kind: str, parent_id: str
    ) -> None:
        severity = "warning" if type != "injection_recovered" else "success"
        self._emit(
            type,
            f"{label} ({kind}) on {target}",
            severity=severity,
            target=target,
            kind=kind,
            injection_id=parent_id,
        )

    def _schedule_arrivals(self) -> None:
        rng = seed_stream(self.scenario.seed, "arrivals")
        t = 0.0
        count = 0
        while count < self.scenario.requests:
            t += rng.expovariate(self.scenario.arrival_rate_rps)
            if count > 0 and t > self.scenario.duration_s:
                break
            self.scheduler.schedule_at(t, self._start_request, count)
            count += 1
        self.scheduled_requests = count

    def _start_request(self, index: int) -> None:
        rng = seed_stream(self.scenario.seed, "query", index)
        # Skewed working set: a few keys dominate, as in real query traffic.
        query_key = int(self.scenario.query_working_set * (rng.random() ** 2))
        req = RequestState(
            id=index,
            started_at=self.scheduler.now,
            deadline_at=self.scheduler.now + self.scenario.request_timeout_ms / 1000.0,
            query_key=min(query_key, self.scenario.query_working_set - 1),
            warmup=index < self.scenario.warmup_requests,
        )
        self._emit(
            "request_started",
            f"request {index} entered the system",
            request_id=index,
            warmup=req.warmup,
        )
        self.scheduler.spawn(
            self._execute_request(req),
            name=f"request-{index}",
            on_error=lambda exc, r=req: self._on_request_error(r, exc),
        )

    def _on_request_error(self, req: RequestState, exc: BaseException) -> None:
        self._emit(
            "simulation_error",
            f"request {req.id} aborted: {exc}",
            request_id=req.id,
            severity="error",
        )
        record = RequestRecord(
            id=req.id,
            started_at=req.started_at,
            completed_at=self.scheduler.now,
            success=False,
            latency_ms=(self.scheduler.now - req.started_at) * 1000.0,
            failed_node=None,
            failure_reason=FailureReason.INTERNAL_ERROR,
            failure_chain=req.failures,
            retries=req.retries,
            cost=req.cost,
            warmup=req.warmup,
        )
        self._finish_request(req, record)

    # ------------------------------------------------------------------
    # Request execution
    # ------------------------------------------------------------------

    def _execute_request(
        self, req: RequestState
    ) -> Generator[Any, Any, RequestRecord]:
        terminal_results: list[NodeResult] = []
        for terminal in self.terminals:
            result = yield from self._execute_node(req, terminal)
            terminal_results.append(result)

        success = bool(terminal_results) and all(r.ok for r in terminal_results)
        quality = (
            min(r.quality for r in terminal_results) if terminal_results else 0.0
        )
        completed_at = self.scheduler.now

        if success:
            self._emit(
                "request_completed",
                f"request {req.id} completed in "
                f"{(completed_at - req.started_at) * 1000:.1f} ms",
                request_id=req.id,
                severity="success",
                quality=round(quality, 3),
                fallback=req.fallback_used,
            )
            failed_node = None
            failure_reason = None
        else:
            failing = next((r for r in terminal_results if not r.ok), None)
            origin = next((f for f in req.failures if f["origin"]), None)
            failed_node = (origin or {}).get("node_id") or (
                failing.node_id if failing else None
            )
            failure_reason = (
                FailureReason((origin or {}).get("reason"))
                if origin and origin.get("reason")
                else (failing.reason if failing else FailureReason.INTERNAL_ERROR)
            )
            self._emit(
                "request_failed",
                f"request {req.id} failed at {failed_node} "
                f"({failure_reason.value if failure_reason else 'unknown'})",
                request_id=req.id,
                severity="error",
                failed_node=failed_node,
                reason=failure_reason.value if failure_reason else None,
            )

        record = RequestRecord(
            id=req.id,
            started_at=req.started_at,
            completed_at=completed_at,
            success=success,
            latency_ms=(completed_at - req.started_at) * 1000.0,
            quality=round(quality, 4),
            failed_node=failed_node,
            failure_reason=failure_reason,
            failure_chain=req.failures,
            retries=req.retries,
            fallback_used=req.fallback_used,
            cache_hits=req.cache_hits,
            cost=round(req.cost, 6),
            warmup=req.warmup,
        )
        self._finish_request(req, record)
        return record

    def _finish_request(self, req: RequestState, record: RequestRecord) -> None:
        self.requests.append(record)
        self.completed_requests += 1
        if self.progress is not None:
            total = max(1, self.scheduled_requests)
            fraction = self.completed_requests / total
            if fraction - self._last_progress >= 0.02 or self.completed_requests == total:
                self._last_progress = fraction
                self.progress(min(1.0, fraction))

    # ------------------------------------------------------------------
    # Node execution
    # ------------------------------------------------------------------

    def _execute_node(
        self, req: RequestState, node_id: str
    ) -> Generator[Any, Any, NodeResult]:
        if node_id in req.memo:
            return req.memo[node_id]
        node = self.nodes[node_id]
        if node_id in req.in_progress:
            result = NodeResult(
                ok=False,
                node_id=node_id,
                reason=FailureReason.CONFIGURATION_ERROR,
                detail="cycle detected at runtime",
                origin=True,
            )
            req.memo[node_id] = result
            return result
        req.in_progress.add(node_id)
        try:
            result = yield from self._execute_node_inner(req, node)
        finally:
            req.in_progress.discard(node_id)
        req.memo[node_id] = result
        return result

    def _execute_node_inner(
        self, req: RequestState, node: NodeSpec
    ) -> Generator[Any, Any, NodeResult]:
        # 1. Cache lookup happens before dependency resolution: a hit skips
        #    the entire upstream branch, exactly like a read-through cache.
        if node.type.value == "cache" and node.cache_ttl_ms > 0:
            hit = self._cache_lookup(node, req)
            if hit is not None:
                quality = hit
                latency = min(node.latency_ms, 2.0)
                yield Sleep(latency / 1000.0)
                result = NodeResult(
                    ok=True,
                    node_id=node.id,
                    latency_ms=latency,
                    service_ms=latency,
                    quality=min(quality, node.quality),
                    cache_hit=True,
                )
                req.cache_hits += 1
                if not req.warmup:
                    self.runtime[node.id].cache_hits += 1
                self._record_node_call(req, node, result)
                self._emit(
                    "cache_hit",
                    f"cache hit on {node.id}",
                    node_id=node.id,
                    request_id=req.id,
                    severity="success",
                    latency_ms=round(latency, 2),
                )
                if node.id not in req.path:
                    req.path.append(node.id)
                return result
            self._emit(
                "cache_miss",
                f"cache miss on {node.id}",
                node_id=node.id,
                request_id=req.id,
            )

        # 2. Request deadline applies across the whole traversal.
        if self.scheduler.now > req.deadline_at:
            result = self._fail(
                node,
                FailureReason.DEADLINE_EXCEEDED,
                origin=True,
                detail="request deadline exceeded before component call",
            )
            self._record_failure(req, node, result)
            self._record_node_call(req, node, result)
            return result

        # 3. Dependencies.
        dep_results: list[NodeResult] = []
        dep_failure: NodeResult | None = None
        deps = self.deps[node.id]
        if node.dependency_mode == "any" and deps:
            for dep in deps:
                candidate = yield from self._execute_node(req, dep)
                if candidate.ok:
                    dep_results = [candidate]
                    dep_failure = None
                    break
                dep_failure = candidate
            if not dep_results and dep_failure is not None:
                return self._propagate_dependency_failure(req, node, dep_failure)
        else:
            for dep in deps:
                candidate = yield from self._execute_node(req, dep)
                if not candidate.ok:
                    dep_failure = candidate
                    break
                dep_results.append(candidate)
            if dep_failure is not None:
                return self._propagate_dependency_failure(req, node, dep_failure)

        upstream_quality = min((r.quality for r in dep_results), default=1.0)
        quality_source = (
            min(dep_results, key=lambda r: r.quality).node_id if dep_results else None
        )

        if self.scheduler.now > req.deadline_at:
            result = self._fail(
                node,
                FailureReason.DEADLINE_EXCEEDED,
                origin=True,
                detail="request deadline exceeded after dependency resolution",
            )
            self._record_failure(req, node, result)
            self._record_node_call(req, node, result)
            return result

        # 4. Own operation with retries and breaker gating.
        breaker = self.breakers[node.id]
        max_attempts = node.retry.max_attempts
        last_failure: NodeResult | None = None
        for attempt in range(1, max_attempts + 1):
            if self.scheduler.now > req.deadline_at:
                last_failure = self._fail(
                    node,
                    FailureReason.DEADLINE_EXCEEDED,
                    origin=True,
                    detail="request deadline exceeded before attempt",
                )
                self._record_failure(req, node, last_failure)
                self._record_node_call(req, node, last_failure)
                break

            previous_state = breaker.state
            allowed, breaker_state = breaker.on_attempt_start(self.scheduler.now)
            if previous_state is BreakerState.OPEN and breaker.state is BreakerState.HALF_OPEN:
                self._emit(
                    "circuit_half_open",
                    f"{node.id} circuit HALF_OPEN: probing recovery",
                    node_id=node.id,
                    severity="warning",
                )
            if not allowed:
                result = NodeResult(
                    ok=False,
                    node_id=node.id,
                    reason=FailureReason.CIRCUIT_OPEN,
                    detail=f"circuit {breaker_state.value}",
                )
                self._record_failure(req, node, result)
                self._record_node_call(req, node, result)
                self._emit(
                    "circuit_blocked",
                    f"{node.id} fast-failed: circuit {breaker_state.value}",
                    node_id=node.id,
                    request_id=req.id,
                    severity="warning",
                )
                last_failure = result
                break

            try:
                result = yield from self._attempt(
                    req, node, attempt, upstream_quality, quality_source
                )
            except Exception:
                breaker.on_attempt_result(False, self.scheduler.now)
                raise

            transition = breaker.on_attempt_result(result.ok, self.scheduler.now)
            self._handle_breaker_transition(node, breaker, transition, result)

            if result.ok:
                if node.type.value == "cache" and node.cache_ttl_ms > 0:
                    self._cache_store(node, req, result.quality)
                return result

            last_failure = result
            self._record_failure(req, node, result)
            if (
                result.reason not in node.retry.retry_on
                or attempt >= max_attempts
                or result.reason is FailureReason.CIRCUIT_OPEN
            ):
                break
            if not self._retry_admitted(node, req, attempt):
                self._emit(
                    "retry_budget_exhausted",
                    f"{node.id}: retry budget denied attempt {attempt + 1}",
                    node_id=node.id,
                    request_id=req.id,
                    severity="warning",
                )
                break
            backoff_ms = self._backoff_ms(node, req, attempt)
            req.retries += 1
            self.runtime[node.id].retries += 1
            self._emit(
                "node_retry",
                f"{node.id} retry {attempt}/{max_attempts - 1} in {backoff_ms:.0f} ms "
                f"after {result.reason.value if result.reason else 'failure'}",
                node_id=node.id,
                request_id=req.id,
                severity="warning",
                backoff_ms=round(backoff_ms, 2),
            )
            yield Sleep(backoff_ms / 1000.0)

        # 5. Fallback routing.
        if (
            last_failure is not None
            and node.fallback_id
            and node.fallback_id in self.nodes
            and node.id not in req.fallback_chain
        ):
            req.fallback_chain.add(node.id)
            self._emit(
                "fallback_started",
                f"{node.id} routing to fallback {node.fallback_id}",
                node_id=node.id,
                request_id=req.id,
                severity="warning",
                fallback_id=node.fallback_id,
            )
            fallback_result = yield from self._execute_node(req, node.fallback_id)
            if fallback_result.ok:
                req.fallback_used = True
                if not req.warmup:
                    self.runtime[node.id].fallback_activations += 1
                self._emit(
                    "fallback_succeeded",
                    f"{node.id} recovered via {node.fallback_id}",
                    node_id=node.id,
                    request_id=req.id,
                    severity="success",
                    fallback_id=node.fallback_id,
                )
                return fallback_result.model_copy(
                    update={"fallback_used": True, "detail": f"served by {node.fallback_id}"}
                )
            self._emit(
                "fallback_failed",
                f"{node.id} fallback {node.fallback_id} also failed",
                node_id=node.id,
                request_id=req.id,
                severity="error",
            )

        return last_failure or self._fail(
            node, FailureReason.INTERNAL_ERROR, origin=True, detail="no attempt made"
        )

    def _propagate_dependency_failure(
        self, req: RequestState, node: NodeSpec, dep_failure: NodeResult
    ) -> NodeResult:
        result = NodeResult(
            ok=False,
            node_id=node.id,
            reason=FailureReason.DEPENDENCY_FAILURE,
            caused_by=dep_failure.node_id,
            detail=f"upstream {dep_failure.node_id} failed with "
            f"{dep_failure.reason.value if dep_failure.reason else 'error'}",
        )
        self._record_failure(req, node, result)
        self._emit(
            "dependency_failed",
            f"{node.id} could not execute: upstream {dep_failure.node_id} failed",
            node_id=node.id,
            request_id=req.id,
            severity="error",
            caused_by=dep_failure.node_id,
            reason=FailureReason.DEPENDENCY_FAILURE.value,
        )
        return result

    # ------------------------------------------------------------------
    # One attempt
    # ------------------------------------------------------------------

    def _attempt(
        self,
        req: RequestState,
        node: NodeSpec,
        attempt: int,
        upstream_quality: float,
        quality_source: str | None,
    ) -> Generator[Any, Any, NodeResult]:
        rng = seed_stream(self.scenario.seed, "attempt", req.id, node.id, attempt)
        effect = self.injections.effect_for(node, self.scheduler.now, rng)
        self._emit(
            "node_started",
            f"{node.id} attempt {attempt}",
            node_id=node.id,
            request_id=req.id,
            attempt=attempt,
            injected=effect.is_active,
        )
        if node.id not in req.path:
            req.path.append(node.id)

        # Rate limiting rejects before consuming capacity.
        if effect.reject_probability > 0 and rng.random() < effect.reject_probability:
            return self._finish_attempt(
                req,
                node,
                self._fail(
                    node,
                    FailureReason.RATE_LIMITED,
                    origin=True,
                    detail=f"injected rate limit ({', '.join(effect.labels)})",
                ),
                attempt,
            )

        effective_availability = node.availability
        if effect.availability_override is not None:
            effective_availability = min(
                effective_availability, effect.availability_override
            )
        if rng.random() > effective_availability:
            return self._finish_attempt(
                req,
                node,
                self._fail(
                    node,
                    FailureReason.UNAVAILABLE,
                    origin=True,
                    detail=(
                        f"injected outage ({', '.join(effect.labels)})"
                        if effect.labels
                        else "component unavailable"
                    ),
                ),
                attempt,
            )

        if node.failure_probability > 0 and rng.random() < node.failure_probability:
            return self._finish_attempt(
                req,
                node,
                self._fail(
                    node,
                    FailureReason.INTERNAL_ERROR,
                    origin=True,
                    detail="configured failure probability",
                ),
                attempt,
            )

        if effect.extra_failure > 0 and rng.random() < effect.extra_failure:
            reason = effect.failure_reason or FailureReason.INTERNAL_ERROR
            return self._finish_attempt(
                req,
                node,
                self._fail(
                    node,
                    reason,
                    origin=True,
                    detail=f"injected {reason.value}",
                ),
                attempt,
            )

        queue_start = self.scheduler.now
        resource = self.resources[node.id]
        granted = yield Acquire(resource, node.queue_timeout_ms / 1000.0)
        queue_ms = (self.scheduler.now - queue_start) * 1000.0
        if not granted:
            reason = (
                FailureReason.OVERLOADED
                if len(resource.waiters) >= resource.queue_limit
                else FailureReason.QUEUE_TIMEOUT
            )
            return self._finish_attempt(
                req,
                node,
                self._fail(
                    node,
                    reason,
                    origin=True,
                    queue_ms=queue_ms,
                    latency_ms=queue_ms,
                    detail=(
                        f"queue full ({resource.queue_limit})"
                        if reason is FailureReason.OVERLOADED
                        else f"waited {queue_ms:.0f} ms for a capacity slot"
                    ),
                ),
                attempt,
            )

        try:
            if self.scheduler.now > req.deadline_at:
                return self._finish_attempt(
                    req,
                    node,
                    self._fail(
                        node,
                        FailureReason.DEADLINE_EXCEEDED,
                        origin=True,
                        queue_ms=queue_ms,
                        latency_ms=queue_ms,
                        detail="request deadline exceeded while queued",
                    ),
                    attempt,
                )

            sigma = max(0.001, node.latency_sigma)
            latency_ms = (
                node.latency_ms
                * math.exp(sigma * rng.normalvariate(0.0, 1.0) - 0.5 * sigma * sigma)
                * effect.latency_mult
            )
            latency_ms = max(0.05, latency_ms)

            remaining_ms = max(0.0, (req.deadline_at - self.scheduler.now) * 1000.0)
            forced_timeout = (
                effect.timeout_probability > 0
                and rng.random() < effect.timeout_probability
            )
            exceeds_component_timeout = latency_ms > node.timeout_ms
            exceeds_deadline = latency_ms > remaining_ms

            if exceeds_component_timeout or forced_timeout or exceeds_deadline:
                if exceeds_component_timeout or forced_timeout:
                    service_ms = min(node.timeout_ms, remaining_ms)
                    reason = FailureReason.TIMEOUT
                    detail = (
                        f"service time {latency_ms:.0f} ms exceeded "
                        f"timeout {node.timeout_ms:.0f} ms"
                    )
                else:
                    service_ms = remaining_ms
                    reason = FailureReason.DEADLINE_EXCEEDED
                    detail = (
                        f"service time {latency_ms:.0f} ms exceeded the "
                        f"{remaining_ms:.0f} ms left in the request deadline"
                    )
                yield Sleep(service_ms / 1000.0)
                return self._finish_attempt(
                    req,
                    node,
                    self._fail(
                        node,
                        reason,
                        origin=True,
                        latency_ms=queue_ms + service_ms,
                        service_ms=service_ms,
                        queue_ms=queue_ms,
                        detail=detail,
                    ),
                    attempt,
                )

            yield Sleep(latency_ms / 1000.0)
            quality = min(upstream_quality, node.quality)
            if effect.quality_override is not None:
                quality = min(quality, effect.quality_override)

            if node.type.value == "validator" and quality < node.min_quality:
                return self._finish_attempt(
                    req,
                    node,
                    NodeResult(
                        ok=False,
                        node_id=node.id,
                        reason=FailureReason.VALIDATION_FAILED,
                        latency_ms=queue_ms + latency_ms,
                        service_ms=latency_ms,
                        queue_ms=queue_ms,
                        quality=quality,
                        origin=True,
                        caused_by=quality_source,
                        detail=(
                            f"quality {quality:.2f} below validator threshold "
                            f"{node.min_quality:.2f}"
                        ),
                    ),
                    attempt,
                )

            result = NodeResult(
                ok=True,
                node_id=node.id,
                latency_ms=queue_ms + latency_ms,
                service_ms=latency_ms,
                queue_ms=queue_ms,
                quality=quality,
            )
            return self._finish_attempt(req, node, result, attempt)
        finally:
            resource.release()

    def _finish_attempt(
        self, req: RequestState, node: NodeSpec, result: NodeResult, attempt: int
    ) -> NodeResult:
        req.cost += node.cost_per_call
        self._record_node_call(req, node, result)
        if result.ok:
            self._emit(
                "node_succeeded",
                f"{node.id} succeeded in {result.latency_ms:.1f} ms",
                node_id=node.id,
                request_id=req.id,
                severity="success",
                latency_ms=round(result.latency_ms, 2),
                quality=round(result.quality, 3),
            )
        else:
            self._emit(
                "node_failed",
                f"{node.id} failed: {result.reason.value if result.reason else 'unknown'}",
                node_id=node.id,
                request_id=req.id,
                severity="error",
                reason=result.reason.value if result.reason else None,
                latency_ms=round(result.latency_ms, 2),
                attempt=attempt,
                detail=result.detail,
            )
        return result

    # ------------------------------------------------------------------
    # Bookkeeping helpers
    # ------------------------------------------------------------------

    def _fail(
        self,
        node: NodeSpec,
        reason: FailureReason,
        *,
        origin: bool = False,
        detail: str = "",
        latency_ms: float = 0.0,
        service_ms: float = 0.0,
        queue_ms: float = 0.0,
    ) -> NodeResult:
        return NodeResult(
            ok=False,
            node_id=node.id,
            reason=reason,
            latency_ms=latency_ms,
            service_ms=service_ms,
            queue_ms=queue_ms,
            origin=origin,
            detail=detail,
            quality=0.0,
        )

    def _record_failure(
        self, req: RequestState, node: NodeSpec, result: NodeResult
    ) -> None:
        req.failures.append(
            {
                "node_id": node.id,
                "reason": result.reason.value if result.reason else "unknown",
                "caused_by": result.caused_by,
                "origin": result.origin,
                "t": round(self.scheduler.now, 4),
                "detail": result.detail,
            }
        )
        if not req.warmup:
            runtime = self.runtime[node.id]
            runtime.impacted += 1
            if result.origin:
                runtime.originated += 1

    def _record_node_call(
        self, req: RequestState, node: NodeSpec, result: NodeResult
    ) -> None:
        if req.warmup:
            return
        runtime = self.runtime[node.id]
        runtime.calls += 1
        runtime.latencies.append(result.latency_ms)
        runtime.queue_times.append(result.queue_ms)
        runtime.service_ms += result.service_ms
        runtime.cost += node.cost_per_call
        runtime.call_log.append(
            (
                round(self.scheduler.now, 4),
                result.ok,
                result.reason.value if result.reason else None,
            )
        )
        if result.ok:
            runtime.successes += 1
            if result.quality < 0.7:
                runtime.low_quality += 1
        else:
            runtime.failures += 1
            if result.reason:
                runtime.failure_reasons[result.reason.value] += 1

    def _handle_breaker_transition(
        self,
        node: NodeSpec,
        breaker: CircuitBreaker,
        transition: BreakerState | None,
        result: NodeResult,
    ) -> None:
        if transition is None:
            return
        runtime = self.runtime[node.id]
        if transition is BreakerState.OPEN:
            runtime.breaker_opens += 1
            self._breaker_events.append(
                {
                    "t": round(self.scheduler.now, 4),
                    "node_id": node.id,
                    "state": "OPEN",
                    "reason": result.reason.value if result.reason else "unknown",
                    "cooldown_ms": node.circuit_breaker.cooldown_ms,
                }
            )
            self._emit(
                "circuit_opened",
                f"{node.id} circuit OPEN for "
                f"{node.circuit_breaker.cooldown_ms:.0f} ms",
                node_id=node.id,
                severity="error",
                cooldown_ms=node.circuit_breaker.cooldown_ms,
            )
        elif transition is BreakerState.HALF_OPEN:
            self._emit(
                "circuit_half_open",
                f"{node.id} circuit HALF_OPEN: probing recovery",
                node_id=node.id,
                severity="warning",
            )
        elif transition is BreakerState.CLOSED:
            self._breaker_events.append(
                {
                    "t": round(self.scheduler.now, 4),
                    "node_id": node.id,
                    "state": "CLOSED",
                }
            )
            self._emit(
                "circuit_closed",
                f"{node.id} circuit CLOSED: recovered",
                node_id=node.id,
                severity="success",
            )

    def _retry_admitted(self, node: NodeSpec, req: RequestState, attempt: int) -> bool:
        if node.retry.budget_ratio >= 1.0:
            return True
        rng = seed_stream(
            self.scenario.seed, "retry-budget", req.id, node.id, attempt
        )
        return rng.random() < node.retry.budget_ratio

    def _backoff_ms(self, node: NodeSpec, req: RequestState, attempt: int) -> float:
        base = node.retry.backoff_ms * (node.retry.backoff_multiplier ** (attempt - 1))
        if node.retry.jitter <= 0:
            return base
        rng = seed_stream(self.scenario.seed, "backoff", req.id, node.id, attempt)
        factor = 1.0 + node.retry.jitter * (rng.random() * 2.0 - 1.0)
        return max(0.0, base * factor)

    # ------------------------------------------------------------------
    # Cache
    # ------------------------------------------------------------------

    def _cache_lookup(self, node: NodeSpec, req: RequestState) -> float | None:
        store = self.cache.get(node.id)
        if not store:
            return None
        entry = store.get(req.query_key)
        if entry is None:
            return None
        expiry, quality = entry
        if expiry < self.scheduler.now:
            del store[req.query_key]
            return None
        return quality

    def _cache_store(self, node: NodeSpec, req: RequestState, quality: float) -> None:
        store = self.cache.setdefault(node.id, {})
        expiry = self.scheduler.now + node.cache_ttl_ms / 1000.0
        store[req.query_key] = (expiry, quality)
        if len(store) > node.cache_capacity:
            oldest = min(store.items(), key=lambda kv: kv[1][0])[0]
            del store[oldest]
            self._cache_evictions += 1

    # ------------------------------------------------------------------
    # Run
    # ------------------------------------------------------------------

    def run(self) -> SimulationResult:
        from .analysis import analyze

        wall_start = time.perf_counter()
        self._sim_start_wall = wall_start
        self._emit(
            "simulation_started",
            f"seed={self.scenario.seed}, requests={self.scenario.requests}",
            severity="info",
            seed=self.scenario.seed,
            architecture=self.arch.name,
        )
        self._schedule_injections()
        self._schedule_arrivals()
        self.scheduler.run()
        wall_ms = (time.perf_counter() - wall_start) * 1000.0
        self._emit("simulation_completed", "all events processed", severity="success")
        return analyze(self, wall_time_ms=wall_ms)
