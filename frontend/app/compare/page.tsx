"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  CirclePlay,
  Download,
  FlaskConical,
  GitCompareArrows,
  History,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";

import { SuccessCompareChart } from "@/components/charts";
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  ErrorBlock,
  Field,
  Input,
  LinkButton,
  LoadingBlock,
  PageHeader,
  Panel,
  Select,
  SimulatedBadge,
  Stat,
} from "@/components/ui";
import { api, type ArchitecturePayload, type ComparePayload } from "@/lib/api";
import { cn } from "@/lib/cn";
import { dateTime, ms, num, pct, priorityTone, shortId, usd } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import type {
  ArchitectureListItem,
  ComparisonListItem,
  ComparisonResult,
  ComparisonSide,
  Scenario,
} from "@/lib/types";

const DEFAULT_SCENARIO: Scenario = {
  name: "A/B comparison",
  description: "Identical load and injections applied to both architectures.",
  seed: 8080,
  requests: 600,
  arrival_rate_rps: 20,
  duration_s: 40,
  request_timeout_ms: 12_000,
  warmup_requests: 20,
  query_working_set: 48,
  injections: [],
};

interface ResolvedSide {
  source: string;
  name: string;
  id?: string;
  payload?: ArchitecturePayload;
}

function sideSummary(side: ComparisonSide) {
  return side.summary;
}

function deltaTone(value: number | null | undefined, higherIsBetter: boolean): "green" | "red" | "neutral" {
  if (value === null || value === undefined || value === 0) return "neutral";
  const better = higherIsBetter ? value > 0 : value < 0;
  return better ? "green" : "red";
}

