import type { CSSProperties } from "react";

import type {
  Architecture,
  ComponentType,
  EdgeSpec,
  Injection,
  NodeSpec,
  NodeSummary,
  RequestRecord,
  TimelineEvent,
  ValidationIssue,
  ValidationReport,
} from "./types";

export interface ComponentMeta {
  type: ComponentType;
  label: string;
  short: string;
  description: string;
  color: string;
  icon: string;
  category: "edge" | "retrieval" | "model" | "runtime" | "safety";
  defaults: Partial<NodeSpec>;
}

const baseRetry = {
  max_attempts: 1,
  backoff_ms: 200,
  backoff_multiplier: 2,
  jitter: 0.2,
  budget_ratio: 1,
  retry_on: [
    "unavailable",
    "timeout",
    "rate_limited",
    "overloaded",
    "queue_timeout",
    "internal_error",
    "malformed_response",
  ] as NodeSpec["retry"]["retry_on"],
};

const closedBreaker = {
  enabled: false,
  failure_threshold: 5,
  cooldown_ms: 10_000,
  half_open_max_calls: 2,
  success_threshold: 2,
};

export const COMPONENT_META: Record<ComponentType, ComponentMeta> = {
  api_gateway: {
    type: "api_gateway",
    label: "API Gateway",
    short: "Gateway",
    description: "Admission control, request deadlines, and the public entry point.",
    color: "#8E96A6",
    icon: "Network",
    category: "edge",
    defaults: {
      latency_ms: 6,
      latency_sigma: 0.25,
      timeout_ms: 1_000,
      availability: 0.9995,
      concurrency: 256,
      queue_limit: 512,
      queue_timeout_ms: 800,
    },
  },
  llm: {
    type: "llm",
    label: "LLM Provider",
    short: "LLM",
    description: "Token-metered generation with latency spread and provider limits.",
    color: "#FF6A2B",
    icon: "Sparkles",
    category: "model",
    defaults: {
      latency_ms: 620,
      latency_sigma: 0.45,
      timeout_ms: 4_000,
      availability: 0.997,
      concurrency: 16,
      queue_limit: 64,
      queue_timeout_ms: 2_500,
      cost_per_call: 0.0021,
      tokens_per_call: 1_400,
      token_limit: 8_000,
      retry: { ...baseRetry, max_attempts: 2, backoff_ms: 300, budget_ratio: 0.9 },
      circuit_breaker: { ...closedBreaker, enabled: true, failure_threshold: 6, cooldown_ms: 6_000 },
    },
  },
  embedding: {
    type: "embedding",
    label: "Embedding Service",
    short: "Embed",
    description: "Turns queries into vectors before retrieval.",
    color: "#3AD4E8",
    icon: "Binary",
    category: "retrieval",
    defaults: {
      latency_ms: 40,
      latency_sigma: 0.3,
      timeout_ms: 2_000,
      availability: 0.999,
      concurrency: 32,
      queue_limit: 128,
      queue_timeout_ms: 1_000,
      cost_per_call: 0.00002,
      retry: { ...baseRetry, max_attempts: 2, backoff_ms: 120, budget_ratio: 0.8 },
    },
  },
  vector_db: {
    type: "vector_db",
    label: "Vector Database",
    short: "Vector DB",
    description: "Approximate nearest-neighbour index with strict timeouts.",
    color: "#3EE6A0",
    icon: "Database",
    category: "retrieval",
    defaults: {
      latency_ms: 24,
      latency_sigma: 0.5,
      timeout_ms: 150,
      availability: 0.9995,
      concurrency: 64,
      queue_limit: 256,
      queue_timeout_ms: 1_200,
      cost_per_call: 0.000005,
    },
  },
  retriever: {
    type: "retriever",
    label: "Retriever",
    short: "Retriever",
    description: "Fans out to the index and assembles candidate context.",
    color: "#7AA2FF",
    icon: "Search",
    category: "retrieval",
    defaults: {
      latency_ms: 14,
      latency_sigma: 0.3,
      timeout_ms: 1_500,
      availability: 0.999,
      concurrency: 64,
      cost_per_call: 0.00001,
    },
  },
  reranker: {
    type: "reranker",
    label: "Reranker",
    short: "Rerank",
    description: "Cross-encoder reordering; quality-sensitive and compute-heavy.",
    color: "#B98CFF",
    icon: "ListFilter",
    category: "retrieval",
    defaults: {
      latency_ms: 38,
      latency_sigma: 0.35,
      timeout_ms: 1_500,
      availability: 0.998,
      concurrency: 32,
      cost_per_call: 0.00002,
    },
  },
  cache: {
    type: "cache",
    label: "Response Cache",
    short: "Cache",
    description: "Short-circuits upstream work on a warm key.",
    color: "#FFB547",
    icon: "Zap",
    category: "runtime",
    defaults: {
      latency_ms: 2,
      latency_sigma: 0.2,
      timeout_ms: 100,
      availability: 0.9999,
      concurrency: 128,
      cache_ttl_ms: 8_000,
      cache_capacity: 256,
    },
  },
  queue: {
    type: "queue",
    label: "Task Queue",
    short: "Queue",
    description: "Bounded buffer that turns overload into queue timeouts.",
    color: "#FF9A6B",
    icon: "Layers",
    category: "runtime",
    defaults: {
      latency_ms: 3,
      latency_sigma: 0.2,
      timeout_ms: 500,
      availability: 0.9999,
      concurrency: 64,
      queue_limit: 512,
    },
  },
  tool_executor: {
    type: "tool_executor",
    label: "Tool Executor",
    short: "Tools",
    description: "Calls external APIs with rate limits and bounded retries.",
    color: "#FF8791",
    icon: "Wrench",
    category: "runtime",
    defaults: {
      latency_ms: 110,
      latency_sigma: 0.6,
      timeout_ms: 1_200,
      availability: 0.995,
      concurrency: 8,
      queue_limit: 16,
      queue_timeout_ms: 500,
      cost_per_call: 0.0005,
      retry: {
        ...baseRetry,
        max_attempts: 4,
        backoff_ms: 180,
        jitter: 0.35,
        budget_ratio: 0.5,
      },
      circuit_breaker: { ...closedBreaker, enabled: true, failure_threshold: 6, cooldown_ms: 3_000 },
    },
  },
  validator: {
    type: "validator",
    label: "Response Validator",
    short: "Validate",
    description: "Quality gate: rejects responses below the minimum score.",
    color: "#5EE0C0",
    icon: "ShieldCheck",
    category: "safety",
    defaults: {
      latency_ms: 8,
      latency_sigma: 0.2,
      timeout_ms: 800,
      availability: 0.9995,
      concurrency: 64,
      min_quality: 0.62,
      cost_per_call: 0.000002,
    },
  },
  fallback: {
    type: "fallback",
    label: "Fallback Provider",
    short: "Fallback",
    description: "Secondary path that absorbs traffic when the primary fails.",
    color: "#FFD166",
    icon: "LifeBuoy",
    category: "model",
    defaults: {
      latency_ms: 840,
      latency_sigma: 0.4,
      timeout_ms: 4_500,
      availability: 0.995,
      concurrency: 24,
      queue_limit: 64,
      queue_timeout_ms: 2_500,
      cost_per_call: 0.0032,
      tokens_per_call: 1_400,
      token_limit: 8_000,
      retry: { ...baseRetry, max_attempts: 2, backoff_ms: 400, budget_ratio: 0.7 },
      circuit_breaker: { ...closedBreaker, enabled: true, failure_threshold: 5, cooldown_ms: 5_000 },
    },
  },
};

