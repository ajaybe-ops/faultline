"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import {
  CircleCheck,
  Download,
  FileText,
  FlaskConical,
  GitCompareArrows,
  RefreshCw,
  Search,
  ShieldAlert,
  Telescope,
  Workflow,
} from "lucide-react";

import { ArchitectureCanvas } from "@/components/architecture-canvas";
import { ComponentIcon } from "@/components/component-icon";
import {
  EventDensityChart,
  LatencyHistogramChart,
  RequestFlowChart,
} from "@/components/charts";
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  ErrorBlock,
  Input,
  KeyValue,
  LinkButton,
  Meter,
  PageHeader,
  Panel,
  ProgressBar,
  Select,
  SimulatedBadge,
  Stat,
  StatusBadge,
  Tabs,
} from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  bucketEvents,
  bucketRequests,
  graphStats,
  latencyHistogram,
} from "@/lib/graph";
import {
  dateTime,
  ms,
  num,
  pct,
  priorityTone,
  seconds,
  shortId,
  titleCase,
  usd,
} from "@/lib/format";
import { useSimulationPoll } from "@/lib/hooks";
import type { Recommendation, SimulationResult } from "@/lib/types";

type DetailTab =
  | "overview"
  | "components"
  | "timeline"
  | "causality"
  | "recovery"
  | "recommendations"
  | "data";

const TAB_ITEMS: Array<{ id: DetailTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "components", label: "Components" },
  { id: "timeline", label: "Event timeline" },
  { id: "causality", label: "Causal chains" },
  { id: "recovery", label: "Recovery" },
  { id: "recommendations", label: "Recommendations" },
  { id: "data", label: "Experiment data" },
];

function statusBadge(status: string) {
  return <StatusBadge status={status} />;
}

function MetricGrid({ result }: { result: SimulationResult }) {
  const summary = result.summary;
  const successTone =
    summary.success_rate >= 0.95 ? "green" : summary.success_rate >= 0.8 ? "amber" : "red";
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
      <Stat
        label="Success rate"
        value={pct(summary.success_rate, 2)}
        sub={`${num(summary.succeeded)} / ${num(summary.requests_measured)} measured`}
        tone={successTone}
      />
      <Stat
        label="Resilience score"
        value={summary.resilience_score.toFixed(1)}
        sub="0–100 measured"
        tone={summary.resilience_score >= 85 ? "green" : summary.resilience_score >= 60 ? "amber" : "red"}
      />
      <Stat label="p95 latency" value={ms(summary.latency_p95_ms)} sub={`p50 ${ms(summary.latency_p50_ms)}`} />
      <Stat
        label="Recovery time"
        value={ms(summary.recovery_time_ms)}
        sub={summary.recovery_time_ms === null ? "not observed" : "after final injection"}
        tone={summary.recovery_time_ms === null ? "red" : "cyan"}
      />
      <Stat
        label="Failures"
        value={num(summary.failed)}
        sub={`${num(summary.retries)} retries · ${num(summary.fallback_activations)} fallbacks`}
        tone={summary.failed > 0 ? "red" : "green"}
      />
      <Stat
        label="Cost / request"
        value={usd(summary.cost_per_request, 6)}
        sub={`${num(summary.circuit_opens)} breaker opens`}
        tone="violet"
      />
    </div>
  );
}

