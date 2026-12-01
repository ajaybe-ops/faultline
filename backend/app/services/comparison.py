"""A/B comparison of two architectures under one scenario."""

from __future__ import annotations

import uuid
from typing import Any

from ..engine.analysis import run_simulation
from ..engine.models import (
    ArchitectureSpec,
    ComparisonResult,
    ScenarioSpec,
    SimulationResult,
    utcnow,
)
from ..engine.validation import validate_architecture


def _trim(result: SimulationResult) -> dict[str, Any]:
    data = result.model_dump(mode="json")
    data.pop("timeline", None)
    data.pop("requests", None)
    return data


def _delta(a: float | None, b: float | None) -> float | None:
    if a is None or b is None:
        return None
    return round(b - a, 4)


def compare_architectures(
    architecture_a: ArchitectureSpec,
    architecture_b: ArchitectureSpec,
    scenario: ScenarioSpec,
    name: str = "",
) -> ComparisonResult:
    for label, architecture in (("A", architecture_a), ("B", architecture_b)):
        report = validate_architecture(architecture, scenario.injections)
        if not report.valid:
            messages = "; ".join(issue.message for issue in report.errors)
            raise ValueError(f"Architecture {label} is invalid: {messages}")

    # Both runs receive the same seed, load profile, and injection list.
    result_a = run_simulation(architecture_a, scenario)
    result_b = run_simulation(architecture_b, scenario)
    sa, sb = result_a.summary, result_b.summary

    deltas = {
        "success_rate_pp": _delta(sa.success_rate, sb.success_rate),
        "success_rate_pp_display": round(
            (sb.success_rate - sa.success_rate) * 100, 2
        ),
        "availability_pp": round((sb.availability - sa.availability) * 100, 2),
        "p50_latency_ms": _delta(sa.latency_p50_ms, sb.latency_p50_ms),
        "p95_latency_ms": _delta(sa.latency_p95_ms, sb.latency_p95_ms),
        "p99_latency_ms": _delta(sa.latency_p99_ms, sb.latency_p99_ms),
        "recovery_time_ms": _delta(sa.recovery_time_ms, sb.recovery_time_ms),
        "cost_per_request": _delta(sa.cost_per_request, sb.cost_per_request),
        "fallback_activations": sb.fallback_activations - sa.fallback_activations,
        "circuit_opens": sb.circuit_opens - sa.circuit_opens,
        "throughput_rps": _delta(sa.throughput_rps, sb.throughput_rps),
        "resilience_score": _delta(sa.resilience_score, sb.resilience_score),
        "theoretical_availability_pp": round(
            (
                result_b.theoretical.get("reliability", 0.0)
                - result_a.theoretical.get("reliability", 0.0)
            )
            * 100,
            4,
        ),
    }

    if abs(sb.success_rate - sa.success_rate) > 0.005:
        winner = "b" if sb.success_rate > sa.success_rate else "a"
        margin = abs(sb.success_rate - sa.success_rate) * 100
        verdict = (
            f"{'B' if winner == 'b' else 'A'} wins on measured success rate by "
            f"{margin:.2f} percentage points under the same seed and injections."
        )
    elif abs(sb.latency_p95_ms - sa.latency_p95_ms) > 25:
        winner = "b" if sb.latency_p95_ms < sa.latency_p95_ms else "a"
        verdict = (
            f"Success rates are within 0.5 pp; "
            f"{'B' if winner == 'b' else 'A'} wins on p95 latency "
            f"({min(sa.latency_p95_ms, sb.latency_p95_ms):.0f} ms vs "
            f"{max(sa.latency_p95_ms, sb.latency_p95_ms):.0f} ms)."
        )
    elif abs(sb.cost_per_request - sa.cost_per_request) > 0.0001:
        winner = "b" if sb.cost_per_request < sa.cost_per_request else "a"
        verdict = (
            f"Outcomes are close; {'B' if winner == 'b' else 'A'} is cheaper per "
            f"request in this scenario."
        )
    else:
        winner = "tie"
        verdict = "No meaningful measured difference under this scenario."

    notes = [
        "Both architectures were simulated with the same seed, arrival process, "
        "request count, and injection list.",
        "Measured outcomes come from the discrete-event engine. The theoretical "
        "availability is an independence estimate and is not a measurement.",
        f"Injections target component ids: "
        f"{', '.join(sorted({i.target for i in scenario.injections})) or 'none'}.",
    ]
    for label, architecture, report in (
        ("A", architecture_a, validate_architecture(architecture_a, scenario.injections)),
        ("B", architecture_b, validate_architecture(architecture_b, scenario.injections)),
    ):
        for warning in report.warnings:
            if warning.code in (
                "injection_target_missing",
                "injection_chain_missing",
                "injection_domain_missing",
            ):
                notes.append(f"Architecture {label}: {warning.message}")

    return ComparisonResult(
        id=f"cmp_{uuid.uuid4().hex[:12]}",
        name=name or f"{architecture_a.name} vs {architecture_b.name}",
        scenario=scenario,
        architecture_a=architecture_a,
        architecture_b=architecture_b,
        a=_trim(result_a),
        b=_trim(result_b),
        deltas=deltas,
        winner=winner,
        verdict=verdict,
        notes=notes,
        created_at=utcnow(),
    )