export const COMPONENT_TYPES = Object.keys(COMPONENT_META) as ComponentType[];

export function componentMeta(type: ComponentType): ComponentMeta {
  return COMPONENT_META[type] ?? COMPONENT_META.api_gateway;
}

export function makeNode(
  type: ComponentType,
  position: { x: number; y: number },
  existingIds: string[],
): NodeSpec {
  const meta = componentMeta(type);
  const base = type.replace(/_/g, "-");
  let id = base;
  let suffix = 2;
  while (existingIds.includes(id)) {
    id = `${base}-${suffix}`;
    suffix += 1;
  }
  return {
    id,
    label: meta.label,
    type,
    description: meta.description,
    x: Math.round(position.x),
    y: Math.round(position.y),
    latency_ms: 50,
    latency_sigma: 0.35,
    timeout_ms: 5_000,
    availability: 0.999,
    failure_probability: 0,
    concurrency: 32,
    queue_limit: 256,
    queue_timeout_ms: 1_500,
    fallback_id: null,
    dependency_mode: "all",
    failure_domain: "",
    quality: 1,
    min_quality: 0,
    cache_ttl_ms: 0,
    cache_capacity: 1_000,
    cost_per_call: 0,
    tokens_per_call: 0,
    token_limit: 0,
    ...meta.defaults,
    retry: {
      ...baseRetry,
      ...(meta.defaults.retry ?? {}),
      retry_on: [...(meta.defaults.retry?.retry_on ?? baseRetry.retry_on)],
    },
    circuit_breaker: {
      ...closedBreaker,
      ...(meta.defaults.circuit_breaker ?? {}),
    },
  };
}

