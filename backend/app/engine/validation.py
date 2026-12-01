"""Static validation for architecture graphs and scenarios.

The editor can save a work in progress, but a simulation must be runnable.
Validation therefore reports hard errors separately from engineering warnings
(no breaker, no validator, timeout shorter than median latency, ...).
"""

from __future__ import annotations

from collections import Counter

import networkx as nx
from pydantic import BaseModel, Field

from .models import ArchitectureSpec, InjectionSpec, InjectionKind


class ValidationIssue(BaseModel):
    code: str
    message: str
    node_id: str | None = None
    edge_id: str | None = None


class ValidationReport(BaseModel):
    valid: bool
    errors: list[ValidationIssue] = Field(default_factory=list)
    warnings: list[ValidationIssue] = Field(default_factory=list)
    stats: dict = Field(default_factory=dict)


def _graph(architecture: ArchitectureSpec) -> nx.DiGraph:
    graph = nx.DiGraph()
    graph.add_nodes_from(node.id for node in architecture.nodes)
    for edge in architecture.edges:
        graph.add_edge(edge.source, edge.target)
    return graph


def validate_architecture(
    architecture: ArchitectureSpec,
    injections: list[InjectionSpec] | None = None,
) -> ValidationReport:
    errors: list[ValidationIssue] = []
    warnings: list[ValidationIssue] = []
    nodes = {node.id: node for node in architecture.nodes}

    if not architecture.nodes:
        errors.append(
            ValidationIssue(code="empty_graph", message="Architecture has no components.")
        )
        return ValidationReport(valid=False, errors=errors)

    # Duplicate / dangling edges.
    seen_pairs: set[tuple[str, str]] = set()
    for edge in architecture.edges:
        if edge.source not in nodes:
            errors.append(
                ValidationIssue(
                    code="dangling_edge",
                    message=f"Edge {edge.id} references unknown source '{edge.source}'.",
                    edge_id=edge.id,
                )
            )
        if edge.target not in nodes:
            errors.append(
                ValidationIssue(
                    code="dangling_edge",
                    message=f"Edge {edge.id} references unknown target '{edge.target}'.",
                    edge_id=edge.id,
                )
            )
        if edge.source == edge.target:
            errors.append(
                ValidationIssue(
                    code="self_loop",
                    message=f"'{edge.source}' cannot depend on itself.",
                    node_id=edge.source,
                )
            )
        pair = (edge.source, edge.target)
        if pair in seen_pairs:
            warnings.append(
                ValidationIssue(
                    code="duplicate_edge",
                    message=f"Duplicate connection {edge.source} → {edge.target}.",
                    edge_id=edge.id,
                )
            )
        seen_pairs.add(pair)

    graph = _graph(architecture)
    if not nx.is_directed_acyclic_graph(graph):
        try:
            cycle = nx.find_cycle(graph)
            path = " → ".join([edge[0] for edge in cycle] + [cycle[0][0]])
        except nx.NetworkXNoCycle:  # pragma: no cover - defensive
            path = "unknown cycle"
        errors.append(
            ValidationIssue(
                code="cycle",
                message=f"Execution graph contains a cycle: {path}.",
            )
        )

    # Fallback edges form an additional control-flow graph.
    fallback_graph = nx.DiGraph()
    fallback_graph.add_nodes_from(nodes)
    for node in architecture.nodes:
        if node.fallback_id:
            if node.fallback_id not in nodes:
                errors.append(
                    ValidationIssue(
                        code="missing_fallback",
                        message=(
                            f"'{node.label}' falls back to unknown component "
                            f"'{node.fallback_id}'."
                        ),
                        node_id=node.id,
                    )
                )
            else:
                fallback_graph.add_edge(node.id, node.fallback_id)
    if not nx.is_directed_acyclic_graph(fallback_graph):
        try:
            cycle = nx.find_cycle(fallback_graph)
            path = " → ".join([edge[0] for edge in cycle] + [cycle[0][0]])
        except nx.NetworkXNoCycle:  # pragma: no cover - defensive
            path = "unknown cycle"
        errors.append(
            ValidationIssue(
                code="fallback_cycle",
                message=f"Fallback chain loops: {path}.",
            )
        )

    in_degree = Counter()
    out_degree = Counter()
    for edge in architecture.edges:
        if edge.source in nodes and edge.target in nodes:
            out_degree[edge.source] += 1
            in_degree[edge.target] += 1

    entries = [nid for nid in nodes if in_degree[nid] == 0]
    fallback_targets = {
        node.fallback_id for node in architecture.nodes if node.fallback_id in nodes
    }
    terminals = [
        nid for nid in nodes if out_degree[nid] == 0 and nid not in fallback_targets
    ]

    if not entries:
        errors.append(
            ValidationIssue(
                code="no_entry",
                message="Every component has a dependency; there is no entry point.",
            )
        )
    if not terminals:
        errors.append(
            ValidationIssue(
                code="no_terminal",
                message=(
                    "No terminal component. A fallback-only component cannot be the "
                    "end of the request path."
                ),
            )
        )

    if entries and nx.is_directed_acyclic_graph(graph):
        reachable: set[str] = set()
        for entry in entries:
            reachable.add(entry)
            reachable.update(nx.descendants(graph, entry))
        for node_id in nodes:
            if node_id not in reachable:
                errors.append(
                    ValidationIssue(
                        code="unreachable",
                        message=(
                            f"'{nodes[node_id].label}' is unreachable from any entry "
                            "point and would never execute."
                        ),
                        node_id=node_id,
                    )
                )
        if terminals:
            reverse = graph.reverse(copy=True)
            can_finish: set[str] = set()
            for terminal in terminals:
                can_finish.add(terminal)
                can_finish.update(nx.descendants(reverse, terminal))
            for node_id in nodes:
                if node_id in fallback_targets:
                    continue
                if node_id not in can_finish:
                    errors.append(
                        ValidationIssue(
                            code="dead_end",
                            message=(
                                f"'{nodes[node_id].label}' cannot reach a terminal "
                                "component; its work would be discarded."
                            ),
                            node_id=node_id,
                        )
                    )

    # Component-level engineering checks.
    for node in architecture.nodes:
        if node.timeout_ms < node.latency_ms:
            errors.append(
                ValidationIssue(
                    code="timeout_below_latency",
                    message=(
                        f"'{node.label}' timeout ({node.timeout_ms:.0f} ms) is below "
                        f"its median latency ({node.latency_ms:.0f} ms); every call "
                        "would time out."
                    ),
                    node_id=node.id,
                )
            )
        if node.availability < 0.9:
            warnings.append(
                ValidationIssue(
                    code="low_availability",
                    message=(
                        f"'{node.label}' has {node.availability:.1%} availability, "
                        "which will dominate the failure budget."
                    ),
                    node_id=node.id,
                )
            )
        if node.dependency_mode == "any" and len(
            [e for e in architecture.edges if e.target == node.id]
        ) < 2:
            warnings.append(
                ValidationIssue(
                    code="any_without_alternatives",
                    message=(
                        f"'{node.label}' uses failover dependencies but has fewer "
                        "than two upstream components."
                    ),
                    node_id=node.id,
                )
            )
        if node.type.value == "validator" and node.min_quality <= 0:
            warnings.append(
                ValidationIssue(
                    code="validator_without_threshold",
                    message=(
                        f"'{node.label}' has a 0.0 quality threshold, so it will "
                        "never reject degraded retrieval."
                    ),
                    node_id=node.id,
                )
            )
        if node.fallback_id and node.fallback_id in nodes:
            fallback = nodes[node.fallback_id]
            if fallback.failure_domain and fallback.failure_domain == node.failure_domain:
                warnings.append(
                    ValidationIssue(
                        code="fallback_same_domain",
                        message=(
                            f"'{node.label}' falls back to '{fallback.label}' in the "
                            f"same failure domain '{node.failure_domain}'. Correlated "
                            "outages will defeat the fallback."
                        ),
                        node_id=node.id,
                    )
                )

    if not any(n.type.value == "validator" for n in architecture.nodes):
        warnings.append(
            ValidationIssue(
                code="no_validator",
                message=(
                    "No response validator: degraded retrieval quality cannot fail "
                    "a request."
                ),
            )
        )
    if any(n.type.value == "llm" for n in architecture.nodes) and not any(
        n.fallback_id for n in architecture.nodes if n.type.value == "llm"
    ):
        warnings.append(
            ValidationIssue(
                code="llm_without_fallback",
                message="LLM component has no fallback provider configured.",
            )
        )
    if any(n.type.value == "cache" and n.cache_ttl_ms == 0 for n in architecture.nodes):
        warnings.append(
            ValidationIssue(
                code="cache_disabled",
                message="A cache component has a 0 ms TTL and will never hit.",
            )
        )

    if injections:
        domains = {n.failure_domain for n in architecture.nodes if n.failure_domain}
        for inj in injections:
            if inj.target == "*":
                continue
            if inj.kind is InjectionKind.CASCADING:
                for node_id in inj.chain:
                    if node_id not in nodes:
                        warnings.append(
                            ValidationIssue(
                                code="injection_chain_missing",
                                message=(
                                    f"Cascading chain references unknown component "
                                    f"'{node_id}'."
                                ),
                            )
                        )
                continue
            if inj.target.startswith("domain:"):
                if inj.target.removeprefix("domain:") not in domains:
                    warnings.append(
                        ValidationIssue(
                            code="injection_domain_missing",
                            message=(
                                f"Injection '{inj.label or inj.kind.value}' targets "
                                f"domain '{inj.target}' but no component declares it."
                            ),
                        )
                    )
                continue
            if inj.target not in nodes:
                warnings.append(
                    ValidationIssue(
                        code="injection_target_missing",
                        message=(
                            f"Injection '{inj.label or inj.kind.value}' targets "
                            f"unknown component '{inj.target}' and will have no effect."
                        ),
                    )
                )
            if inj.kind is InjectionKind.CASCADING:
                for node_id in inj.chain:
                    if node_id not in nodes:
                        warnings.append(
                            ValidationIssue(
                                code="injection_chain_missing",
                                message=(
                                    f"Cascading chain references unknown component "
                                    f"'{node_id}'."
                                ),
                            )
                        )

    # Stats for the UI.
    longest_path: list[str] = []
    if nx.is_directed_acyclic_graph(graph):
        longest_path = nx.dag_longest_path(graph)
    critical_ms = sum(nodes[nid].latency_ms for nid in longest_path)
    stats = {
        "components": len(nodes),
        "connections": len(architecture.edges),
        "entry_points": entries,
        "terminals": terminals,
        "max_depth": max(len(longest_path) - 1, 0),
        "critical_path": longest_path,
        "critical_path_ms": round(critical_ms, 1),
        "components_with_breaker": sum(
            1 for n in architecture.nodes if n.circuit_breaker.enabled
        ),
        "components_with_fallback": sum(
            1 for n in architecture.nodes if n.fallback_id
        ),
        "components_with_retry": sum(
            1 for n in architecture.nodes if n.retry.max_attempts > 1
        ),
        "failure_domains": sorted({n.failure_domain for n in architecture.nodes if n.failure_domain}),
    }

    return ValidationReport(
        valid=not errors,
        errors=errors,
        warnings=warnings,
        stats=stats,
    )
