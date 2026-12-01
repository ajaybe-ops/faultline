import { describe, expect, it } from "vitest";

import {
  COMPONENT_META,
  COMPONENT_TYPES,
  autoLayout,
  bucketEvents,
  bucketRequests,
  clientValidate,
  componentMeta,
  emptyArchitecture,
  fallbackTargetIds,
  findCycle,
  graphStats,
  latencyHistogram,
  makeEdge,
  makeInjection,
  makeNode,
  terminalIds,
  topoOrder,
} from "./graph";
import type { Architecture, RequestRecord, TimelineEvent } from "./types";

function chainArchitecture(): Architecture {
  const gateway = makeNode("api_gateway", { x: 0, y: 0 }, []);
  const retriever = makeNode("retriever", { x: 240, y: 0 }, [gateway.id]);
  const llm = makeNode("llm", { x: 480, y: 0 }, [gateway.id, retriever.id]);
  return {
    id: "arch-test",
    name: "Test chain",
    description: "gateway -> retriever -> llm",
    version: 1,
    nodes: [gateway, retriever, llm],
    edges: [makeEdge(gateway.id, retriever.id), makeEdge(retriever.id, llm.id)],
  };
}

function request(id: number, completedAt: number, success: boolean, latency = 100): RequestRecord {
  return {
    id,
    started_at: completedAt - latency / 1000,
    completed_at: completedAt,
    success,
    latency_ms: latency,
    quality: success ? 1 : 0,
    failed_node: success ? null : "llm",
    failure_reason: success ? null : "unavailable",
    failure_chain: [],
    retries: 0,
    fallback_used: false,
    cache_hits: 0,
    cost: 0.0001,
    warmup: false,
  };
}

function event(seq: number, t: number, severity: TimelineEvent["severity"]): TimelineEvent {
  return {
    seq,
    t,
    type: severity === "error" ? "request_failed" : "request_succeeded",
    node_id: null,
    request_id: seq,
    severity,
    message: "test",
    data: {},
  };
}

describe("component metadata", () => {
  it("defines metadata and defaults for every component type", () => {
    expect(COMPONENT_TYPES).toHaveLength(11);
    for (const type of COMPONENT_TYPES) {
      const meta = componentMeta(type);
      expect(meta.type).toBe(type);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.defaults.latency_ms).toBeGreaterThanOrEqual(0);
      expect(COMPONENT_META[type]).toBe(meta);
    }
  });

  it("creates nodes with stable defaults and unique ids", () => {
    const first = makeNode("llm", { x: 10, y: 20 }, []);
    const second = makeNode("llm", { x: 10, y: 30 }, [first.id]);
    expect(first.id).not.toBe(second.id);
    expect(first.x).toBe(10);
    expect(first.retry.max_attempts).toBeGreaterThanOrEqual(1);
    expect(typeof first.circuit_breaker.enabled).toBe("boolean");
    expect(first.token_limit).toBeGreaterThan(0);
  });
});

describe("graph analysis", () => {
  it("finds terminal and fallback-target nodes", () => {
    const architecture = chainArchitecture();
    expect(terminalIds(architecture)).toEqual(["llm"]);
    expect(fallbackTargetIds(architecture).size).toBe(0);
    expect(graphStats(architecture).maxDepth).toBe(2);
    expect(graphStats(architecture).entryPoints).toEqual(["api-gateway"]);
  });

  it("produces a topological order and detects cycles", () => {
    const architecture = chainArchitecture();
    expect(topoOrder(architecture)).toEqual(["api-gateway", "retriever", "llm"]);
    expect(findCycle(architecture)).toBeNull();

    const cyclic: Architecture = {
      ...architecture,
      edges: [...architecture.edges, makeEdge("llm", "api-gateway")],
    };
    expect(findCycle(cyclic)).not.toBeNull();
    expect(clientValidate(cyclic).valid).toBe(false);
    expect(clientValidate(cyclic).errors.some((issue) => issue.code === "cycle")).toBe(true);
  });

  it("auto-layout assigns finite non-overlapping coordinates", () => {
    const architecture = autoLayout(chainArchitecture());
    const positions = architecture.nodes.map((node) => `${node.x},${node.y}`);
    expect(new Set(positions).size).toBe(positions.length);
    expect(architecture.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);
  });

  it("accepts a valid chain and rejects dangling edges", () => {
    expect(clientValidate(chainArchitecture()).valid).toBe(true);
    const dangling = {
      ...chainArchitecture(),
      edges: [makeEdge("api-gateway", "missing")],
    };
    const report = clientValidate(dangling);
    expect(report.valid).toBe(false);
    expect(report.errors.some((issue) => issue.code === "dangling_edge")).toBe(true);
  });

  it("creates injection specs with bounded defaults", () => {
    const injection = makeInjection("latency", "llm", 0);
    expect(injection.kind).toBe("latency");
    expect(injection.target).toBe("llm");
    expect(injection.severity).toBeGreaterThan(0);
    expect(injection.duration_s).toBeGreaterThan(0);
    expect(injection.recovery).toBe("step");
  });
});

describe("chart bucketing", () => {
  it("buckets requests by simulated second", () => {
    const buckets = bucketRequests([request(1, 0.2, true), request(2, 0.8, false), request(3, 2.1, true)], 1);
    expect(buckets).toHaveLength(2);
    expect(buckets[0].success).toBe(1);
    expect(buckets[0].failure).toBe(1);
    expect(buckets[1].success).toBe(1);
  });

  it("builds a latency histogram with cumulative bins", () => {
    const bins = latencyHistogram([request(1, 1, true, 10), request(2, 2, true, 50), request(3, 3, true, 200)], 4);
    expect(bins.length).toBeGreaterThan(0);
    expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(3);
  });

  it("buckets events by severity", () => {
    const buckets = bucketEvents([event(1, 0.1, "error"), event(2, 0.4, "info"), event(3, 1.2, "success")], 1);
    expect(buckets).toHaveLength(2);
    expect(buckets[0].error).toBe(1);
    expect(buckets[0].info).toBe(1);
    expect(buckets[1].success).toBe(1);
  });
});

describe("empty architecture", () => {
  it("starts empty and reports that it is not simulatable", () => {
    const architecture = emptyArchitecture("Test");
    expect(architecture.name).toBe("Test");
    expect(architecture.nodes).toHaveLength(0);
    expect(architecture.edges).toHaveLength(0);
    expect(clientValidate(architecture).valid).toBe(false);
  });
});