export function makeEdge(source: string, target: string): EdgeSpec {
  return {
    id: `e-${source}-${target}-${Math.random().toString(36).slice(2, 7)}`,
    source,
    target,
  };
}

export function cloneArchitecture(architecture: Architecture): Architecture {
  return JSON.parse(JSON.stringify(architecture)) as Architecture;
}

export function emptyArchitecture(name = "Untitled architecture"): Architecture {
  return {
    id: "",
    name,
    description: "",
    nodes: [],
    edges: [],
    version: 1,
  };
}

export function nodeMap(architecture: Architecture): Map<string, NodeSpec> {
  return new Map(architecture.nodes.map((node) => [node.id, node]));
}

export function entryPointIds(architecture: Architecture): string[] {
  const incoming = new Set(architecture.edges.map((edge) => edge.target));
  return architecture.nodes.filter((node) => !incoming.has(node.id)).map((node) => node.id);
}

export function fallbackTargetIds(architecture: Architecture): Set<string> {
  const ids = new Set(architecture.nodes.map((node) => node.id));
  return new Set(
    architecture.nodes
      .map((node) => node.fallback_id)
      .filter((id): id is string => Boolean(id) && ids.has(id as string)),
  );
}

export function terminalIds(architecture: Architecture): string[] {
  const outgoing = new Set(architecture.edges.map((edge) => edge.source));
  const fallbacks = fallbackTargetIds(architecture);
  return architecture.nodes
    .filter((node) => !outgoing.has(node.id) && !fallbacks.has(node.id))
    .map((node) => node.id);
}

export interface GraphStats {
  entryPoints: string[];
  terminals: string[];
  maxDepth: number;
  criticalPath: string[];
  criticalPathMs: number;
  failureDomains: string[];
}

export function graphStats(architecture: Architecture): GraphStats {
  const nodes = nodeMap(architecture);
  const incoming = new Map<string, string[]>();
  for (const node of architecture.nodes) incoming.set(node.id, []);
  for (const edge of architecture.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    incoming.get(edge.target)?.push(edge.source);
  }
  const depth = new Map<string, number>();
  const order = topoOrder(architecture);
  for (const id of order) {
    const parents = incoming.get(id) ?? [];
    depth.set(id, parents.length ? Math.max(...parents.map((p) => depth.get(p) ?? 0)) + 1 : 0);
  }
  const maxDepth = depth.size ? Math.max(...depth.values()) : 0;

  const best = new Map<string, { score: number; path: string[] }>();
  for (const id of order) {
    const parents = incoming.get(id) ?? [];
    const node = nodes.get(id);
    if (!node) continue;
    if (!parents.length) {
      best.set(id, { score: node.latency_ms, path: [id] });
      continue;
    }
    let pick: { score: number; path: string[] } | null = null;
    for (const parent of parents) {
      const candidate = best.get(parent);
      if (!candidate) continue;
      if (!pick || candidate.score > pick.score) pick = candidate;
    }
    best.set(id, {
      score: (pick?.score ?? 0) + node.latency_ms,
      path: [...(pick?.path ?? []), id],
    });
  }
  const terminals = terminalIds(architecture);
  let critical = { score: 0, path: [] as string[] };
  for (const terminal of terminals) {
    const candidate = best.get(terminal);
    if (candidate && candidate.score > critical.score) critical = candidate;
  }
  const failureDomains = Array.from(
    new Set(architecture.nodes.map((n) => n.failure_domain).filter(Boolean)),
  ).sort();

  return {
    entryPoints: entryPointIds(architecture),
    terminals,
    maxDepth,
    criticalPath: critical.path,
    criticalPathMs: Math.round(critical.score * 10) / 10,
    failureDomains,
  };
}