export default function ComparePage() {
  const architectures = useAsync(() => api.architectures.list(), []);
  const examples = useAsync(() => api.examples(), []);
  const history = useAsync(() => api.simulations.comparisons(12), []);

  const [aSource, setASource] = useState("");
  const [bSource, setBSource] = useState("");
  const [scenarioOverride, setScenarioOverride] = useState<Scenario | null>(null);
  const [template, setTemplate] = useState("comparison");
  const [comparison, setComparison] = useState<ComparisonResult | null>(null);
  const [comparisonId, setComparisonId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<{ tone: "green" | "red" | "amber" | "cyan"; title: string; body?: string } | null>(
    null,
  );

  const defaultScenario = examples.data?.comparison.scenario ?? DEFAULT_SCENARIO;
  const scenario = scenarioOverride ?? defaultScenario;
  const setScenario = (next: Scenario | ((previous: Scenario) => Scenario)) => {
    setScenarioOverride((current) => {
      const base = current ?? defaultScenario;
      return typeof next === "function" ? next(base) : next;
    });
  };

  const defaultSources = useMemo(() => {
    if (!examples.data) return { a: "", b: "" };
    const items = architectures.data?.items ?? [];
    const a = items.find((item) => item.name.startsWith("A ·")) ?? items[0];
    const b = items.find((item) => item.name.startsWith("B ·")) ?? items[1];
    if (a && b) return { a: `arch:${a.id}`, b: `arch:${b.id}` };
    return { a: "example:a", b: "example:b" };
  }, [examples.data, architectures.data]);

  const effectiveASource = aSource || defaultSources.a;
  const effectiveBSource = bSource || defaultSources.b;

  const resolveSide = (source: string): ResolvedSide | null => {
    if (source.startsWith("arch:")) {
      const id = source.slice(5);
      const item = architectures.data?.items.find((entry) => entry.id === id);
      return item ? { source, name: item.name, id: item.id } : null;
    }
    if (source === "example:a" || source === "example:b") {
      const bundle = examples.data?.comparison.architectures[source === "example:a" ? "a" : "b"];
      if (!bundle) return null;
      return {
        source,
        name: bundle.name,
        payload: {
          name: bundle.name,
          description: bundle.description,
          nodes: bundle.nodes,
          edges: bundle.edges,
        },
      };
    }
    return null;
  };

  const sideA = resolveSide(effectiveASource);
  const sideB = resolveSide(effectiveBSource);

  const applyTemplate = (key: string) => {
    setTemplate(key);
    setNotice(null);
    if (!examples.data) return;
    if (key === "comparison") {
      setScenario({
        ...examples.data.comparison.scenario,
        injections: examples.data.comparison.scenario.injections.map((injection) => ({ ...injection })),
      });
      return;
    }
    if (key === "baseline") {
      setScenario((previous) => ({ ...previous, name: "A/B baseline", description: "No faults injected.", injections: [] }));
      return;
    }
    const bundle = examples.data.scenarios.find((entry) => entry.key === key);
    if (bundle) {
      setScenario({
        ...bundle.scenario,
        injections: bundle.scenario.injections.map((injection) => ({ ...injection })),
      });
    }
  };

  const run = async () => {
    if (!sideA || !sideB) {
      setNotice({ tone: "red", title: "Select both architectures" });
      return;
    }
    if (sideA.source === sideB.source) {
      setNotice({ tone: "red", title: "Choose two different architectures" });
      return;
    }
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const payload: ComparePayload = {
        scenario,
        name: `${sideA.name} vs ${sideB.name}`,
        ...(sideA.id ? { architecture_a_id: sideA.id } : { architecture_a: sideA.payload }),
        ...(sideB.id ? { architecture_b_id: sideB.id } : { architecture_b: sideB.payload }),
      };
      const response = await api.simulations.compare(payload);
      setComparison(response.comparison);
      setComparisonId(response.id);
      history.reload();
      setNotice({
        tone: "green",
        title: "Comparison complete",
        body: response.comparison.verdict,
      });
    } catch (cause) {
      setError(cause);
    } finally {
      setRunning(false);
    }
  };

  const loadComparison = async (id: string) => {
    setError(null);
    try {
      const response = await api.simulations.comparison(id);
      setComparison(response.comparison);
      setComparisonId(response.id);
      setScenario({
        ...response.comparison.scenario,
        injections: response.comparison.scenario.injections.map((injection) => ({ ...injection })),
      });
      setNotice({
        tone: "cyan",
        title: "Loaded saved comparison",
        body: `${response.comparison.name} · ${dateTime(response.created_at)}`,
      });
    } catch (cause) {
      setError(cause);
    }
  };

  const download = () => {
    if (!comparison) return;
    const blob = new Blob([JSON.stringify(comparison, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `faultline-comparison-${comparison.id}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const deltaRows = useMemo(() => {
    if (!comparison) return [];
    const deltas = comparison.deltas;
    return [
      { label: "Success rate", value: deltas.success_rate_pp_display ?? null, display: deltas.success_rate_pp_display === null || deltas.success_rate_pp_display === undefined ? "—" : `${deltas.success_rate_pp_display > 0 ? "+" : ""}${deltas.success_rate_pp_display.toFixed(2)} pp`, higher: true },
      { label: "Availability", value: deltas.availability_pp ?? null, display: deltas.availability_pp === null || deltas.availability_pp === undefined ? "—" : `${deltas.availability_pp > 0 ? "+" : ""}${deltas.availability_pp.toFixed(2)} pp`, higher: true },
      { label: "Resilience score", value: deltas.resilience_score ?? null, display: deltas.resilience_score === null || deltas.resilience_score === undefined ? "—" : `${deltas.resilience_score > 0 ? "+" : ""}${deltas.resilience_score.toFixed(1)}`, higher: true },
      { label: "p50 latency", value: deltas.p50_latency_ms ?? null, display: deltas.p50_latency_ms === null || deltas.p50_latency_ms === undefined ? "—" : `${deltas.p50_latency_ms > 0 ? "+" : ""}${ms(deltas.p50_latency_ms)}`, higher: false },
      { label: "p95 latency", value: deltas.p95_latency_ms ?? null, display: deltas.p95_latency_ms === null || deltas.p95_latency_ms === undefined ? "—" : `${deltas.p95_latency_ms > 0 ? "+" : ""}${ms(deltas.p95_latency_ms)}`, higher: false },
      { label: "p99 latency", value: deltas.p99_latency_ms ?? null, display: deltas.p99_latency_ms === null || deltas.p99_latency_ms === undefined ? "—" : `${deltas.p99_latency_ms > 0 ? "+" : ""}${ms(deltas.p99_latency_ms)}`, higher: false },
      { label: "Recovery time", value: deltas.recovery_time_ms ?? null, display: deltas.recovery_time_ms === null || deltas.recovery_time_ms === undefined ? "—" : `${deltas.recovery_time_ms > 0 ? "+" : ""}${ms(deltas.recovery_time_ms)}`, higher: false },
      { label: "Cost / request", value: deltas.cost_per_request ?? null, display: deltas.cost_per_request === null || deltas.cost_per_request === undefined ? "—" : `${deltas.cost_per_request > 0 ? "+" : ""}${usd(deltas.cost_per_request, 6)}`, higher: false },
      { label: "Throughput", value: deltas.throughput_rps ?? null, display: deltas.throughput_rps === null || deltas.throughput_rps === undefined ? "—" : `${deltas.throughput_rps > 0 ? "+" : ""}${deltas.throughput_rps.toFixed(2)} req/s`, higher: true },
      { label: "Fallback activations", value: deltas.fallback_activations ?? null, display: deltas.fallback_activations === null || deltas.fallback_activations === undefined ? "—" : `${deltas.fallback_activations > 0 ? "+" : ""}${num(deltas.fallback_activations)}`, higher: false },
      { label: "Circuit opens", value: deltas.circuit_opens ?? null, display: deltas.circuit_opens === null || deltas.circuit_opens === undefined ? "—" : `${deltas.circuit_opens > 0 ? "+" : ""}${num(deltas.circuit_opens)}`, higher: false },
      { label: "Theoretical availability", value: deltas.theoretical_availability_pp ?? null, display: deltas.theoretical_availability_pp === null || deltas.theoretical_availability_pp === undefined ? "—" : `${deltas.theoretical_availability_pp > 0 ? "+" : ""}${deltas.theoretical_availability_pp.toFixed(4)} pp`, higher: true },
    ];
  }, [comparison]);

  const winnerName =
    comparison?.winner === "a"
      ? comparison.architecture_a.name
      : comparison?.winner === "b"
        ? comparison.architecture_b.name
        : null;

  return (
    <div>
      <PageHeader
        eyebrow="Compare / A-B"
        title="Architecture Comparison"
        description="Run two architectures against the same seed, arrival process, request count, and injection list. The engine reports measured deltas, not a heuristic score."
        meta={
          <>
            <SimulatedBadge />
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
              same seed · same injections · two runs
            </span>
            {comparison && (
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                comparison {shortId(comparison.id)}
              </span>
            )}
          </>
        }
        actions={
          <>
            {comparison && (
              <Button variant="secondary" size="md" onClick={download}>
                <Download size={13} /> Export JSON
              </Button>
            )}
            <Button variant="primary" size="lg" onClick={() => void run()} disabled={running || !sideA || !sideB}>
              {running ? <RefreshCw size={14} className="animate-spin" /> : <GitCompareArrows size={14} />}
              {running ? "Simulating both…" : "Run comparison"}
            </Button>
          </>
        }
      />

      {Boolean(error) && <ErrorBlock error={error} onRetry={() => setError(null)} title="Comparison failed" className="mb-3" />}
      {notice && (
        <Banner tone={notice.tone} title={notice.title} className="mb-3">
          {notice.body}
        </Banner>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <Panel
            title="Experiment setup"
            eyebrow="Two architectures, one scenario"
            subtitle="Saved graphs are referenced by id. The shipped pair is submitted inline with the reference scenario."
          >
            <div className="grid gap-3 lg:grid-cols-2">
              <Field label="Architecture A">
                <Select value={effectiveASource} onChange={(event) => setASource(event.target.value)}>
                  <option value="" disabled>
                    Select architecture…
                  </option>
                  <optgroup label="Saved architectures">
                    {(architectures.data?.items ?? []).map((item: ArchitectureListItem) => (
                      <option key={item.id} value={`arch:${item.id}`}>
                        {item.name} ({item.node_count} nodes)
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Shipped pair">
                    <option value="example:a">A · Single Provider</option>
                  </optgroup>
                </Select>
              </Field>
              <Field label="Architecture B">
                <Select value={effectiveBSource} onChange={(event) => setBSource(event.target.value)}>
                  <option value="" disabled>
                    Select architecture…
                  </option>
                  <optgroup label="Saved architectures">
                    {(architectures.data?.items ?? []).map((item: ArchitectureListItem) => (
                      <option key={item.id} value={`arch:${item.id}`}>
                        {item.name} ({item.node_count} nodes)
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Shipped pair">
                    <option value="example:b">B · Hardened</option>
                  </optgroup>
                </Select>
              </Field>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="rounded-[2px] border border-line bg-[#0a0c0f] px-3 py-2">
                <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">side A</div>
                <div className="mt-0.5 truncate text-xs text-ink">{sideA?.name ?? "not selected"}</div>
              </div>
              <div className="rounded-[2px] border border-line bg-[#0a0c0f] px-3 py-2">
                <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">side B</div>
                <div className="mt-0.5 truncate text-xs text-ink">{sideB?.name ?? "not selected"}</div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-faint">Scenario template</div>
              <div className="flex items-center gap-2">
                <Select value={template} onChange={(event) => applyTemplate(event.target.value)} className="h-7 w-[240px] text-[11px]">
                  <option value="comparison">LLM outage · shipped A/B</option>
                  <option value="baseline">Baseline · no faults</option>
                  {(examples.data?.scenarios ?? []).map((bundle) => (
                    <option key={bundle.key} value={bundle.key}>
                      {bundle.name} · {bundle.scenario.name}
                    </option>
                  ))}
                </Select>
                <Button size="sm" variant="ghost" onClick={() => applyTemplate("baseline")}>
                  <RotateCcw size={11} /> Baseline
                </Button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Field label="Seed">
                <Input
                  type="number"
                  min={0}
                  value={scenario.seed}
                  onChange={(event) => setScenario({ ...scenario, seed: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Requests (max 2000)">
                <Input
                  type="number"
                  min={10}
                  max={2000}
                  value={scenario.requests}
                  onChange={(event) =>
                    setScenario({ ...scenario, requests: Math.min(2000, Math.max(10, Math.floor(Number(event.target.value) || 10))) })
                  }
                  className="font-mono"
                />
              </Field>
              <Field label="Arrival rate (req/s)">
                <Input
                  type="number"
                  min={0.1}
                  step={0.5}
                  value={scenario.arrival_rate_rps}
                  onChange={(event) => setScenario({ ...scenario, arrival_rate_rps: Math.max(0.1, Number(event.target.value) || 0.1) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Duration (s)">
                <Input
                  type="number"
                  min={1}
                  value={scenario.duration_s}
                  onChange={(event) => setScenario({ ...scenario, duration_s: Math.max(1, Number(event.target.value) || 1) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Request timeout (ms)">
                <Input
                  type="number"
                  min={100}
                  step={500}
                  value={scenario.request_timeout_ms}
                  onChange={(event) => setScenario({ ...scenario, request_timeout_ms: Math.max(100, Number(event.target.value) || 100) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Warmup requests">
                <Input
                  type="number"
                  min={0}
                  value={scenario.warmup_requests}
                  onChange={(event) => setScenario({ ...scenario, warmup_requests: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Working set">
                <Input
                  type="number"
                  min={1}
                  value={scenario.query_working_set}
                  onChange={(event) => setScenario({ ...scenario, query_working_set: Math.max(1, Math.floor(Number(event.target.value) || 1)) })}
                  className="font-mono"
                />
              </Field>
              <div className="flex items-end">
                <div className="w-full rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-1.5">
                  <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">injections</div>
                  <div className="mono text-xs text-ink">{scenario.injections.length} active</div>
                </div>
              </div>
            </div>

            <div className="mt-3">
              <div className="mb-1 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">Injection plan</div>
              {scenario.injections.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {scenario.injections.map((injection, index) => (
                    <span
                      key={injection.id ?? index}
                      className="inline-flex items-center gap-1.5 rounded-[2px] border border-line2 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9px] text-muted"
                    >
                      <span className="text-amber">{injection.kind}</span>
                      <span className="text-faint">{injection.target}</span>
                      <span className="text-faint">
                        {injection.start_s}s +{injection.duration_s}s
                      </span>
                    </span>
                  ))}
                </div>
              ) : (
                <span className="font-mono text-[10px] text-faint">Baseline · no injections</span>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
              <p className="max-w-lg text-[10px] leading-4 text-faint">
                Both sides are simulated with the same seed, arrival process, request count, and
                injection list. Deltas are B minus A. Latency and cost are better when negative.
              </p>
              <Button variant="primary" onClick={() => void run()} disabled={running || !sideA || !sideB}>
                {running ? <RefreshCw size={13} className="animate-spin" /> : <CirclePlay size={13} />}
                {running ? "Running…" : "Run A/B"}
              </Button>
            </div>
          </Panel>

          {comparison && (
            <>
              <Banner
                tone={comparison.winner === "tie" ? "neutral" : "green"}
                title={comparison.winner === "tie" ? "Tie under this scenario" : `Winner: ${winnerName}`}
                action={
                  <Badge tone={comparison.winner === "a" ? "cyan" : comparison.winner === "b" ? "accent" : "neutral"}>
                    {comparison.winner.toUpperCase()}
                  </Badge>
                }
              >
                {comparison.verdict}
              </Banner>

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Stat
                  label="A · success rate"
                  value={pct(comparison.a.summary.success_rate, 2)}
                  sub={`${comparison.architecture_a.name} · p95 ${ms(comparison.a.summary.latency_p95_ms)}`}
                  tone="cyan"
                />
                <Stat
                  label="B · success rate"
                  value={pct(comparison.b.summary.success_rate, 2)}
                  sub={`${comparison.architecture_b.name} · p95 ${ms(comparison.b.summary.latency_p95_ms)}`}
                  tone="accent"
                />
                <Stat
                  label="Delta · success"
                  value={`${(comparison.deltas.success_rate_pp_display ?? 0) > 0 ? "+" : ""}${(comparison.deltas.success_rate_pp_display ?? 0).toFixed(2)} pp`}
                  sub="B minus A"
                  tone={deltaTone(comparison.deltas.success_rate_pp_display, true)}
                />
                <Stat
                  label="Delta · p95"
                  value={`${(comparison.deltas.p95_latency_ms ?? 0) > 0 ? "+" : ""}${ms(comparison.deltas.p95_latency_ms)}`}
                  sub="B minus A · lower is better"
                  tone={deltaTone(comparison.deltas.p95_latency_ms, false)}
                />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Measured outcome" eyebrow="Success and availability">
                  <SuccessCompareChart
                    a={comparison.a.summary}
                    b={comparison.b.summary}
                    labels={[comparison.architecture_a.name, comparison.architecture_b.name]}
                  />
                  <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 bg-[#5C6474]" /> A
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 bg-accent" /> B
                    </span>
                  </div>
                </Panel>
                <Panel title="Delta ledger" eyebrow="B minus A" flush>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Metric</th>
                        <th className="text-right">Delta</th>
                        <th className="text-right">Better</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deltaRows.map((row) => (
                        <tr key={row.label}>
                          <td className="text-[11px] text-muted">{row.label}</td>
                          <td className="mono text-right text-[11px] text-ink">{row.display}</td>
                          <td className="text-right">
                            <Badge tone={deltaTone(row.value, row.higher)}>
                              {row.value === null || row.value === 0
                                ? "—"
                                : deltaTone(row.value, row.higher) === "green"
                                  ? "B"
                                  : "A"}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Panel>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <SidePanel title="A" side={comparison.a} architectureName={comparison.architecture_a.name} tone="cyan" />
                <SidePanel title="B" side={comparison.b} architectureName={comparison.architecture_b.name} tone="accent" />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Root causes" eyebrow="Top attributions per side" flush>
                  <div className="grid grid-cols-2 divide-x divide-line">
                    <div>
                      <div className="border-b border-line px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.1em] text-cyan">
                        A
                      </div>
                      {comparison.a.root_causes.slice(0, 4).map((cause) => (
                        <div key={cause.node_id} className="border-b border-line/60 px-3 py-2">
                          <div className="truncate text-[11px] text-ink">{cause.label}</div>
                          <div className="font-mono text-[9px] text-faint">
                            {cause.originated_failures} originated · {cause.impacted_failures} impacted
                          </div>
                        </div>
                      ))}
                      {!comparison.a.root_causes.length && (
                        <div className="px-3 py-4 text-[10px] text-muted">No attributed failures.</div>
                      )}
                    </div>
                    <div>
                      <div className="border-b border-line px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.1em] text-accent">
                        B
                      </div>
                      {comparison.b.root_causes.slice(0, 4).map((cause) => (
                        <div key={cause.node_id} className="border-b border-line/60 px-3 py-2">
                          <div className="truncate text-[11px] text-ink">{cause.label}</div>
                          <div className="font-mono text-[9px] text-faint">
                            {cause.originated_failures} originated · {cause.impacted_failures} impacted
                          </div>
                        </div>
                      ))}
                      {!comparison.b.root_causes.length && (
                        <div className="px-3 py-4 text-[10px] text-muted">No attributed failures.</div>
                      )}
                    </div>
                  </div>
                </Panel>

                <Panel title="Measured vs theoretical" eyebrow="Do not conflate the two" flush>
                  <div className="grid grid-cols-2 divide-x divide-line">
                    {[
                      { label: "A", side: comparison.a, tone: "cyan" as const },
                      { label: "B", side: comparison.b, tone: "accent" as const },
                    ].map((entry) => (
                      <div key={entry.label} className="p-3">
                        <div className="flex items-center justify-between">
                          <Badge tone={entry.tone}>{entry.label}</Badge>
                          <span className="mono text-[9px] uppercase tracking-[0.08em] text-faint">
                            measured vs theoretical
                          </span>
                        </div>
                        <div className="mt-2 space-y-2">
                          <div>
                            <div className="flex items-baseline justify-between">
                              <span className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
                                measured
                              </span>
                              <span className="mono text-[10px] text-green">
                                {pct(entry.side.summary.success_rate, 2)}
                              </span>
                            </div>
                            <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                              <div className="h-full bg-green" style={{ width: `${entry.side.summary.success_rate * 100}%` }} />
                            </div>
                          </div>
                          <div>
                            <div className="flex items-baseline justify-between">
                              <span className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
                                theoretical
                              </span>
                              <span className="mono text-[10px] text-amber">
                                {pct(entry.side.theoretical.reliability, 3)}
                              </span>
                            </div>
                            <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                              <div className="h-full bg-amber" style={{ width: `${entry.side.theoretical.reliability * 100}%` }} />
                            </div>
                          </div>
                        </div>
                        <p className="mt-2 text-[9px] leading-4 text-faint">{entry.side.theoretical.note}</p>
                      </div>
                    ))}
                  </div>
                </Panel>
              </div>

              <Panel title="Recommendations" eyebrow="Measured evidence from both runs" flush>
                {comparison.a.recommendations.length || comparison.b.recommendations.length ? (
                  <div className="divide-y divide-line/70">
                    {[
                      ...comparison.a.recommendations.slice(0, 3).map((recommendation) => ({ side: "A", recommendation })),
                      ...comparison.b.recommendations.slice(0, 3).map((recommendation) => ({ side: "B", recommendation })),
                    ].map(({ side, recommendation }, index) => (
                      <div key={`${side}-${recommendation.id}-${index}`} className="flex items-start gap-3 px-4 py-2.5">
                        <Badge tone={side === "A" ? "cyan" : "accent"}>{side}</Badge>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs text-ink">{recommendation.title}</span>
                            <Badge tone={priorityTone(recommendation.priority)}>{recommendation.priority}</Badge>
                          </div>
                          <p className="mt-0.5 text-[10px] leading-4 text-muted">{recommendation.evidence}</p>
                          <p className="mt-0.5 text-[10px] leading-4 text-ink">{recommendation.action}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="px-4 py-8 text-center text-xs text-muted">No recommendations from either run.</div>
                )}
              </Panel>

              <Panel title="Notes & caveats" eyebrow="Read before citing">
                <ul className="space-y-1.5">
                  {comparison.notes.map((note, index) => (
                    <li key={index} className="flex gap-2 text-[11px] leading-5 text-muted">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-faint" />
                      {note}
                    </li>
                  ))}
                </ul>
                <div className="mt-3 border-t border-line pt-2 font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                  comparison {comparison.id} · {dateTime(comparison.created_at)} · seed {comparison.scenario.seed}
                </div>
              </Panel>
            </>
          )}

          {!comparison && !running && (
            <Panel title="No comparison loaded" eyebrow="A/B workspace">
              <EmptyState
                icon={<GitCompareArrows size={18} />}
                title="Run or load a comparison"
                description="Select two architectures and a scenario template, then run the pair. Saved comparisons are listed on the right."
                action={
                  <div className="flex gap-2">
                    <Button variant="primary" size="sm" onClick={() => void run()} disabled={!sideA || !sideB}>
                      <CirclePlay size={12} /> Run A/B
                    </Button>
                    <LinkButton href="/lab" variant="secondary" size="sm">
                      <FlaskConical size={12} /> Open lab
                    </LinkButton>
                  </div>
                }
              />
            </Panel>
          )}
        </div>

        <div className="space-y-4">
          <Panel
            title="Saved comparisons"
            eyebrow="Persisted A/B runs"
            actions={
              <Button variant="ghost" size="sm" onClick={history.reload} disabled={history.loading}>
                <RefreshCw size={11} className={history.loading ? "animate-spin" : undefined} />
              </Button>
            }
            flush
          >
            {history.loading && !history.data ? (
              <div className="p-3">
                <LoadingBlock rows={3} label="Loading comparisons" />
              </div>
            ) : history.data?.items.length ? (
              <div className="divide-y divide-line/70">
                {history.data.items.map((item: ComparisonListItem) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void loadComparison(item.id)}
                    className={cn(
                      "block w-full px-3 py-2.5 text-left transition-colors hover:bg-white/[0.025]",
                      comparisonId === item.id && "bg-white/[0.055]",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className={cn("truncate text-xs", comparisonId === item.id ? "text-accent" : "text-ink")}>
                        {item.name}
                      </span>
                      <Badge tone={item.winner === "tie" ? "neutral" : item.winner === "b" ? "accent" : "cyan"}>
                        {item.winner?.toUpperCase() ?? "—"}
                      </Badge>
                    </div>
                    <div className="mt-0.5 font-mono text-[8.5px] uppercase tracking-[0.08em] text-faint">
                      {dateTime(item.created_at)}
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="px-3 py-8 text-center text-xs text-muted">
                No saved comparisons yet. Run one to persist it.
              </div>
            )}
          </Panel>

          <Panel title="Scenario template" eyebrow="Injection preview" flush>
            <div className="divide-y divide-line/70">
              <div className="px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-ink">{scenario.name}</span>
                  <Badge tone="neutral">{scenario.seed}</Badge>
                </div>
                <p className="mt-0.5 text-[10px] leading-4 text-muted">{scenario.description}</p>
              </div>
              {scenario.injections.map((injection, index) => (
                <div key={injection.id ?? index} className="px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-amber">
                      {injection.kind}
                    </span>
                    <span className="font-mono text-[9px] text-faint">{injection.target}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[9px] text-muted">
                    {injection.start_s}s + {injection.duration_s}s · severity {pct(injection.severity, 0)} · p{" "}
                    {pct(injection.probability, 0)}
                  </div>
                </div>
              ))}
              {!scenario.injections.length && (
                <div className="px-3 py-4 text-center font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                  baseline · no faults
                </div>
              )}
            </div>
          </Panel>

          <Panel title="Comparison discipline" eyebrow="What the engine guarantees">
            <div className="space-y-2">
              {[
                ["Same seed", "Both runs consume identical arrival and latency streams."],
                ["Same injections", "Targets resolve independently on each architecture."],
                ["Measured deltas", "B minus A; no weighted composite score."],
                ["Theoretical is separate", "The independence estimate is labelled and never mixed into deltas."],
              ].map(([title, body]) => (
                <div key={title} className="flex gap-2">
                  <ShieldCheck size={12} className="mt-0.5 shrink-0 text-green" />
                  <div>
                    <div className="text-[11px] text-ink">{title}</div>
                    <div className="text-[10px] leading-4 text-faint">{body}</div>
                  </div>
                </div>
              ))}
            </div>
          </Panel>

          {comparison && (
            <Panel title="Quick links" eyebrow="Next steps">
              <div className="space-y-2">
                <LinkButton href="/observatory" variant="secondary" size="sm" className="w-full">
                  <ArrowRight size={11} /> Inspect individual runs
                </LinkButton>
                <LinkButton href="/reports" variant="secondary" size="sm" className="w-full">
                  <History size={11} /> Open reports
                </LinkButton>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function SidePanel({
  title,
  side,
  architectureName,
  tone,
}: {
  title: string;
  side: ComparisonSide;
  architectureName: string;
  tone: "cyan" | "accent";
}) {
  const summary = sideSummary(side);
  return (
    <Panel
      title={`${title} · ${architectureName.replace(/^[AB]\s*·\s*/, "")}`}
      eyebrow="Measured side"
      actions={<Badge tone={tone}>{title}</Badge>}
    >
      <div className="grid grid-cols-2 gap-2">
        {[
          ["Success rate", pct(summary.success_rate, 2)],
          ["Resilience", summary.resilience_score.toFixed(1)],
          ["p50", ms(summary.latency_p50_ms)],
          ["p95", ms(summary.latency_p95_ms)],
          ["Recovery", ms(summary.recovery_time_ms)],
          ["Cost / req", usd(summary.cost_per_request, 6)],
          ["Fallbacks", num(summary.fallback_activations)],
          ["Breaker opens", num(summary.circuit_opens)],
          ["Failed components", num(summary.failed_components.length)],
          ["Throughput", `${summary.throughput_rps.toFixed(2)}/s`],
          ["Retries", num(summary.retries)],
          ["Failed requests", num(summary.failed)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2">
            <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">{label}</div>
            <div className="mono mt-0.5 text-xs text-ink">{value}</div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {summary.failed_components.map((component) => (
          <Badge key={component} tone="red">
            {side.nodes[component]?.label ?? component}
          </Badge>
        ))}
        {!summary.failed_components.length && <Badge tone="green">no failed components</Badge>}
      </div>
    </Panel>
  );
}
