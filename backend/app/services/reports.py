"""Report generation from completed simulation results."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any

import networkx as nx


def _architecture_flow(architecture: dict[str, Any]) -> tuple[str, list[dict[str, str]]]:
    nodes = {n["id"]: n for n in architecture.get("nodes", [])}
    graph = nx.DiGraph()
    graph.add_nodes_from(nodes)
    for edge in architecture.get("edges", []):
        graph.add_edge(edge["source"], edge["target"])
    path: list[str] = []
    if graph.number_of_nodes() and nx.is_directed_acyclic_graph(graph):
        path = nx.dag_longest_path(graph)
    flow = " → ".join(nodes[nid]["label"] for nid in path) if path else "n/a"
    fallbacks = [
        {"from": nodes[n["id"]]["label"], "to": nodes[n["fallback_id"]]["label"]}
        for n in architecture.get("nodes", [])
        if n.get("fallback_id") in nodes
    ]
    return flow, fallbacks


def config_hash(result: dict[str, Any]) -> str:
    architecture = result.get("architecture", {})
    scenario = result.get("scenario", {})
    payload = json.dumps(
        {
            "nodes": architecture.get("nodes"),
            "edges": architecture.get("edges"),
            "scenario": scenario,
        },
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def build_report(result: dict[str, Any]) -> dict[str, Any]:
    architecture = result.get("architecture", {})
    scenario = result.get("scenario", {})
    flow, fallbacks = _architecture_flow(architecture)
    return {
        "report_version": "1.0",
        "data_source": "simulation",
        "simulated": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "simulation_id": result.get("simulation_id"),
        "experiment": {
            "name": scenario.get("name"),
            "description": scenario.get("description"),
            "seed": scenario.get("seed"),
            "requests": scenario.get("requests"),
            "arrival_rate_rps": scenario.get("arrival_rate_rps"),
            "duration_s": scenario.get("duration_s"),
            "request_timeout_ms": scenario.get("request_timeout_ms"),
            "warmup_requests": scenario.get("warmup_requests"),
            "query_working_set": scenario.get("query_working_set"),
        },
        "architecture": {
            **architecture,
            "critical_flow": flow,
            "fallback_routes": fallbacks,
        },
        "injections": scenario.get("injections", []),
        "summary": result.get("summary"),
        "components": result.get("nodes"),
        "propagation": result.get("propagation"),
        "root_causes": result.get("root_causes"),
        "recovery_events": result.get("recovery_events"),
        "recommendations": result.get("recommendations"),
        "bottlenecks": result.get("bottlenecks"),
        "theoretical": result.get("theoretical"),
        "limitations": result.get("limitations"),
        "wall_time_ms": result.get("wall_time_ms"),
        "reproducibility": {
            "seed": scenario.get("seed"),
            "config_sha256": config_hash(result),
            "engine": "faultline deterministic discrete-event engine v0.1.0",
            "command": (
                f"curl -X POST http://localhost:8000/api/simulations "
                f"-H 'Content-Type: application/json' "
                f"-d '{{\"architecture_id\": \"{architecture.get('id')}\", "
                f"\"scenario\": {json.dumps(scenario, separators=(',', ':'))}}}'"
            ),
        },
        "requests": result.get("requests", []),
        "timeline": result.get("timeline", []),
    }


def _fmt(value: Any, suffix: str = "", digits: int = 1) -> str:
    if value is None:
        return "—"
    if isinstance(value, float):
        return f"{value:,.{digits}f}{suffix}"
    if isinstance(value, int):
        return f"{value:,}{suffix}"
    return f"{value}{suffix}"


def report_markdown(result: dict[str, Any]) -> str:
    report = build_report(result)
    summary = report["summary"] or {}
    components = report["components"] or {}
    scenario = report["experiment"]
    architecture = report["architecture"]
    lines: list[str] = []

    lines += [
        "# FAULTLINE — Experiment Report",
        "",
        "> **Simulated data.** Every number below was produced by the deterministic",
        "> discrete-event engine. It is not production telemetry.",
        "",
        f"**Experiment:** {report['experiment'].get('name') or 'Untitled'}  ",
        f"**Simulation:** `{report['simulation_id']}`  ",
        f"**Seed:** `{scenario.get('seed')}`  ",
        f"**Generated:** {report['generated_at']}",
        "",
        "## 1. Experiment configuration",
        "",
        "| Parameter | Value |",
        "| --- | --- |",
        f"| Requests | {_fmt(scenario.get('requests'))} |",
        f"| Arrival rate | {_fmt(scenario.get('arrival_rate_rps'))} req/s |",
        f"| Duration | {_fmt(scenario.get('duration_s'))} s |",
        f"| Request timeout | {_fmt(scenario.get('request_timeout_ms'))} ms |",
        f"| Warmup requests | {_fmt(scenario.get('warmup_requests'))} |",
        f"| Query working set | {_fmt(scenario.get('query_working_set'))} |",
        "",
        "## 2. Architecture",
        "",
        f"**{architecture.get('name')}**",
        "",
        f"`{architecture.get('critical_flow')}`",
        "",
    ]
    if architecture.get("fallback_routes"):
        lines.append("Fallback routes:")
        for route in architecture["fallback_routes"]:
            lines.append(f"- {route['from']} → {route['to']}")
        lines.append("")

    lines += [
        "| Component | Type | Availability | Median latency | Timeout | Breaker | Fallback |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for node in architecture.get("nodes", []):
        breaker = "on" if node.get("circuit_breaker", {}).get("enabled") else "off"
        lines.append(
            f"| {node.get('label')} | {node.get('type')} | "
            f"{node.get('availability'):.4f} | {node.get('latency_ms'):.0f} ms | "
            f"{node.get('timeout_ms'):.0f} ms | {breaker} | "
            f"{node.get('fallback_id') or '—'} |"
        )
    lines.append("")

    lines += [
        "## 3. Injected failures",
        "",
    ]
    if report["injections"]:
        lines += [
            "| Injection | Kind | Target | Severity | Start | Duration | Recovery |",
            "| --- | --- | --- | --- | --- | --- | --- |",
        ]
        for inj in report["injections"]:
            lines.append(
                f"| {inj.get('label') or inj.get('kind')} | {inj.get('kind')} | "
                f"{inj.get('target')} | {inj.get('severity')} | "
                f"{inj.get('start_s')} s | {inj.get('duration_s')} s | "
                f"{inj.get('recovery')} {inj.get('recovery_s')} s |"
            )
    else:
        lines.append("No failures injected (baseline run).")
    lines.append("")

    lines += [
        "## 4. Measured outcome",
        "",
        "| Metric | Measured value |",
        "| --- | --- |",
        f"| Successful requests | {_fmt(summary.get('succeeded'))} / {_fmt(summary.get('requests_measured'))} |",
        f"| Success rate | {_fmt((summary.get('success_rate') or 0) * 100, '%', 2)} |",
        f"| Failure rate | {_fmt((summary.get('failure_rate') or 0) * 100, '%', 2)} |",
        f"| Availability (measured) | {_fmt((summary.get('availability') or 0) * 100, '%', 2)} |",
        f"| P50 latency | {_fmt(summary.get('latency_p50_ms'), ' ms')} |",
        f"| P95 latency | {_fmt(summary.get('latency_p95_ms'), ' ms')} |",
        f"| P99 latency | {_fmt(summary.get('latency_p99_ms'), ' ms')} |",
        f"| Throughput | {_fmt(summary.get('throughput_rps'), ' req/s')} |",
        f"| Recovery time | {_fmt(summary.get('recovery_time_ms'), ' ms')} |",
        f"| Retries | {_fmt(summary.get('retries'))} |",
        f"| Fallback activations | {_fmt(summary.get('fallback_activations'))} |",
        f"| Circuit opens | {_fmt(summary.get('circuit_opens'))} |",
        f"| Estimated cost / request | ${_fmt(summary.get('cost_per_request'), '', 6)} |",
        f"| Resilience score | {_fmt(summary.get('resilience_score'), ' / 100')} |",
        "",
    ]

    lines += [
        "## 5. Component behaviour",
        "",
        "| Component | Status | Calls | Failures | Failure rate | P95 | Breaker | Originated | Impacted |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for node_id, comp in components.items():
        lines.append(
            f"| {comp.get('label')} | {comp.get('status')} | {comp.get('calls')} | "
            f"{comp.get('failures')} | {_fmt((comp.get('failure_rate') or 0) * 100, '%', 1)} | "
            f"{_fmt(comp.get('p95_latency_ms'), ' ms')} | {comp.get('breaker_state')} | "
            f"{comp.get('originated_failures')} | {comp.get('impacted_failures')} |"
        )
    lines.append("")

    lines += ["## 6. Failure propagation", ""]
    if report["propagation"]:
        lines += ["| From | To | Failed requests | Reasons |", "| --- | --- | --- | --- |"]
        for edge in report["propagation"]:
            reasons = ", ".join(f"{k} ({v})" for k, v in (edge.get("reasons") or {}).items())
            lines.append(
                f"| {edge.get('source')} | {edge.get('target')} | "
                f"{edge.get('count')} | {reasons} |"
            )
    else:
        lines.append("No dependency-driven propagation was observed.")
    lines.append("")

    lines += ["## 7. Root-cause analysis", ""]
    for index, cause in enumerate(report["root_causes"] or [], start=1):
        lines.append(
            f"{index}. **{cause.get('label')}** — score {cause.get('score')}. "
            f"{cause.get('explanation')}"
        )
    if not report["root_causes"]:
        lines.append("No failures to attribute.")
    lines.append("")

    lines += ["## 8. Recovery behaviour", ""]
    if report["recovery_events"]:
        for event in report["recovery_events"][:30]:
            lines.append(
                f"- `{event.get('t')}s` **{event.get('kind')}** — {event.get('message')}"
            )
    else:
        lines.append("No recovery events were recorded.")
    lines.append("")

    lines += ["## 9. Recommendations", ""]
    for rec in report["recommendations"] or []:
        lines.append(
            f"- **[{rec.get('priority').upper()}] {rec.get('title')}**  \n"
            f"  Evidence: {rec.get('evidence')}  \n"
            f"  Action: {rec.get('action')}"
        )
    lines.append("")

    theoretical = report["theoretical"] or {}
    lines += [
        "## 10. Measured vs theoretical",
        "",
        f"- Measured success rate: **{_fmt((summary.get('success_rate') or 0) * 100, '%', 2)}**",
        f"- Theoretical availability (independence estimate): "
        f"**{_fmt(theoretical.get('availability_percent'), '%', 4)}**",
        "",
        "The theoretical figure assumes independent failures and ignores timeouts, "
        "queueing, retries, breakers, and correlated outages. It is not a "
        "measurement and should not be presented as one.",
        "",
        "## 11. Reproducibility",
        "",
        f"- Seed: `{report['reproducibility'].get('seed')}`",
        f"- Config SHA-256: `{report['reproducibility'].get('config_sha256')}`",
        f"- Engine: {report['reproducibility'].get('engine')}",
        "",
        "## 12. Limitations",
        "",
    ]
    for limitation in report["limitations"] or []:
        lines.append(f"- {limitation}")
    lines.append("")
    lines.append("---")
    lines.append(
        "FAULTLINE · Break your AI system before production does. "
        "All data in this report is simulated."
    )
    return "\n".join(lines)