export function topoOrder(architecture: Architecture): string[] {
  const nodes = nodeMap(architecture);
  const indegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const node of architecture.nodes) {
    indegree.set(node.id, 0);
    children.set(node.id, []);
  }
  for (const edge of architecture.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    children.get(edge.source)?.push(edge.target);
  }
  const queue = architecture.nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift() as string;
    order.push(id);
    for (const child of children.get(id) ?? []) {
      const next = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  return order;
}

export function findCycle(architecture: Architecture): string[] | null {
  const nodes = nodeMap(architecture);
  const children = new Map<string, string[]>();
  for (const node of architecture.nodes) children.set(node.id, []);
  for (const edge of architecture.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    children.get(edge.source)?.push(edge.target);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  function visit(id: string): string[] | null {
    if (visiting.has(id)) {
      const start = stack.indexOf(id);
      return [...stack.slice(start), id];
    }
    if (visited.has(id)) return null;
    visiting.add(id);
    stack.push(id);
    for (const child of children.get(id) ?? []) {
      const cycle = visit(child);
      if (cycle) return cycle;
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
    return null;
  }

  for (const node of architecture.nodes) {
    const cycle = visit(node.id);
    if (cycle) return cycle;
  }
  return null;
}

export function autoLayout(architecture: Architecture): Architecture {
  const order = topoOrder(architecture);
  const nodes = nodeMap(architecture);
  const incoming = new Map<string, string[]>();
  for (const node of architecture.nodes) incoming.set(node.id, []);
  for (const edge of architecture.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    incoming.get(edge.target)?.push(edge.source);
  }
  const depth = new Map<string, number>();
  for (const id of order) {
    const parents = incoming.get(id) ?? [];
    depth.set(id, parents.length ? Math.max(...parents.map((p) => depth.get(p) ?? 0)) + 1 : 0);
  }
  const columns = new Map<number, string[]>();
  for (const node of architecture.nodes) {
    const d = depth.get(node.id) ?? 0;
    if (!columns.has(d)) columns.set(d, []);
    columns.get(d)?.push(node.id);
  }
  const nextNodes = architecture.nodes.map((node) => {
    const column = depth.get(node.id) ?? 0;
    const peers = columns.get(column) ?? [node.id];
    const index = peers.indexOf(node.id);
    return {
      ...node,
      x: 60 + column * 230,
      y: 80 + index * 128 + (column % 2 === 0 ? 0 : 20),
    };
  });
  return { ...architecture, nodes: nextNodes };
}

export function clientValidate(architecture: Architecture): ValidationReport {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const ids = new Set<string>();
  if (!architecture.name.trim()) {
    errors.push({ code: "missing_name", message: "Architecture needs a name." });
  }
  if (!architecture.nodes.length) {
    errors.push({ code: "no_components", message: "Add at least one component." });
  }
  for (const node of architecture.nodes) {
    if (ids.has(node.id)) {
      errors.push({
        code: "duplicate_component",
        message: `Duplicate component id '${node.id}'.`,
        node_id: node.id,
      });
    }
    ids.add(node.id);
    if (!node.label.trim()) {
      errors.push({
        code: "missing_label",
        message: `Component '${node.id}' needs a label.`,
        node_id: node.id,
      });
    }
    if (node.fallback_id && !architecture.nodes.some((n) => n.id === node.fallback_id)) {
      errors.push({
        code: "missing_fallback",
        message: `Fallback target '${node.fallback_id}' does not exist.`,
        node_id: node.id,
      });
    }
    if (node.fallback_id === node.id) {
      errors.push({
        code: "self_fallback",
        message: `Component '${node.id}' cannot fall back to itself.`,
        node_id: node.id,
      });
    }
  }
  const seenEdges = new Set<string>();
  for (const edge of architecture.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) {
      errors.push({
        code: "dangling_edge",
        message: `Connection '${edge.source} → ${edge.target}' references a missing component.`,
        edge_id: edge.id,
      });
    }
    if (edge.source === edge.target) {
      errors.push({
        code: "self_loop",
        message: `Component '${edge.source}' cannot depend on itself.`,
        edge_id: edge.id,
      });
    }
    const key = `${edge.source}->${edge.target}`;
    if (seenEdges.has(key)) {
      warnings.push({
        code: "duplicate_edge",
        message: `Duplicate connection '${edge.source} → ${edge.target}'.`,
        edge_id: edge.id,
      });
    }
    seenEdges.add(key);
  }
  const cycle = findCycle(architecture);
  if (cycle) {
    errors.push({
      code: "cycle",
      message: `Dependency cycle: ${cycle.join(" → ")}.`,
    });
  }
  const stats = graphStats(architecture);
  if (architecture.nodes.length && !stats.terminals.length) {
    errors.push({
      code: "no_terminal",
      message: "No terminal component to execute. Add a leaf component.",
    });
  }
  if (stats.entryPoints.length > 1) {
    warnings.push({
      code: "multiple_entry_points",
      message: `${stats.entryPoints.length} entry points; each is driven independently.`,
    });
  }
  const isolated = architecture.nodes.filter(
    (node) =>
      !architecture.edges.some((e) => e.source === node.id || e.target === node.id) &&
      !fallbackTargetIds(architecture).has(node.id),
  );
  for (const node of isolated) {
    if (architecture.nodes.length > 1) {
      warnings.push({
        code: "isolated_component",
        message: `'${node.label}' is not connected to the graph.`,
        node_id: node.id,
      });
    }
  }
  if (architecture.nodes.length >= 3) {
    if (!architecture.nodes.some((n) => n.fallback_id)) {
      warnings.push({
        code: "no_fallback",
        message: "No fallback routes configured; any terminal failure fails the request.",
      });
    }
    if (!architecture.nodes.some((n) => n.circuit_breaker.enabled)) {
      warnings.push({
        code: "no_breaker",
        message: "No circuit breakers enabled; failures will hammer degraded dependencies.",
      });
    }
    if (!architecture.nodes.some((n) => n.retry.max_attempts > 1)) {
      warnings.push({
        code: "no_retry",
        message: "No retries configured; transient failures become request failures.",
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      components: architecture.nodes.length,
      connections: architecture.edges.length,
      entry_points: stats.entryPoints,
      terminals: stats.terminals,
      max_depth: stats.maxDepth,
      critical_path: stats.criticalPath,
      critical_path_ms: stats.criticalPathMs,
      components_with_breaker: architecture.nodes.filter((n) => n.circuit_breaker.enabled)
        .length,
      components_with_fallback: architecture.nodes.filter((n) => n.fallback_id).length,
      components_with_retry: architecture.nodes.filter((n) => n.retry.max_attempts > 1).length,
      failure_domains: stats.failureDomains,
    },
  };
}

export function injectionTargets(architecture: Architecture): Array<{ value: string; label: string }> {
  const targets: Array<{ value: string; label: string }> = [
    { value: "*", label: "All components (*)" },
  ];
  const domains = graphStats(architecture).failureDomains;
  for (const domain of domains) {
    targets.push({ value: `domain:${domain}`, label: `Domain · ${domain}` });
  }
  for (const node of architecture.nodes) {
    targets.push({ value: node.id, label: `${node.label} · ${node.id}` });
  }
  return targets;
}

export interface FlowNodeData extends Record<string, unknown> {
  spec: NodeSpec;
  summary?: NodeSummary;
  terminal: boolean;
  fallbackTarget: boolean;
  critical: boolean;
}

export type FaultNode = {
  id: string;
  type: "faultline";
  position: { x: number; y: number };
  data: FlowNodeData;
  selected?: boolean;
};

export interface FlowEdgeData extends Record<string, unknown> {
  fallback: boolean;
  count?: number;
}

export type FaultEdge = {
  id: string;
  source: string;
  target: string;
  type: "smoothstep";
  data: FlowEdgeData;
  animated?: boolean;
  style?: CSSProperties;
  markerEnd?: string;
};

export function toFlowNodes(
  architecture: Architecture,
  summary?: Record<string, NodeSummary>,
  criticalPath: string[] = [],
): FaultNode[] {
  const terminals = new Set(terminalIds(architecture));
  const fallbacks = fallbackTargetIds(architecture);
  const critical = new Set(criticalPath);
  return architecture.nodes.map((node) => ({
    id: node.id,
    type: "faultline",
    position: { x: node.x, y: node.y },
    data: {
      spec: node,
      summary: summary?.[node.id],
      terminal: terminals.has(node.id),
      fallbackTarget: fallbacks.has(node.id),
      critical: critical.has(node.id),
    },
  }));
}

export function toFlowEdges(architecture: Architecture, propagation?: { source: string; target: string; count: number }[]): FaultEdge[] {
  const edges: FaultEdge[] = architecture.edges.map((edge) => {
    const source = architecture.nodes.find((n) => n.id === edge.source);
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: "smoothstep",
      data: { fallback: Boolean(source?.fallback_id === edge.target) },
      markerEnd: "url(#faultline-arrow)",
      style: { stroke: source?.fallback_id === edge.target ? "#FFD166" : "#3A4350" },
    };
  });
  const present = new Set(architecture.edges.map((e) => `${e.source}->${e.target}`));
  for (const node of architecture.nodes) {
    if (!node.fallback_id) continue;
    if (!architecture.nodes.some((n) => n.id === node.fallback_id)) continue;
    if (present.has(`${node.id}->${node.fallback_id}`)) continue;
    edges.push({
      id: `fallback-${node.id}-${node.fallback_id}`,
      source: node.id,
      target: node.fallback_id,
      type: "smoothstep",
      data: { fallback: true },
      markerEnd: "url(#faultline-arrow)",
      style: { stroke: "#FFD166", strokeDasharray: "5 4" },
    });
  }
  if (propagation?.length) {
    const counts = new Map(propagation.map((p) => [`${p.source}->${p.target}`, p.count]));
    for (const edge of edges) {
      const count = counts.get(`${edge.source}->${edge.target}`);
      if (count) {
        edge.data = { ...(edge.data ?? { fallback: false }), count };
        edge.animated = true;
        edge.style = {
          ...(edge.style ?? {}),
          stroke: "#FF4D5E",
          strokeWidth: 1.75,
        };
      }
    }
  }
  return edges;
}

export interface RequestBucket {
  t: number;
  success: number;
  failure: number;
  total: number;
  p95: number;
}

export function bucketRequests(requests: RequestRecord[], bucketSeconds = 1): RequestBucket[] {
  if (!requests.length) return [];
  const buckets = new Map<number, { success: number; failure: number; latencies: number[] }>();
  for (const request of requests) {
    const key = Math.floor(request.started_at / bucketSeconds) * bucketSeconds;
    if (!buckets.has(key)) buckets.set(key, { success: 0, failure: 0, latencies: [] });
    const bucket = buckets.get(key) as { success: number; failure: number; latencies: number[] };
    if (request.success) bucket.success += 1;
    else bucket.failure += 1;
    bucket.latencies.push(request.latency_ms);
  }
  return Array.from(buckets.entries())
    .sort(([a], [b]) => a - b)
    .map(([t, bucket]) => {
      const sorted = [...bucket.latencies].sort((a, b) => a - b);
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
      return {
        t,
        success: bucket.success,
        failure: bucket.failure,
        total: bucket.success + bucket.failure,
        p95: Math.round(p95),
      };
    });
}

export interface HistogramBin {
  label: string;
  start: number;
  end: number;
  count: number;
}

export function latencyHistogram(requests: RequestRecord[], bins = 16): HistogramBin[] {
  if (!requests.length) return [];
  const values = requests.map((r) => r.latency_ms).filter((v) => Number.isFinite(v));
  if (!values.length) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const width = span / bins;
  const result: HistogramBin[] = Array.from({ length: bins }, (_, index) => ({
    label: `${Math.round(min + index * width)}`,
    start: min + index * width,
    end: min + (index + 1) * width,
    count: 0,
  }));
  for (const value of values) {
    const index = Math.min(bins - 1, Math.floor((value - min) / width));
    result[index].count += 1;
  }
  return result;
}

export interface EventBucket {
  t: number;
  info: number;
  warning: number;
  error: number;
  success: number;
  total: number;
}

export function bucketEvents(events: TimelineEvent[], bucketSeconds = 1): EventBucket[] {
  if (!events.length) return [];
  const buckets = new Map<number, EventBucket>();
  for (const event of events) {
    const key = Math.floor(event.t / bucketSeconds) * bucketSeconds;
    if (!buckets.has(key)) {
      buckets.set(key, { t: key, info: 0, warning: 0, error: 0, success: 0, total: 0 });
    }
    const bucket = buckets.get(key) as EventBucket;
    bucket[event.severity] += 1;
    bucket.total += 1;
  }
  return Array.from(buckets.values()).sort((a, b) => a.t - b.t);
}

export const INJECTION_KINDS = [
  "outage",
  "latency",
  "timeout",
  "rate_limit",
  "db_unavailable",
  "malformed",
  "retrieval_degradation",
  "token_exhaustion",
  "dependency_failure",
  "cascading",
] as const;

export interface InjectionMeta {
  kind: Injection["kind"];
  label: string;
  description: string;
  defaultSeverity: number;
  accent: string;
}

export const INJECTION_META: Record<Injection["kind"], InjectionMeta> = {
  outage: {
    kind: "outage",
    label: "Outage",
    description: "Component is hard-down for the window.",
    defaultSeverity: 1,
    accent: "#FF4D5E",
  },
  latency: {
    kind: "latency",
    label: "Latency storm",
    description: "Inflates service time, exposing timeouts upstream.",
    defaultSeverity: 0.85,
    accent: "#FFB547",
  },
  timeout: {
    kind: "timeout",
    label: "Timeout",
    description: "Forces calls to exceed their deadline.",
    defaultSeverity: 0.9,
    accent: "#FF9A6B",
  },
  rate_limit: {
    kind: "rate_limit",
    label: "Rate limit",
    description: "Rejects a share of calls with rate-limit errors.",
    defaultSeverity: 0.65,
    accent: "#B98CFF",
  },
  db_unavailable: {
    kind: "db_unavailable",
    label: "Database unavailable",
    description: "Storage layer refuses connections.",
    defaultSeverity: 1,
    accent: "#FF4D5E",
  },
  malformed: {
    kind: "malformed",
    label: "Malformed output",
    description: "Returns invalid payloads that fail validation.",
    defaultSeverity: 0.7,
    accent: "#FF8791",
  },
  retrieval_degradation: {
    kind: "retrieval_degradation",
    label: "Retrieval degradation",
    description: "Lowers retrieval quality without failing the call.",
    defaultSeverity: 0.6,
    accent: "#7AA2FF",
  },
  token_exhaustion: {
    kind: "token_exhaustion",
    label: "Token exhaustion",
    description: "Burns the token budget, producing token failures.",
    defaultSeverity: 0.5,
    accent: "#FFD166",
  },
  dependency_failure: {
    kind: "dependency_failure",
    label: "Dependency failure",
    description: "Marks a dependency as failed without failing locally.",
    defaultSeverity: 0.9,
    accent: "#FF6A2B",
  },
  cascading: {
    kind: "cascading",
    label: "Cascading chain",
    description: "Fails a chain of components in sequence.",
    defaultSeverity: 0.95,
    accent: "#FF4D5E",
  },
};

export function makeInjection(
  kind: Injection["kind"],
  target: string,
  index: number,
  chain: string[] = [],
): Injection {
  const meta = INJECTION_META[kind];
  return {
    id: `inj-${kind}-${Date.now().toString(36)}-${index}`,
    kind,
    target,
    label: meta.label,
    severity: meta.defaultSeverity,
    probability: 1,
    start_s: 4,
    duration_s: 12,
    recovery: "step",
    recovery_s: 0,
    chain,
    stagger_s: 1,
  };
}

export function scenarioFromExample(example: {
  scenario: {
    name: string;
    description: string;
    seed: number;
    requests: number;
    arrival_rate_rps: number;
    duration_s: number;
    request_timeout_ms: number;
    warmup_requests: number;
    query_working_set: number;
    injections: Injection[];
  };
}): Injection[] {
  return example.scenario.injections.map((injection) => ({ ...injection }));
}