function OverviewTab({ result }: { result: SimulationResult }) {
  const requests = useMemo(() => result.requests ?? [], [result.requests]);
  const buckets = useMemo(() => bucketRequests(requests, 1), [requests]);
  const bins = useMemo(() => latencyHistogram(requests, 16), [requests]);
  const stats = useMemo(() => graphStats(result.architecture), [result.architecture]);
  const theoretical = result.theoretical;
  const maxCause = Math.max(...result.root_causes.map((cause) => cause.score), 1);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        <Panel
          title="Request flow"
          eyebrow="Measured requests, 1-second buckets"
          subtitle="Green is successful requests, red is failed requests. The dashed line is p95 latency in the same bucket."
          actions={<Badge tone="neutral">{num(requests.length)} requests</Badge>}
        >
          <RequestFlowChart buckets={buckets} />
          <div className="mt-2 flex flex-wrap items-center gap-4 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 bg-green" /> success
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 bg-red" /> failure
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-px w-4 border-t border-dashed border-amber" /> p95 latency
            </span>
          </div>
        </Panel>

        <Panel
          title="Propagation map"
          eyebrow="Architecture under load"
          subtitle="Red animated edges are dependency failures observed during the run. Node borders reflect measured status."
          actions={<Badge tone="neutral">{result.propagation.length} propagation edges</Badge>}
          flush
        >
          <div className="h-[360px]">
            <ArchitectureCanvas
              architecture={result.architecture}
              summary={result.nodes}
              propagation={result.propagation}
              criticalPath={stats.criticalPath}
              readOnly
              fitView
              className="h-full"
            />
          </div>
          <div className="flex flex-wrap items-center gap-4 border-t border-line px-4 py-2 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-green" /> healthy
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber" /> degraded
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-red" /> failed / isolated
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-cyan" /> recovering
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-px w-4 bg-[#ffd166]" /> fallback route
            </span>
          </div>
        </Panel>

        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Latency distribution" eyebrow="All measured requests">
            <LatencyHistogramChart bins={bins} />
          </Panel>
          <Panel title="Measured vs theoretical" eyebrow="Two different claims">
            <div className="space-y-4">
              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em]">
                  <span className="text-muted">Measured success rate</span>
                  <span className="text-ink">{pct(result.summary.success_rate, 2)}</span>
                </div>
                <Meter value={result.summary.success_rate} tone="green" height={6} />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em]">
                  <span className="text-muted">Theoretical availability</span>
                  <span className="text-ink">{pct(theoretical.reliability, 4)}</span>
                </div>
                <Meter value={theoretical.reliability} tone="amber" height={6} />
              </div>
              <p className="text-[10px] leading-4 text-faint">
                {theoretical.note} {theoretical.method}. The measured value includes timeouts,
                queueing, retries, breakers, and injected faults.
              </p>
              <div className="border-t border-line pt-2">
                <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">assumptions</div>
                <ul className="mt-1 space-y-0.5">
                  {theoretical.assumptions.map((assumption) => (
                    <li key={assumption} className="text-[10px] leading-4 text-muted">
                      · {assumption}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Panel>
        </div>
      </div>

      <div className="space-y-4">
        <Panel
          title="Root causes"
          eyebrow="Causal attribution"
          subtitle="Ranked by originated and impacted failures."
          flush
        >
          {result.root_causes.length ? (
            <div className="divide-y divide-line/70">
              {result.root_causes.map((cause, index) => (
                <div key={cause.node_id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[9px] text-faint">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="truncate text-xs text-ink">{cause.label}</span>
                      </div>
                      <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                        {cause.node_id}
                      </div>
                    </div>
                    <Badge tone="red">{cause.score.toFixed(2)}</Badge>
                  </div>
                  <div className="mt-2">
                    <Meter value={cause.score / maxCause} tone="red" height={3} />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[9px] text-faint">
                    <span>{num(cause.originated_failures)} originated</span>
                    <span>{num(cause.impacted_failures)} impacted</span>
                  </div>
                  <p className="mt-1 text-[10px] leading-4 text-muted">{cause.explanation}</p>
                  {cause.injections.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {cause.injections.map((injection) => (
                        <Badge key={injection} tone="amber">
                          {injection}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-8 text-center text-xs text-muted">No failures to attribute.</div>
          )}
        </Panel>

        <Panel title="Bottlenecks" eyebrow="Service time + failure impact" flush>
          {result.bottlenecks.length ? (
            <div className="divide-y divide-line/70">
              {result.bottlenecks.map((row) => (
                <div key={String(row.node_id)} className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-ink">{String(row.label ?? row.node_id)}</span>
                    <span className="mono text-[10px] text-accent">{Number(row.score ?? 0).toFixed(3)}</span>
                  </div>
                  <div className="mt-1.5">
                    <Meter value={Number(row.score ?? 0)} tone="accent" height={3} />
                  </div>
                  <div className="mt-1 flex justify-between font-mono text-[9px] text-faint">
                    <span>p95 {ms(Number(row.p95_latency_ms ?? 0))}</span>
                    <span>latency {pct(Number(row.latency_share ?? 0), 0)}</span>
                    <span>impact {pct(Number(row.failure_share ?? 0), 0)}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-8 text-center text-xs text-muted">No bottleneck data.</div>
          )}
        </Panel>

        <Panel title="Recovery summary" eyebrow="After the final injection">
          <KeyValue
            items={[
              { label: "First failure", value: summaryTime(result.summary.first_failure_at_s), mono: true },
              { label: "Last failure", value: summaryTime(result.summary.last_failure_at_s), mono: true },
              { label: "Recovery time", value: ms(result.summary.recovery_time_ms), mono: true },
              { label: "Degraded successes", value: num(result.summary.degraded_successes), mono: true },
              { label: "Failed components", value: num(result.summary.failed_components.length), mono: true },
            ]}
          />
          <div className="mt-3 flex flex-wrap gap-1">
            {result.summary.failed_components.map((component) => (
              <Badge key={component} tone="red">
                {result.nodes[component]?.label ?? component}
              </Badge>
            ))}
            {!result.summary.failed_components.length && <Badge tone="green">all components stable</Badge>}
          </div>
        </Panel>

        <Banner tone="neutral" title="Limitations">
          <ul className="space-y-1">
            {result.limitations.slice(0, 3).map((limitation) => (
              <li key={limitation}>· {limitation}</li>
            ))}
          </ul>
        </Banner>
      </div>
    </div>
  );
}

function summaryTime(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value.toFixed(2)} s`;
}

function ComponentsTab({ result }: { result: SimulationResult }) {
  const nodes = Object.values(result.nodes);
  const [selectedId, setSelectedId] = useState<string | null>(
    result.summary.failed_components[0] ?? nodes[0]?.id ?? null,
  );
  const [filter, setFilter] = useState<"all" | "failed" | "degraded">("all");
  const [query, setQuery] = useState("");

  const filtered = nodes.filter((node) => {
    if (filter === "failed" && !["failed", "isolated"].includes(node.status)) return false;
    if (filter === "degraded" && node.status !== "degraded") return false;
    if (query && !`${node.label} ${node.id}`.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });
  const selected = selectedId ? result.nodes[selectedId] : null;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Panel
        title="Component behaviour"
        eyebrow={`${nodes.length} components`}
        actions={
          <div className="flex items-center gap-2">
            <Tabs
              value={filter}
              onChange={setFilter}
              items={[
                { id: "all", label: "All", count: nodes.length },
                {
                  id: "failed",
                  label: "Failed",
                  count: nodes.filter((node) => ["failed", "isolated"].includes(node.status)).length,
                },
                {
                  id: "degraded",
                  label: "Degraded",
                  count: nodes.filter((node) => node.status === "degraded").length,
                },
              ]}
            />
          </div>
        }
        flush
      >
        <div className="border-b border-line p-2.5">
          <div className="relative">
            <Search size={12} className="pointer-events-none absolute left-2.5 top-2 text-faint" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter components…"
              className="pl-7"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Component</th>
                <th>Status</th>
                <th className="text-right">Calls</th>
                <th className="text-right">Failures</th>
                <th className="text-right">Failure rate</th>
                <th className="text-right">p95</th>
                <th className="text-right">Queue</th>
                <th className="text-right">Retries</th>
                <th>Breaker</th>
                <th className="text-right">Fallback</th>
                <th className="text-right">Cache</th>
                <th className="text-right">Origin</th>
                <th className="text-right">Impact</th>
                <th className="text-right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((node) => (
                <tr
                  key={node.id}
                  onClick={() => setSelectedId(node.id)}
                  className={cn("cursor-pointer", selectedId === node.id && "bg-white/[0.04]")}
                >
                  <td>
                    <div className="flex items-center gap-2">
                      <ComponentIcon type={node.type} size={12} />
                      <div className="min-w-0">
                        <div className="truncate text-xs text-ink">{node.label}</div>
                        <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                          {node.id}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>{statusBadge(node.status)}</td>
                  <td className="mono text-right text-[11px] text-muted">{num(node.calls)}</td>
                  <td className="mono text-right text-[11px] text-muted">{num(node.failures)}</td>
                  <td className={cn("mono text-right text-[11px]", node.failure_rate > 0 ? "text-red" : "text-green")}>
                    {pct(node.failure_rate, 1)}
                  </td>
                  <td className="mono text-right text-[11px] text-muted">{ms(node.p95_latency_ms)}</td>
                  <td className="mono text-right text-[11px] text-muted">{ms(node.avg_queue_ms)}</td>
                  <td className="mono text-right text-[11px] text-muted">{num(node.retries)}</td>
                  <td>
                    <Badge tone={node.breaker_state === "CLOSED" ? "green" : node.breaker_state === "OPEN" ? "red" : "amber"}>
                      {node.breaker_state}
                    </Badge>
                  </td>
                  <td className="mono text-right text-[11px] text-muted">{num(node.fallback_activations)}</td>
                  <td className="mono text-right text-[11px] text-muted">{num(node.cache_hits)}</td>
                  <td className="mono text-right text-[11px] text-red">{num(node.originated_failures)}</td>
                  <td className="mono text-right text-[11px] text-amber">{num(node.impacted_failures)}</td>
                  <td className="mono text-right text-[11px] text-muted">{usd(node.cost, 4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && (
            <div className="px-4 py-8 text-center text-xs text-muted">No components match the filter.</div>
          )}
        </div>
      </Panel>

      <div className="space-y-4">
        {selected ? (
          <Panel
            title={selected.label}
            eyebrow={`${selected.type} · ${selected.id}`}
            actions={statusBadge(selected.status)}
          >
            <div className="grid grid-cols-2 gap-2">
              {[
                ["Calls", num(selected.calls)],
                ["Successes", num(selected.successes)],
                ["Failures", num(selected.failures)],
                ["Failure rate", pct(selected.failure_rate, 2)],
                ["p50", ms(selected.p50_latency_ms)],
                ["p95", ms(selected.p95_latency_ms)],
                ["Max", ms(selected.max_latency_ms)],
                ["Avg queue", ms(selected.avg_queue_ms)],
                ["Utilization", pct(selected.utilization, 1)],
                ["Busy time", ms(selected.busy_ms)],
                ["Retries", num(selected.retries)],
                ["Breaker opens", num(selected.breaker_opens)],
                ["Fallbacks", num(selected.fallback_activations)],
                ["Cache hits", num(selected.cache_hits)],
                ["Originated", num(selected.originated_failures)],
                ["Impacted", num(selected.impacted_failures)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2">
                  <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">{label}</div>
                  <div className="mono mt-0.5 text-xs text-ink">{value}</div>
                </div>
              ))}
            </div>
            {selected.status_reason && (
              <p className="mt-3 rounded-[2px] border border-line bg-white/[0.02] p-2 text-[10px] leading-4 text-muted">
                {selected.status_reason}
              </p>
            )}
            {Object.keys(selected.failure_reasons).length > 0 && (
              <div className="mt-3">
                <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">Failure reasons</div>
                <div className="mt-1 space-y-1">
                  {Object.entries(selected.failure_reasons)
                    .sort(([, a], [, b]) => b - a)
                    .map(([reason, count]) => (
                      <div key={reason} className="flex items-center gap-2">
                        <span className="w-32 truncate font-mono text-[9px] text-muted">{reason}</span>
                        <Meter value={count / Math.max(1, selected.failures)} tone="red" height={3} className="flex-1" />
                        <span className="mono w-8 text-right text-[9px] text-faint">{count}</span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </Panel>
        ) : (
          <EmptyState icon={<Workflow size={18} />} title="Select a component" description="Click a row to inspect its measured behaviour." />
        )}
        <Panel title="Selected component spec" eyebrow="Configured envelope">
          {selected ? (
            <KeyValue
              items={[
                { label: "Latency", value: ms(selected.avg_latency_ms), mono: true },
                { label: "Configured availability", value: pct(result.architecture.nodes.find((n) => n.id === selected.id)?.availability ?? 0, 3), mono: true },
                { label: "Retries", value: num(selected.retries), mono: true },
                { label: "Cost", value: usd(selected.cost, 4), mono: true },
              ]}
            />
          ) : (
            <p className="text-xs text-muted">No component selected.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}

function TimelineTab({ result }: { result: SimulationResult }) {
  const events = useMemo(() => result.timeline ?? [], [result.timeline]);
  const [severity, setSeverity] = useState<"all" | "error" | "warning" | "info" | "success">("all");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const filterKey = `${severity}|${typeFilter}|${query}`;
  const [visibleState, setVisibleState] = useState({ key: filterKey, count: 150 });
  const visible = visibleState.key === filterKey ? visibleState.count : 150;

  const types = useMemo(() => Array.from(new Set(events.map((event) => event.type))).sort(), [events]);
  const counts = useMemo(() => {
    const base = { all: events.length, error: 0, warning: 0, info: 0, success: 0 };
    for (const event of events) base[event.severity] += 1;
    return base;
  }, [events]);
  const buckets = useMemo(() => bucketEvents(events, 1), [events]);
  const filtered = useMemo(
    () =>
      events.filter((event) => {
        if (severity !== "all" && event.severity !== severity) return false;
        if (typeFilter !== "all" && event.type !== typeFilter) return false;
        if (query) {
          const haystack = `${event.message} ${event.type} ${event.node_id ?? ""}`.toLowerCase();
          if (!haystack.includes(query.toLowerCase())) return false;
        }
        return true;
      }),
    [events, severity, typeFilter, query],
  );

  return (
    <div className="space-y-4">
      <Panel title="Event density" eyebrow="Events per simulated second" subtitle="Severity mix across the run. Error spikes usually align with injection windows.">
        <EventDensityChart buckets={buckets} />
      </Panel>

      <Panel
        title="Event stream"
        eyebrow={`${num(filtered.length)} matching events`}
        actions={
          <Badge tone="neutral">
            {num(result.event_count ?? events.length)} total
          </Badge>
        }
        flush
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-2.5">
          <Tabs
            value={severity}
            onChange={setSeverity}
            items={[
              { id: "all", label: "All", count: counts.all },
              { id: "error", label: "Errors", count: counts.error },
              { id: "warning", label: "Warnings", count: counts.warning },
              { id: "success", label: "Success", count: counts.success },
              { id: "info", label: "Info", count: counts.info },
            ]}
          />
          <div className="ml-auto flex items-center gap-2">
            <Select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="h-7 w-[150px] text-[11px]">
              <option value="all">All event types</option>
              {types.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
            <div className="relative">
              <Search size={12} className="pointer-events-none absolute left-2.5 top-2 text-faint" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search events…"
                className="h-7 w-[180px] pl-7 text-[11px]"
              />
            </div>
          </div>
        </div>
        <div className="max-h-[620px] overflow-y-auto">
          {filtered.slice(0, visible).map((event) => (
            <div
              key={event.seq}
              className="grid grid-cols-[54px_86px_minmax(0,1fr)] items-start gap-2 border-b border-line/50 px-3 py-1.5 font-mono text-[10px] leading-4 last:border-0 hover:bg-white/[0.02] sm:grid-cols-[64px_100px_120px_minmax(0,1fr)]"
            >
              <span className="text-faint">{event.t.toFixed(2)}s</span>
              <span
                className={cn(
                  "truncate uppercase",
                  event.severity === "error"
                    ? "text-red"
                    : event.severity === "warning"
                      ? "text-amber"
                      : event.severity === "success"
                        ? "text-green"
                        : "text-cyan",
                )}
              >
                {event.type}
              </span>
              <span className="hidden truncate text-muted sm:block">
                {event.node_id ? result.nodes[event.node_id]?.label ?? event.node_id : "—"}
              </span>
              <span className="text-muted">
                {event.request_id !== null && (
                  <span className="mr-2 text-faint">#{event.request_id}</span>
                )}
                {event.message}
              </span>
            </div>
          ))}
          {!filtered.length && (
            <div className="px-4 py-10 text-center text-xs text-muted">No events match the filter.</div>
          )}
        </div>
        {visible < filtered.length && (
          <div className="border-t border-line p-2.5 text-center">
            <Button
              size="sm"
              variant="subtle"
              onClick={() => setVisibleState({ key: filterKey, count: visible + 200 })}
            >
              Show 200 more · {num(filtered.length - visible)} remaining
            </Button>
          </div>
        )}
      </Panel>
    </div>
  );
}

function CausalityTab({ result }: { result: SimulationResult }) {
  const requests = result.requests ?? [];
  const failed = requests.filter((request) => !request.success);
  const [selectedId, setSelectedId] = useState<number | null>(failed[0]?.id ?? null);
  const selected = failed.find((request) => request.id === selectedId) ?? null;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
        <Panel
          title="Failed requests"
          eyebrow={`${failed.length} of ${requests.length}`}
          subtitle="Pick a request to inspect its explicit failure chain."
          flush
        >
          <div className="max-h-[560px] overflow-y-auto">
            {failed.length ? (
              failed.slice(0, 100).map((request) => (
                <button
                  key={request.id}
                  type="button"
                  onClick={() => setSelectedId(request.id)}
                  className={cn(
                    "block w-full border-b border-line/60 px-3 py-2 text-left transition-colors hover:bg-white/[0.025]",
                    selectedId === request.id && "bg-white/[0.05]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-ink">request #{request.id}</span>
                    <span className="mono text-[9px] text-faint">{request.started_at.toFixed(2)}s</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <Badge tone="red">{request.failure_reason ?? "failure"}</Badge>
                    {request.failed_node && (
                      <span className="truncate font-mono text-[9px] text-muted">
                        {result.nodes[request.failed_node]?.label ?? request.failed_node}
                      </span>
                    )}
                  </div>
                </button>
              ))
            ) : (
              <div className="px-4 py-10 text-center text-xs text-muted">
                No failed requests. This run did not produce a causal chain.
              </div>
            )}
          </div>
        </Panel>

        <Panel
          title="Failure chain"
          eyebrow={selected ? `request #${selected.id}` : "select a request"}
          subtitle="Each step is recorded by the engine when a dependency failure is returned to its caller."
        >
          {selected ? (
            <div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge tone="red">{selected.failure_reason ?? "failure"}</Badge>
                <Badge tone="neutral">{ms(selected.latency_ms)}</Badge>
                <Badge tone="neutral">{selected.retries} retries</Badge>
                {selected.fallback_used && <Badge tone="amber">fallback used</Badge>}
                <Badge tone="neutral">{selected.cache_hits} cache hits</Badge>
              </div>
              {selected.failure_chain.length ? (
                <ol className="space-y-0">
                  {selected.failure_chain.map((step, index) => (
                    <li key={`${step.node_id}-${index}`} className="relative flex gap-3 pb-4 last:pb-0">
                      <div className="flex flex-col items-center">
                        <span
                          className={cn(
                            "z-10 mt-0.5 flex h-5 w-5 items-center justify-center rounded-full border text-[9px]",
                            step.origin
                              ? "border-red bg-red/20 text-red"
                              : "border-line2 bg-[#0a0c0f] text-muted",
                          )}
                        >
                          {step.origin ? <ShieldAlert size={11} /> : index + 1}
                        </span>
                        {index < selected.failure_chain.length - 1 && (
                          <span className="mt-1 h-full w-px flex-1 bg-line" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 pb-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-ink">
                            {result.nodes[step.node_id]?.label ?? step.node_id}
                          </span>
                          <Badge tone={step.origin ? "red" : "amber"}>{step.reason}</Badge>
                          {step.origin && <Badge tone="red">origin</Badge>}
                          <span className="mono text-[9px] text-faint">{step.t.toFixed(2)}s</span>
                        </div>
                        <div className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                          {step.node_id}
                          {step.caused_by ? ` ← caused by ${step.caused_by}` : ""}
                        </div>
                        {step.detail && <p className="mt-1 text-[10px] leading-4 text-muted">{step.detail}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-xs text-muted">No failure chain was recorded for this request.</p>
              )}
            </div>
          ) : (
            <EmptyState
              icon={<Search size={18} />}
              title="No failure selected"
              description="Choose a failed request from the list to see its causal chain."
            />
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Propagation edges" eyebrow="Dependency failures passed upstream" flush>
          {result.propagation.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>From</th>
                    <th>To</th>
                    <th className="text-right">Count</th>
                    <th>Reasons</th>
                    <th className="text-right">Example</th>
                  </tr>
                </thead>
                <tbody>
                  {result.propagation.map((edge) => (
                    <tr key={`${edge.source}-${edge.target}`}>
                      <td className="text-xs text-ink">{result.nodes[edge.source]?.label ?? edge.source}</td>
                      <td className="text-xs text-muted">{result.nodes[edge.target]?.label ?? edge.target}</td>
                      <td className="mono text-right text-[11px] text-red">{num(edge.count)}</td>
                      <td className="font-mono text-[9px] text-muted">
                        {Object.entries(edge.reasons)
                          .map(([reason, count]) => `${reason} (${count})`)
                          .join(", ")}
                      </td>
                      <td className="mono text-right text-[10px] text-faint">
                        {edge.example_request !== null ? `#${edge.example_request}` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-4 py-8 text-center text-xs text-muted">No dependency propagation observed.</div>
          )}
        </Panel>

        <Panel title="Root cause ranking" eyebrow="Engine attribution" flush>
          {result.root_causes.length ? (
            <div className="divide-y divide-line/70">
              {result.root_causes.map((cause) => (
                <div key={cause.node_id} className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-ink">{cause.label}</span>
                    <Badge tone="red">score {cause.score.toFixed(2)}</Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {Object.entries(cause.failure_reasons).map(([reason, count]) => (
                      <span key={reason} className="font-mono text-[9px] text-muted">
                        {reason} ×{count}
                      </span>
                    ))}
                  </div>
                  <p className="mt-1 text-[10px] leading-4 text-muted">{cause.explanation}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-8 text-center text-xs text-muted">No failures to rank.</div>
          )}
        </Panel>
      </div>
    </div>
  );
}

function RecoveryTab({ result }: { result: SimulationResult }) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Panel
        title="Recovery events"
        eyebrow="Breakers, fallbacks, and restoration"
        subtitle="Recorded by the scheduler when a component, breaker, or dependency changes state."
        flush
      >
        {result.recovery_events.length ? (
          <ol className="relative">
            {result.recovery_events.map((event, index) => (
              <li key={`${event.t}-${index}`} className="flex gap-3 border-b border-line/60 px-4 py-2.5 last:border-0">
                <span className="mono w-14 shrink-0 pt-0.5 text-[10px] text-faint">{event.t.toFixed(2)}s</span>
                <span
                  className={cn(
                    "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                    event.kind.includes("open") || event.kind.includes("fail")
                      ? "bg-red"
                      : event.kind.includes("close") || event.kind.includes("recover")
                        ? "bg-green"
                        : "bg-cyan",
                  )}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      tone={
                        event.kind.includes("open") || event.kind.includes("fail")
                          ? "red"
                          : event.kind.includes("close") || event.kind.includes("recover")
                            ? "green"
                            : "cyan"
                      }
                    >
                      {event.kind}
                    </Badge>
                    {event.node_id && (
                      <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                        {result.nodes[event.node_id]?.label ?? event.node_id}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-5 text-muted">{event.message}</p>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <div className="px-4 py-10 text-center text-xs text-muted">
            No recovery events were recorded. This run may not have crossed a breaker or fallback threshold.
          </div>
        )}
      </Panel>

      <div className="space-y-4">
        <Panel title="Recovery metrics" eyebrow="Measured after final injection">
          <KeyValue
            items={[
              { label: "First failure", value: summaryTime(result.summary.first_failure_at_s), mono: true },
              { label: "Last failure", value: summaryTime(result.summary.last_failure_at_s), mono: true },
              { label: "Recovery time", value: ms(result.summary.recovery_time_ms), mono: true },
              { label: "Requests measured", value: num(result.summary.requests_measured), mono: true },
              { label: "Degraded successes", value: num(result.summary.degraded_successes), mono: true },
              { label: "Circuit opens", value: num(result.summary.circuit_opens), mono: true },
            ]}
          />
        </Panel>

        <Panel title="Component state at end" eyebrow="Final status" flush>
          <div className="divide-y divide-line/70">
            {Object.values(result.nodes).map((node) => (
              <div key={node.id} className="flex items-center justify-between gap-2 px-4 py-2">
                <div className="min-w-0">
                  <div className="truncate text-xs text-ink">{node.label}</div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                    {node.status_reason || node.id}
                  </div>
                </div>
                <StatusBadge status={node.status} />
              </div>
            ))}
          </div>
        </Panel>

        <Banner tone="cyan" title="How recovery is measured">
          Recovery time is the interval from the final injection end to the first successful request
          after it. A run with no failures or no successful request afterwards reports no recovery.
        </Banner>
      </div>
    </div>
  );
}

function RecommendationsTab({ result }: { result: SimulationResult }) {
  if (!result.recommendations.length) {
    return (
      <Panel title="Recommendations" eyebrow="Evidence-based actions">
        <EmptyState
          icon={<CircleCheck size={18} />}
          title="No recommendations"
          description="The engine did not find a measured weakness that justifies a recommendation in this run."
        />
      </Panel>
    );
  }
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {result.recommendations.map((recommendation: Recommendation) => (
        <Panel
          key={recommendation.id}
          title={recommendation.title}
          eyebrow={`${recommendation.category} · ${recommendation.priority}`}
          actions={<Badge tone={priorityTone(recommendation.priority)}>{recommendation.priority}</Badge>}
        >
          <div className="space-y-3">
            <div>
              <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">Evidence</div>
              <p className="mt-0.5 text-[11px] leading-5 text-muted">{recommendation.evidence}</p>
            </div>
            <div>
              <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">Action</div>
              <p className="mt-0.5 text-[11px] leading-5 text-ink">{recommendation.action}</p>
            </div>
            <div className="flex items-center gap-2 border-t border-line pt-2 font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
              <Badge tone="neutral">basis: {recommendation.measured_basis}</Badge>
              <span>{recommendation.id}</span>
            </div>
          </div>
        </Panel>
      ))}
    </div>
  );
}

function DataTab({ result }: { result: SimulationResult }) {
  const scenario = result.scenario;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title="Experiment configuration" eyebrow="Inputs">
        <KeyValue
          items={[
            { label: "Name", value: scenario.name },
            { label: "Description", value: scenario.description || "—" },
            { label: "Seed", value: scenario.seed, mono: true },
            { label: "Requests", value: num(scenario.requests), mono: true },
            { label: "Arrival rate", value: `${scenario.arrival_rate_rps} req/s`, mono: true },
            { label: "Duration", value: seconds(scenario.duration_s), mono: true },
            { label: "Request timeout", value: ms(scenario.request_timeout_ms), mono: true },
            { label: "Warmup requests", value: num(scenario.warmup_requests), mono: true },
            { label: "Query working set", value: num(scenario.query_working_set), mono: true },
          ]}
        />
      </Panel>

      <Panel title="Reproducibility" eyebrow="Same inputs, same timeline">
        <KeyValue
          items={[
            { label: "Simulation id", value: result.simulation_id, mono: true },
            { label: "Architecture id", value: result.architecture_id, mono: true },
            { label: "Engine wall time", value: ms(result.wall_time_ms), mono: true },
            { label: "Events recorded", value: num(result.event_count ?? result.timeline?.length ?? 0), mono: true },
            { label: "Requests recorded", value: num(result.request_count ?? result.requests?.length ?? 0), mono: true },
            { label: "Created", value: dateTime(result.created_at), mono: true },
            { label: "Data source", value: "deterministic simulation", mono: true },
          ]}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <LinkButton href={`/reports/${result.simulation_id}`} variant="secondary" size="sm">
            <FileText size={12} /> Report
          </LinkButton>
          <LinkButton href={api.reports.downloadUrl(result.simulation_id, "json")} variant="subtle" size="sm">
            <Download size={12} /> JSON
          </LinkButton>
          <LinkButton href={api.reports.downloadUrl(result.simulation_id, "markdown")} variant="subtle" size="sm">
            <Download size={12} /> Markdown
          </LinkButton>
        </div>
      </Panel>

      <Panel title="Injected failures" eyebrow={`${scenario.injections.length} injections`} flush>
        {scenario.injections.length ? (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Kind</th>
                  <th>Target</th>
                  <th className="text-right">Severity</th>
                  <th className="text-right">Probability</th>
                  <th className="text-right">Start</th>
                  <th className="text-right">Duration</th>
                  <th>Recovery</th>
                </tr>
              </thead>
              <tbody>
                {scenario.injections.map((injection, index) => (
                  <tr key={injection.id ?? index}>
                    <td className="text-xs text-ink">{titleCase(injection.kind)}</td>
                    <td className="font-mono text-[10px] text-muted">{injection.target}</td>
                    <td className="mono text-right text-[11px] text-amber">{pct(injection.severity, 0)}</td>
                    <td className="mono text-right text-[11px] text-muted">{pct(injection.probability, 0)}</td>
                    <td className="mono text-right text-[11px] text-muted">{injection.start_s}s</td>
                    <td className="mono text-right text-[11px] text-muted">{injection.duration_s}s</td>
                    <td className="text-[10px] text-muted">
                      {injection.recovery}
                      {injection.recovery_s > 0 ? ` · ${injection.recovery_s}s` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-4 py-8 text-center text-xs text-muted">Baseline run · no injections.</div>
        )}
      </Panel>

      <Panel title="Limitations & assumptions" eyebrow="Read before citing">
        <ul className="space-y-2">
          {result.limitations.map((limitation) => (
            <li key={limitation} className="flex gap-2 text-[11px] leading-5 text-muted">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-faint" />
              {limitation}
            </li>
          ))}
        </ul>
        <div className="mt-3 border-t border-line pt-2">
          <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">Theoretical model</div>
          <p className="mt-1 text-[10px] leading-4 text-muted">
            {result.theoretical.method}. {result.theoretical.note}
          </p>
        </div>
      </Panel>
    </div>
  );
}

export default function SimulationDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === "string" ? params.id : null;
  const poll = useSimulationPoll(id, { timeline: true, requests: true });
  const [tab, setTab] = useState<DetailTab>("overview");

  const detail = poll.detail;
  const simulation = detail?.simulation ?? null;
  const result = detail?.result ?? null;
  const running = simulation?.status === "running" || simulation?.status === "queued";

  const counts = useMemo(
    () => ({
      timeline: result?.timeline?.length ?? result?.event_count ?? 0,
      causality: result?.requests?.filter((request) => !request.success).length ?? 0,
      recovery: result?.recovery_events.length ?? 0,
      recommendations: result?.recommendations.length ?? 0,
    }),
    [result],
  );

  return (
    <div>
      <PageHeader
        eyebrow="Observatory / Simulation"
        title={simulation?.name ?? "Simulation"}
        description={
          simulation
            ? `${simulation.architecture_name} · ${simulation.status} · created ${dateTime(simulation.created_at)}`
            : "Loading the persisted simulation result."
        }
        meta={
          <>
            <SimulatedBadge />
            {simulation && (
              <Badge
                tone={
                  simulation.status === "completed"
                    ? "green"
                    : simulation.status === "failed"
                      ? "red"
                      : simulation.status === "running"
                        ? "cyan"
                        : "amber"
                }
                dot
              >
                {simulation.status}
              </Badge>
            )}
            {result && (
              <>
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                  seed {result.scenario.seed}
                </span>
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                  sim {shortId(result.simulation_id)}
                </span>
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                  wall {ms(result.wall_time_ms)}
                </span>
              </>
            )}
          </>
        }
        actions={
          <>
            <Button variant="subtle" size="md" onClick={poll.refresh}>
              <RefreshCw size={13} className={poll.loading ? "animate-spin" : undefined} /> Refresh
            </Button>
            {result && (
              <>
                <LinkButton href={`/reports/${result.simulation_id}`} variant="secondary" size="md">
                  <FileText size={13} /> Report
                </LinkButton>
                <LinkButton href={`/lab?architecture=${result.architecture_id}`} variant="primary" size="md">
                  <FlaskConical size={13} /> Re-run
                </LinkButton>
              </>
            )}
          </>
        }
      />

      {Boolean(poll.error) && <ErrorBlock error={poll.error} onRetry={poll.refresh} className="mb-3" />}

      {!detail && poll.loading && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-[92px] animate-pulse rounded-[3px] border border-line bg-white/[0.025]" />
          ))}
        </div>
      )}

      {simulation && running && (
        <Panel title="Simulation running" eyebrow={`simulation ${simulation.id}`} className="mb-3">
          <div className="space-y-3">
            <ProgressBar value={simulation.progress || 0.03} label="engine progress" tone="cyan" />
            <p className="text-xs text-muted">
              The event heap is executing the request cohort. This page polls every second and
              renders the full result when the run completes.
            </p>
          </div>
        </Panel>
      )}

      {simulation?.status === "failed" && (
        <Banner tone="red" title="Simulation failed" className="mb-3">
          {simulation.error ?? "The engine rejected this configuration."}
        </Banner>
      )}

      {result && (
        <div className="space-y-4">
          <MetricGrid result={result} />

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-1">
            <Tabs
              value={tab}
              onChange={setTab}
              items={TAB_ITEMS.map((item) => ({
                ...item,
                count:
                  item.id === "timeline"
                    ? counts.timeline
                    : item.id === "causality"
                      ? counts.causality
                      : item.id === "recovery"
                        ? counts.recovery
                        : item.id === "recommendations"
                          ? counts.recommendations
                          : undefined,
              }))}
            />
            <div className="flex items-center gap-2 pb-1">
              <Link
                href="/compare"
                className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-muted hover:text-accent"
              >
                <GitCompareArrows size={11} /> Compare
              </Link>
              <Link
                href="/observatory"
                className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-muted hover:text-accent"
              >
                <Telescope size={11} /> Run log
              </Link>
            </div>
          </div>

          {tab === "overview" && <OverviewTab result={result} />}
          {tab === "components" && <ComponentsTab result={result} />}
          {tab === "timeline" && <TimelineTab result={result} />}
          {tab === "causality" && <CausalityTab result={result} />}
          {tab === "recovery" && <RecoveryTab result={result} />}
          {tab === "recommendations" && <RecommendationsTab result={result} />}
          {tab === "data" && <DataTab result={result} />}
        </div>
      )}

      {detail && !result && simulation?.status === "completed" && (
        <EmptyState
          icon={<Telescope size={18} />}
          title="No result payload"
          description="The simulation is marked completed but returned no result. Check the API logs."
        />
      )}
    </div>
  );
}
