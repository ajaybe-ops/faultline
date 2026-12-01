"""Time-bounded fault injection.

An injection is not a boolean flag. It has a start time, a duration, a
severity, a per-call probability, and an optional recovery ramp. Effects are
evaluated continuously as simulated time advances, which is what allows a
scenario to show degradation, failure, and recovery in one run.

Cascading injections are expanded into staggered outages along an explicit
chain, so the propagation is caused by real component failures rather than a
scripted animation.
"""

from __future__ import annotations

import random
from dataclasses import dataclass, field

from .models import (
    FailureReason,
    InjectionKind,
    InjectionSpec,
    NodeSpec,
    RecoveryCurve,
)


@dataclass(frozen=True)
class ResolvedInjection:
    parent_id: str
    kind: InjectionKind
    target: str
    label: str
    severity: float
    probability: float
    start_s: float
    duration_s: float
    recovery: RecoveryCurve
    recovery_s: float
    chain_index: int | None = None

    @property
    def end_s(self) -> float:
        return self.start_s + self.duration_s

    @property
    def recovered_s(self) -> float:
        return self.end_s + self.recovery_s


@dataclass
class ActiveEffect:
    latency_mult: float = 1.0
    availability_override: float | None = None
    extra_failure: float = 0.0
    failure_reason: FailureReason | None = None
    reject_probability: float = 0.0
    timeout_probability: float = 0.0
    quality_override: float | None = None
    labels: list[str] = field(default_factory=list)

    @property
    def is_active(self) -> bool:
        return (
            self.latency_mult != 1.0
            or self.availability_override is not None
            or self.extra_failure > 0
            or self.reject_probability > 0
            or self.timeout_probability > 0
            or self.quality_override is not None
        )


_KIND_REASON: dict[InjectionKind, FailureReason] = {
    InjectionKind.OUTAGE: FailureReason.UNAVAILABLE,
    InjectionKind.DB_UNAVAILABLE: FailureReason.UNAVAILABLE,
    InjectionKind.TIMEOUT: FailureReason.TIMEOUT,
    InjectionKind.RATE_LIMIT: FailureReason.RATE_LIMITED,
    InjectionKind.MALFORMED: FailureReason.MALFORMED_RESPONSE,
    InjectionKind.TOKEN_EXHAUSTION: FailureReason.TOKEN_EXHAUSTED,
    InjectionKind.DEPENDENCY_FAILURE: FailureReason.DEPENDENCY_FAILURE,
}


def expand_injections(injections: list[InjectionSpec]) -> list[ResolvedInjection]:
    resolved: list[ResolvedInjection] = []
    for inj in injections:
        if inj.kind is InjectionKind.CASCADING:
            for index, node_id in enumerate(inj.chain):
                resolved.append(
                    ResolvedInjection(
                        parent_id=inj.id,
                        kind=InjectionKind.OUTAGE,
                        target=node_id,
                        label=f"{inj.label or 'cascading'} · stage {index + 1}",
                        severity=inj.severity,
                        probability=inj.probability,
                        start_s=inj.start_s + index * inj.stagger_s,
                        duration_s=inj.duration_s,
                        recovery=inj.recovery,
                        recovery_s=inj.recovery_s,
                        chain_index=index,
                    )
                )
            continue
        resolved.append(
            ResolvedInjection(
                parent_id=inj.id,
                kind=inj.kind,
                target=inj.target,
                label=inj.label or inj.kind.value,
                severity=inj.severity,
                probability=inj.probability,
                start_s=inj.start_s,
                duration_s=inj.duration_s,
                recovery=inj.recovery,
                recovery_s=inj.recovery_s,
            )
        )
    return resolved


def _matches(target: str, node: NodeSpec) -> bool:
    if target == "*":
        return True
    if target.startswith("domain:"):
        return node.failure_domain == target.removeprefix("domain:")
    return node.id == target


def _envelope(inj: ResolvedInjection, t: float) -> float:
    """0 before the window, 1 during it, then a step or linear recovery."""
    if t < inj.start_s:
        return 0.0
    if t < inj.end_s:
        return 1.0
    if inj.recovery is RecoveryCurve.LINEAR and inj.recovery_s > 0:
        return max(0.0, 1.0 - (t - inj.end_s) / inj.recovery_s)
    return 0.0


