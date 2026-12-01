"""Apply the FAULTLINE remediation to an exported architecture.

The Architecture Studio exports a full architecture object. This script turns
the original into the remediated design by node type (so it works even if your
node ids differ from the shipped examples), then validates the result.

Usage:
    python ops/apply_remediation.py original.json -o ops/architecture-b.json
    python ops/apply_remediation.py original.json --rps 20 --fallback-p95-ms 1500
    python ops/apply_remediation.py original.json --validate ops/scenario-seed42.json

Changes:
  * primary vector DB: timeout 2000 ms, own failure domain
  * new vector DB replica in a different failure domain
  * new read-through cache (300000 ms TTL) in front of the primary
  * retriever: dependency_mode "any" over [cache, replica]
  * primary LLM: timeout 3000 ms, 2 attempts, 200 ms backoff, 0.5 budget,
    breaker enabled (threshold 4, cooldown 8000 ms), own failure domain
  * fallback LLM: timeout 3000 ms, concurrency sized for failover peak,
    separate failure domain, lower retry budget

request_timeout_ms is NOT an architecture field in FAULTLINE. It belongs to the
scenario; set it to 12000 there (see ops/scenario-seed42.json).
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.engine.models import (  # noqa: E402
    ArchitectureSpec,
    CircuitBreakerConfig,
    ComponentType,
    EdgeSpec,
    NodeSpec,
    RetryPolicy,
    ScenarioSpec,
)
from app.engine.validation import validate_architecture  # noqa: E402

FALLBACK_CONCURRENCY_HEADROOM = 2.0


def load(path: Path) -> ArchitectureSpec:
    raw = json.loads(path.read_text(encoding="utf-8"))
    # Accept a Studio export (full spec) or an API ArchitecturePayload.
    return ArchitectureSpec.model_validate(raw)


def by_type(nodes: list[NodeSpec], kind: ComponentType) -> list[NodeSpec]:
    return [node for node in nodes if node.type is kind]


def pick_primary_vdb(nodes: list[NodeSpec]) -> NodeSpec:
    candidates = by_type(nodes, ComponentType.VECTOR_DB)
    if not candidates:
        raise SystemExit("no vector_db node found; add one before applying the patch")
    for node in candidates:
        if "replica" not in node.id.lower() and "replica" not in node.label.lower():
            return node
    return candidates[0]


def pick_fallback(nodes: list[NodeSpec], llm: NodeSpec) -> NodeSpec | None:
    if llm.fallback_id:
        for node in nodes:
            if node.id == llm.fallback_id:
                return node
    candidates = by_type(nodes, ComponentType.FALLBACK)
    return candidates[0] if candidates else None


def ensure_edge(edges: list[EdgeSpec], source: str, target: str) -> None:
    if any(edge.source == source and edge.target == target for edge in edges):
        return
    edges.append(EdgeSpec(id=f"e-{source}-{target}", source=source, target=target))


def remove_edge(edges: list[EdgeSpec], source: str, target: str) -> None:
    edges[:] = [
        edge for edge in edges if not (edge.source == source and edge.target == target)
    ]


def failover_concurrency(rps: float, fallback_p95_ms: float, headroom: float) -> int:
    # Little's law: concurrent calls = arrival rate x time in system.
    return max(8, math.ceil(rps * (fallback_p95_ms / 1000.0) * headroom))


def apply(
    spec: ArchitectureSpec,
    *,
    rps: float,
    fallback_p95_ms: float,
    cache_ttl_ms: float,
) -> ArchitectureSpec:
    nodes = list(spec.nodes)
    edges = list(spec.edges)
    node_by_id = {node.id: node for node in nodes}

    llms = by_type(nodes, ComponentType.LLM)
    if not llms:
        raise SystemExit("no llm node found; this patch expects an LLM in the graph")
    llm = llms[0]

    fallback = pick_fallback(nodes, llm)
    if fallback is None:
        fallback = NodeSpec(
            id="llm_backup",
            label="LLM Fallback Provider",
            type=ComponentType.FALLBACK,
            x=llm.x,
            y=llm.y + 320,
            latency_ms=840,
            latency_sigma=0.4,
            availability=0.999,
            timeout_ms=3_000,
            concurrency=failover_concurrency(rps, fallback_p95_ms, FALLBACK_CONCURRENCY_HEADROOM),
            queue_limit=256,
            queue_timeout_ms=2_000,
            cost_per_call=0.0032,
            tokens_per_call=1_400,
            token_limit=8_000,
        )
        nodes.append(fallback)
        node_by_id[fallback.id] = fallback

    primary_vdb = pick_primary_vdb(nodes)

    retriever = by_type(nodes, ComponentType.RETRIEVER)
    if not retriever:
        raise SystemExit("no retriever node found; this patch expects a retriever")
    retriever_node = retriever[0]

    embedding = by_type(nodes, ComponentType.EMBEDDING)
    if not embedding:
        raise SystemExit("no embedding node found; cannot wire replica/cache")
    embedding_node = embedding[0]

    cache = by_type(nodes, ComponentType.CACHE)
    cache_node = cache[0] if cache else None
    if cache_node is None:
        cache_node = NodeSpec(
            id="cache",
            label="Retrieval Cache",
            type=ComponentType.CACHE,
            x=(primary_vdb.x + retriever_node.x) / 2,
            y=(primary_vdb.y + retriever_node.y) / 2 + 40,
            latency_ms=8,
            latency_sigma=0.2,
            availability=0.9995,
            timeout_ms=500,
            concurrency=256,
            queue_limit=1_024,
            queue_timeout_ms=200,
            cache_ttl_ms=cache_ttl_ms,
            cache_capacity=4_096,
            failure_domain="cache",
        )
        nodes.append(cache_node)

    replica = None
    for node in by_type(nodes, ComponentType.VECTOR_DB):
        if node.id != primary_vdb.id and (
            "replica" in node.id.lower() or "replica" in node.label.lower()
        ):
            replica = node
            break
    if replica is None:
        # A fallback-typed replica is also acceptable; otherwise create one.
        fallbacks = [
            node
            for node in by_type(nodes, ComponentType.FALLBACK)
            if "vector" in node.label.lower() or "vdb" in node.id.lower()
        ]
        replica = fallbacks[0] if fallbacks else NodeSpec(
            id="vdb_replica",
            label="Vector DB Replica",
            type=ComponentType.VECTOR_DB,
            x=primary_vdb.x,
            y=primary_vdb.y + 320,
            latency_ms=24,
            latency_sigma=0.5,
            availability=0.9995,
            timeout_ms=2_000,
            concurrency=96,
            queue_limit=256,
            queue_timeout_ms=1_200,
            cost_per_call=0.000005,
            failure_domain="vdb-replica",
        )
        if replica.id not in node_by_id:
            nodes.append(replica)

    # --- primary vector DB ------------------------------------------------
    primary_vdb.timeout_ms = 2_000
    primary_vdb.failure_domain = primary_vdb.failure_domain or "vdb-primary"

    # --- read-through cache + any-mode failover ---------------------------
    cache_node.cache_ttl_ms = cache_ttl_ms
    cache_node.failure_domain = cache_node.failure_domain or "cache"
    retriever_node.dependency_mode = "any"
    retriever_node.failure_domain = retriever_node.failure_domain or "retrieval"

    remove_edge(edges, primary_vdb.id, retriever_node.id)
    ensure_edge(edges, embedding_node.id, primary_vdb.id)
    ensure_edge(edges, embedding_node.id, replica.id)
    ensure_edge(edges, primary_vdb.id, cache_node.id)
    ensure_edge(edges, cache_node.id, retriever_node.id)
    ensure_edge(edges, replica.id, retriever_node.id)

    # --- primary LLM ------------------------------------------------------
    llm.timeout_ms = 3_000
    llm.retry = RetryPolicy(max_attempts=2, backoff_ms=200, budget_ratio=0.5)
    llm.circuit_breaker = CircuitBreakerConfig(
        enabled=True, failure_threshold=4, cooldown_ms=8_000
    )
    llm.fallback_id = fallback.id
    llm.failure_domain = "llm-primary"

    # --- fallback LLM -----------------------------------------------------
    fallback.timeout_ms = 3_000
    fallback.concurrency = failover_concurrency(
        rps, fallback_p95_ms, FALLBACK_CONCURRENCY_HEADROOM
    )
    fallback.queue_limit = max(fallback.queue_limit, 256)
    fallback.queue_timeout_ms = min(fallback.queue_timeout_ms, 2_000)
    fallback.availability = max(fallback.availability, 0.999)
    fallback.failure_domain = "llm-fallback"
    fallback.retry = RetryPolicy(max_attempts=2, backoff_ms=300, budget_ratio=0.4)
    if fallback.circuit_breaker is None:
        fallback.circuit_breaker = CircuitBreakerConfig(
            enabled=True, failure_threshold=5, cooldown_ms=5_000
        )

    return spec.model_copy(
        update={
            "name": f"{spec.name} · remediated",
            "description": (
                "Primary VDB isolated behind a read-through cache with an "
                "any-mode replica; LLM fallback sized for failover peak and "
                "reachable inside a 12 s request deadline."
            ),
            "nodes": nodes,
            "edges": edges,
        }
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="exported architecture JSON")
    parser.add_argument("-o", "--output", type=Path, default=ROOT / "ops" / "architecture-b.json")
    parser.add_argument("--rps", type=float, default=20.0, help="peak request rate for sizing")
    parser.add_argument(
        "--fallback-p95-ms",
        type=float,
        default=1_500.0,
        help="measured p95 of the fallback provider",
    )
    parser.add_argument(
        "--cache-ttl-ms", type=float, default=300_000.0, help="cache TTL in ms"
    )
    parser.add_argument(
        "--validate",
        type=Path,
        help="optional scenario JSON; validates the patched graph against its injections",
    )
    args = parser.parse_args()

    spec = load(args.input)
    patched = apply(
        spec,
        rps=args.rps,
        fallback_p95_ms=args.fallback_p95_ms,
        cache_ttl_ms=args.cache_ttl_ms,
    )

    injections = []
    if args.validate:
        scenario = ScenarioSpec.model_validate(
            json.loads(args.validate.read_text(encoding="utf-8"))
        )
        injections = scenario.injections
    report = validate_architecture(patched, injections)
    print(f"valid={report.valid}")
    for issue in report.errors:
        print(f"  ERROR   {issue.code}: {issue.message}")
    for issue in report.warnings:
        print(f"  warning {issue.code}: {issue.message}")
    if not report.valid:
        raise SystemExit("patched architecture is invalid; nothing written")

    payload = {
        "name": patched.name,
        "description": patched.description,
        "nodes": [node.model_dump(mode="json") for node in patched.nodes],
        "edges": [edge.model_dump(mode="json") for edge in patched.edges],
    }
    args.output.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"wrote {args.output}")


if __name__ == "__main__":
    main()