class InjectionEngine:
    def __init__(self, injections: list[InjectionSpec]) -> None:
        self.original = injections
        self.resolved = expand_injections(injections)
        self.by_target: dict[str, list[ResolvedInjection]] = {}
        for inj in self.resolved:
            self.by_target.setdefault(inj.target, []).append(inj)

    def _candidates(self, node: NodeSpec) -> list[ResolvedInjection]:
        out: list[ResolvedInjection] = []
        out.extend(self.by_target.get(node.id, ()))
        out.extend(self.by_target.get("*", ()))
        if node.failure_domain:
            out.extend(self.by_target.get(f"domain:{node.failure_domain}", ()))
        return out

    def effect_for(
        self, node: NodeSpec, t: float, rng: random.Random
    ) -> ActiveEffect:
        effect = ActiveEffect()
        for inj in self._candidates(node):
            envelope = _envelope(inj, t)
            if envelope <= 0:
                continue
            # Per-call probability makes partial and flaky failures possible.
            if rng.random() >= inj.probability:
                continue
            intensity = inj.severity * envelope
            if intensity <= 0:
                continue
            effect.labels.append(inj.label)

            if inj.kind in (InjectionKind.OUTAGE, InjectionKind.DB_UNAVAILABLE):
                availability = max(0.0, 1.0 - intensity)
                effect.availability_override = min(
                    effect.availability_override
                    if effect.availability_override is not None
                    else 1.0,
                    availability,
                )
                if effect.failure_reason is None:
                    effect.failure_reason = _KIND_REASON[inj.kind]
            elif inj.kind is InjectionKind.LATENCY:
                effect.latency_mult *= 1.0 + 9.0 * intensity
            elif inj.kind is InjectionKind.TIMEOUT:
                effect.timeout_probability = 1.0 - (
                    (1.0 - effect.timeout_probability) * (1.0 - intensity)
                )
            elif inj.kind is InjectionKind.RATE_LIMIT:
                effect.reject_probability = 1.0 - (
                    (1.0 - effect.reject_probability) * (1.0 - intensity)
                )
                if effect.failure_reason is None:
                    effect.failure_reason = FailureReason.RATE_LIMITED
            elif inj.kind is InjectionKind.RETRIEVAL_DEGRADATION:
                degraded = max(0.0, 1.0 - 0.85 * intensity)
                effect.quality_override = min(
                    effect.quality_override if effect.quality_override is not None else 1.0,
                    degraded,
                )
            elif inj.kind in (
                InjectionKind.MALFORMED,
                InjectionKind.TOKEN_EXHAUSTION,
                InjectionKind.DEPENDENCY_FAILURE,
            ):
                effect.extra_failure = 1.0 - (
                    (1.0 - effect.extra_failure) * (1.0 - intensity)
                )
                if effect.failure_reason is None:
                    effect.failure_reason = _KIND_REASON[inj.kind]
        return effect

    def active_at(self, node: NodeSpec, t: float) -> list[ResolvedInjection]:
        return [inj for inj in self._candidates(node) if _envelope(inj, t) > 0]

    @property
    def last_effect_end_s(self) -> float:
        if not self.resolved:
            return 0.0
        return max(inj.recovered_s for inj in self.resolved)

    @property
    def failure_window(self) -> tuple[float, float] | None:
        if not self.resolved:
            return None
        return (
            min(inj.start_s for inj in self.resolved),
            max(inj.end_s for inj in self.resolved),
        )

    def describe(self) -> list[dict]:
        return [
            {
                "id": inj.id,
                "kind": inj.kind.value,
                "target": inj.target,
                "label": inj.label,
                "severity": inj.severity,
                "probability": inj.probability,
                "start_s": inj.start_s,
                "duration_s": inj.duration_s,
                "recovery": inj.recovery.value,
                "recovery_s": inj.recovery_s,
                "chain": inj.chain,
                "stagger_s": inj.stagger_s,
            }
            for inj in self.original
        ]


def latency_multiplier_for_testing(severity: float) -> float:
    """Exposed for documentation/tests: severity -> latency multiplier."""
    return 1.0 + 9.0 * max(0.0, min(1.0, severity))


def availability_for_testing(severity: float) -> float:
    return max(0.0, 1.0 - max(0.0, min(1.0, severity)))


__all__ = [
    "ActiveEffect",
    "InjectionEngine",
    "ResolvedInjection",
    "expand_injections",
    "latency_multiplier_for_testing",
    "availability_for_testing",
]
