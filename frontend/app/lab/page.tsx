"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CirclePlay,
  Clock,
  Dices,
  FlaskConical,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Zap,
} from "lucide-react";

import { ArchitectureCanvas } from "@/components/architecture-canvas";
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
  ProgressBar,
  RangeField,
  Select,
  SimulatedBadge,
  Stat,
} from "@/components/ui";
import { api, type ArchitecturePayload, type SimulationCreatePayload } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  INJECTION_KINDS,
  INJECTION_META,
  clientValidate,
  injectionTargets,
  makeInjection,
} from "@/lib/graph";
import { useAsync, useSimulationPoll } from "@/lib/hooks";
import { dateTime, ms, num, pct, seconds, shortId } from "@/lib/format";
import type {
  Architecture,
  ExampleBundle,
  Injection,
  Scenario,
  SimulationMeta,
  ValidationIssue,
} from "@/lib/types";

const DEFAULT_SCENARIO: Scenario = {
  name: "Custom failure experiment",
  description: "A custom load profile and injection plan.",
  seed: 1337,
  requests: 500,
  arrival_rate_rps: 20,
  duration_s: 40,
  request_timeout_ms: 10_000,
  warmup_requests: 20,
  query_working_set: 48,
  injections: [],
};

function payloadOf(architecture: Architecture): ArchitecturePayload {
  return {
    name: architecture.name,
    description: architecture.description,
    nodes: architecture.nodes,
    edges: architecture.edges,
  };
}

function LabClient() {
  const router = useRouter();
  const params = useSearchParams();
  const exampleParam = params.get("example");
  const architectureParam = params.get("architecture");

  const list = useAsync(() => api.architectures.list(), []);
  const examples = useAsync(() => api.examples(), []);

  const [source, setSource] = useState("");
  const [architecture, setArchitecture] = useState<Architecture | null>(null);
  const [exampleKey, setExampleKey] = useState<string | null>(null);
  const [scenario, setScenario] = useState<Scenario>(DEFAULT_SCENARIO);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<unknown>(null);

  const [injectionKind, setInjectionKind] = useState<Injection["kind"]>("latency");
  const [submitting, setSubmitting] = useState(false);
  const [runError, setRunError] = useState<unknown>(null);
  const [warnings, setWarnings] = useState<ValidationIssue[]>([]);
  const [created, setCreated] = useState<SimulationMeta | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "green" | "red" | "amber" | "cyan"; title: string; body?: string } | null>(
    null,
  );
  const booted = useRef(false);

  const poll = useSimulationPoll(activeId, { timeline: true });
  const simulation = poll.detail?.simulation ?? created;
  const result = poll.detail?.result ?? null;
  const running = simulation?.status === "running" || simulation?.status === "queued";
  const completed = simulation?.status === "completed" && result;
  const failed = simulation?.status === "failed";

  const validation = useMemo(
    () => (architecture ? clientValidate(architecture) : null),
    [architecture],
  );

  const loadSaved = useCallback(
    async (id: string) => {
      setSource(`arch:${id}`);
      setExampleKey(null);
      setSourceLoading(true);
      setSourceError(null);
      setActiveId(null);
      setCreated(null);
      setNotice(null);
      try {
        const response = await api.architectures.get(id);
        setArchitecture(response.architecture);
        setScenario((previous) => ({
          ...previous,
          name: `${response.architecture.name} · custom experiment`,
          description: response.architecture.description,
          injections: [],
        }));
        router.replace(`/lab?architecture=${id}`);
      } catch (error) {
        setSourceError(error);
      } finally {
        setSourceLoading(false);
      }
    },
    [router],
  );

  const loadExample = useCallback(
    async (key: string) => {
      setSource(`example:${key}`);
      setExampleKey(key);
      setSourceLoading(true);
      setSourceError(null);
      setActiveId(null);
      setCreated(null);
      setNotice(null);
      try {
        const bundle: ExampleBundle = await api.examplesOne(key);
        setArchitecture(bundle.architecture);
        setScenario({
          ...bundle.scenario,
          injections: bundle.scenario.injections.map((injection) => ({ ...injection })),
        });
        router.replace(`/lab?example=${key}`);
      } catch (error) {
        setSourceError(error);
      } finally {
        setSourceLoading(false);
      }
    },
    [router],
  );

  useEffect(() => {
    if (booted.current) return;
    if (exampleParam) {
      booted.current = true;
      // Bootstrap from the URL once; the loader owns its own async state updates.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void loadExample(exampleParam);
      return;
    }
    if (architectureParam) {
      booted.current = true;
      void loadSaved(architectureParam);
      return;
    }
    if (!list.loading && list.data) {
      booted.current = true;
      const first = list.data.items[0];
      if (first) {
        void loadSaved(first.id);
      } else if (examples.data?.scenarios[0]) {
        void loadExample(examples.data.scenarios[0].key);
      }
    }
  }, [
    exampleParam,
    architectureParam,
    list.loading,
    list.data,
    examples.data,
    loadExample,
    loadSaved,
  ]);

  const handleSourceChange = (value: string) => {
    if (value.startsWith("arch:")) {
      void loadSaved(value.slice(5));
    } else if (value.startsWith("example:")) {
      void loadExample(value.slice(8));
    }
  };

  const updateScenario = (patch: Partial<Scenario>) => {
    setScenario((previous) => ({ ...previous, ...patch }));
    setNotice(null);
  };

  const addInjection = () => {
    if (!architecture) return;
    const target = architecture.nodes[0]?.id ?? "*";
    const chain =
      injectionKind === "cascading" ? architecture.nodes.slice(0, 2).map((node) => node.id) : [];
    const injection = makeInjection(injectionKind, target, scenario.injections.length, chain);
    updateScenario({ injections: [...scenario.injections, injection] });
  };

  const updateInjection = (index: number, patch: Partial<Injection>) => {
    updateScenario({
      injections: scenario.injections.map((injection, position) =>
        position === index ? { ...injection, ...patch } : injection,
      ),
    });
  };

  const removeInjection = (index: number) => {
    updateScenario({ injections: scenario.injections.filter((_, position) => position !== index) });
  };

  const clearInjections = () => updateScenario({ injections: [] });

  const run = async () => {
    if (!architecture) {
      setNotice({ tone: "red", title: "No architecture selected" });
      return;
    }
    if (!validation?.valid) {
      setNotice({
        tone: "red",
        title: "Architecture is not runnable",
        body: validation?.errors[0]?.message,
      });
      return;
    }
    if (scenario.warmup_requests >= scenario.requests) {
      setNotice({
        tone: "red",
        title: "Warmup must be smaller than requests",
        body: "The engine excludes warmup requests from measured metrics.",
      });
      return;
    }
    const cascadingMissing = scenario.injections.some(
      (injection) => injection.kind === "cascading" && injection.chain.length < 2,
    );
    if (cascadingMissing) {
      setNotice({
        tone: "red",
        title: "Cascading injection needs a chain",
        body: "Select at least two component ids in the chain field.",
      });
      return;
    }

    setSubmitting(true);
    setRunError(null);
    setWarnings([]);
    setCreated(null);
    setActiveId(null);
    setNotice(null);
    try {
      const payload: SimulationCreatePayload = {
        scenario,
        name: scenario.name,
        ...(source.startsWith("arch:")
          ? { architecture_id: architecture.id }
          : { architecture: payloadOf(architecture) }),
      };
      const response = await api.simulations.create(payload);
      setCreated(response.simulation);
      setWarnings(response.warnings);
      setActiveId(response.simulation.id);
      setNotice({
        tone: "cyan",
        title: "Simulation queued",
        body: `seed ${scenario.seed} · ${scenario.requests} requests · ${scenario.injections.length} injections`,
      });
    } catch (error) {
      setRunError(error);
    } finally {
      setSubmitting(false);
    }
  };

  const timelineEnd = Math.max(
    scenario.duration_s,
    ...scenario.injections.map((injection) => injection.start_s + injection.duration_s + injection.recovery_s),
    1,
  );

  return (
    <div>
      <PageHeader
        eyebrow="Lab / Failure Injection"
        title="Failure Injection Lab"
        description="Choose an architecture, define the load profile, and inject time-bounded faults. The scheduler runs the graph as a discrete-event simulation; every outcome is reproducible from the seed."
        meta={
          <>
            <SimulatedBadge />
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
              seed-reproducible · deterministic scheduler
            </span>
            {architecture && (
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                {architecture.nodes.length} components
              </span>
            )}
          </>
        }
        actions={
          <Button variant="primary" size="lg" onClick={() => void run()} disabled={submitting || !architecture}>
            {submitting ? <RefreshCw size={14} className="animate-spin" /> : <CirclePlay size={14} />}
            {submitting ? "Submitting…" : "Run simulation"}
          </Button>
        }
      />

      {notice && (
        <Banner tone={notice.tone} title={notice.title} className="mb-3">
          {notice.body}
        </Banner>
      )}
      {Boolean(runError) && (
        <ErrorBlock error={runError} onRetry={() => setRunError(null)} title="Simulation failed to start" className="mb-3" />
      )}
      {warnings.length > 0 && (
        <Banner tone="amber" title={`${warnings.length} validation warning${warnings.length === 1 ? "" : "s"}`} className="mb-3">
          <ul className="space-y-1">
            {warnings.slice(0, 4).map((warning, index) => (
              <li key={index}>
                <span className="font-mono text-[9px] uppercase tracking-[0.08em]">{warning.code}</span> —{" "}
                {warning.message}
              </li>
            ))}
          </ul>
        </Banner>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Panel
            title="Experiment setup"
            eyebrow="Architecture & load"
            subtitle="Saved architectures are referenced by id. Shipped examples are submitted inline with their original scenario."
          >
            <div className="grid gap-3 lg:grid-cols-2">
              <Field label="Architecture source" hint="Saved graphs or executable reference scenarios.">
                <Select value={source} onChange={(event) => handleSourceChange(event.target.value)}>
                  <option value="" disabled>
                    Select architecture…
                  </option>
                  <optgroup label="Saved architectures">
                    {(list.data?.items ?? []).map((item) => (
                      <option key={item.id} value={`arch:${item.id}`}>
                        {item.name} ({item.node_count} nodes)
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Shipped examples">
                    {(examples.data?.scenarios ?? []).map((bundle) => (
                      <option key={bundle.key} value={`example:${bundle.key}`}>
                        {bundle.name}
                      </option>
                    ))}
                  </optgroup>
                </Select>
              </Field>
              <Field label="Experiment name">
                <Input value={scenario.name} onChange={(event) => updateScenario({ name: event.target.value })} />
              </Field>
              <Field label="Description" className="lg:col-span-2">
                <Input
                  value={scenario.description}
                  onChange={(event) => updateScenario({ description: event.target.value })}
                />
              </Field>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Field label="Seed" hint="Same seed + config = same run.">
                <div className="flex gap-1.5">
                  <Input
                    type="number"
                    min={0}
                    value={scenario.seed}
                    onChange={(event) => updateScenario({ seed: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
                    className="font-mono"
                  />
                  <Button
                    size="md"
                    variant="subtle"
                    aria-label="Randomize seed"
                    onClick={() => updateScenario({ seed: Math.floor(Math.random() * 2 ** 31) })}
                  >
                    <Dices size={13} />
                  </Button>
                </div>
              </Field>
              <Field label="Requests">
                <Input
                  type="number"
                  min={1}
                  max={20_000}
                  value={scenario.requests}
                  onChange={(event) => updateScenario({ requests: Math.max(1, Math.floor(Number(event.target.value) || 1)) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Arrival rate (req/s)">
                <Input
                  type="number"
                  min={0.1}
                  step={0.5}
                  value={scenario.arrival_rate_rps}
                  onChange={(event) =>
                    updateScenario({ arrival_rate_rps: Math.max(0.1, Number(event.target.value) || 0.1) })
                  }
                  className="font-mono"
                />
              </Field>
              <Field label="Duration (s)">
                <Input
                  type="number"
                  min={1}
                  step={1}
                  value={scenario.duration_s}
                  onChange={(event) => updateScenario({ duration_s: Math.max(1, Number(event.target.value) || 1) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Request timeout (ms)">
                <Input
                  type="number"
                  min={100}
                  step={500}
                  value={scenario.request_timeout_ms}
                  onChange={(event) =>
                    updateScenario({ request_timeout_ms: Math.max(100, Number(event.target.value) || 100) })
                  }
                  className="font-mono"
                />
              </Field>
              <Field label="Warmup requests">
                <Input
                  type="number"
                  min={0}
                  value={scenario.warmup_requests}
                  onChange={(event) =>
                    updateScenario({ warmup_requests: Math.max(0, Math.floor(Number(event.target.value) || 0)) })
                  }
                  className="font-mono"
                />
              </Field>
              <Field label="Query working set">
                <Input
                  type="number"
                  min={1}
                  value={scenario.query_working_set}
                  onChange={(event) =>
                    updateScenario({ query_working_set: Math.max(1, Math.floor(Number(event.target.value) || 1)) })
                  }
                  className="font-mono"
                />
              </Field>
              <div className="flex items-end">
                <div className="w-full rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-1.5">
                  <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">estimated load</div>
                  <div className="mono text-xs text-ink">
                    {num(Math.round(scenario.arrival_rate_rps * scenario.duration_s))} arrivals
                  </div>
                </div>
              </div>
            </div>
          </Panel>

          <Panel
            title="Injection plan"
            eyebrow={`${scenario.injections.length} active fault${scenario.injections.length === 1 ? "" : "s"}`}
            subtitle="Each injection is applied only inside its start/duration window, with optional step or linear recovery."
            actions={
              <>
                <Select
                  value={injectionKind}
                  onChange={(event) => setInjectionKind(event.target.value as Injection["kind"])}
                  className="h-7 w-[168px] text-[11px]"
                >
                  {INJECTION_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {INJECTION_META[kind].label}
                    </option>
                  ))}
                </Select>
                <Button size="sm" variant="secondary" onClick={addInjection} disabled={!architecture}>
                  <Plus size={12} /> Add
                </Button>
                {scenario.injections.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={clearInjections}>
                    <RotateCcw size={12} /> Baseline
                  </Button>
                )}
              </>
            }
            flush
          >
            {scenario.injections.length === 0 ? (
              <EmptyState
                icon={<FlaskConical size={18} />}
                title="Baseline run"
                description="No faults injected. This measures the architecture's configured availability, queueing, and latency without perturbations."
                action={
                  <Button size="sm" variant="secondary" onClick={addInjection} disabled={!architecture}>
                    <Plus size={12} /> Add the first injection
                  </Button>
                }
              />
            ) : (
              <div className="divide-y divide-line/70">
                {scenario.injections.map((injection, index) => {
                  const meta = INJECTION_META[injection.kind];
                  return (
                    <div key={injection.id ?? index} className="p-3">
                      <div className="flex flex-wrap items-start gap-2">
                        <span
                          className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border"
                          style={{
                            color: meta.accent,
                            borderColor: `${meta.accent}44`,
                            backgroundColor: `${meta.accent}10`,
                          }}
                        >
                          <Zap size={12} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="grid gap-2 sm:grid-cols-[170px_minmax(0,1fr)_minmax(0,1fr)]">
                            <Field label="Kind">
                              <Select
                                value={injection.kind}
                                onChange={(event) => {
                                  const kind = event.target.value as Injection["kind"];
                                  updateInjection(index, {
                                    kind,
                                    severity: INJECTION_META[kind].defaultSeverity,
                                    label: INJECTION_META[kind].label,
                                    chain:
                                      kind === "cascading" && injection.chain.length < 2
                                        ? (architecture?.nodes.slice(0, 2).map((node) => node.id) ?? [])
                                        : injection.chain,
                                  });
                                }}
                              >
                                {INJECTION_KINDS.map((kind) => (
                                  <option key={kind} value={kind}>
                                    {INJECTION_META[kind].label}
                                  </option>
                                ))}
                              </Select>
                            </Field>
                            <Field label="Target">
                              <Select
                                value={injection.target}
                                onChange={(event) => updateInjection(index, { target: event.target.value })}
                              >
                                {architecture
                                  ? injectionTargets(architecture).map((target) => (
                                      <option key={target.value} value={target.value}>
                                        {target.label}
                                      </option>
                                    ))
                                  : null}
                              </Select>
                            </Field>
                            <Field label="Label">
                              <Input
                                value={injection.label ?? ""}
                                onChange={(event) => updateInjection(index, { label: event.target.value })}
                              />
                            </Field>
                          </div>

                          <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <RangeField
                              label="Severity"
                              value={injection.severity}
                              min={0.05}
                              max={1}
                              step={0.05}
                              onChange={(value) => updateInjection(index, { severity: value })}
                              format={(value) => `${Math.round(value * 100)}%`}
                            />
                            <RangeField
                              label="Probability"
                              value={injection.probability}
                              min={0.05}
                              max={1}
                              step={0.05}
                              onChange={(value) => updateInjection(index, { probability: value })}
                              format={(value) => `${Math.round(value * 100)}%`}
                            />
                            <Field label="Start (s)">
                              <Input
                                type="number"
                                min={0}
                                step={0.5}
                                value={injection.start_s}
                                onChange={(event) =>
                                  updateInjection(index, { start_s: Math.max(0, Number(event.target.value) || 0) })
                                }
                                className="font-mono"
                              />
                            </Field>
                            <Field label="Duration (s)">
                              <Input
                                type="number"
                                min={0.1}
                                step={0.5}
                                value={injection.duration_s}
                                onChange={(event) =>
                                  updateInjection(index, { duration_s: Math.max(0.1, Number(event.target.value) || 0.1) })
                                }
                                className="font-mono"
                              />
                            </Field>
                          </div>

                          <div className="mt-2 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                            <Field label="Recovery curve">
                              <Select
                                value={injection.recovery}
                                onChange={(event) =>
                                  updateInjection(index, {
                                    recovery: event.target.value as Injection["recovery"],
                                  })
                                }
                              >
                                <option value="step">Step (instant)</option>
                                <option value="linear">Linear ramp</option>
                              </Select>
                            </Field>
                            <Field label="Recovery (s)">
                              <Input
                                type="number"
                                min={0}
                                step={0.5}
                                value={injection.recovery_s}
                                onChange={(event) =>
                                  updateInjection(index, { recovery_s: Math.max(0, Number(event.target.value) || 0) })
                                }
                                className="font-mono"
                              />
                            </Field>
                            <div className="flex items-end pb-0.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => removeInjection(index)}
                                aria-label="Remove injection"
                              >
                                <Trash2 size={12} />
                              </Button>
                            </div>
                          </div>

                          {injection.kind === "cascading" && (
                            <Field
                              label="Cascade chain"
                              hint="Ordered component ids, comma separated. The engine fails them one by one with the stagger below."
                              className="mt-2"
                            >
                              <div className="flex gap-2">
                                <Input
                                  value={injection.chain.join(", ")}
                                  onChange={(event) =>
                                    updateInjection(index, {
                                      chain: event.target.value
                                        .split(",")
                                        .map((value) => value.trim())
                                        .filter(Boolean),
                                    })
                                  }
                                  className="font-mono"
                                />
                                <div className="w-24">
                                  <Input
                                    type="number"
                                    min={0}
                                    step={0.1}
                                    value={injection.stagger_s}
                                    onChange={(event) =>
                                      updateInjection(index, {
                                        stagger_s: Math.max(0, Number(event.target.value) || 0),
                                      })
                                    }
                                    className="font-mono"
                                    aria-label="Stagger seconds"
                                  />
                                </div>
                              </div>
                            </Field>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>

          <Panel title="Injection timeline" eyebrow={`0 → ${seconds(timelineEnd, 0)}`} flush>
            <div className="p-4">
              {scenario.injections.length ? (
                <div className="space-y-2">
                  {scenario.injections.map((injection, index) => {
                    const meta = INJECTION_META[injection.kind];
                    const left = (injection.start_s / timelineEnd) * 100;
                    const width = (injection.duration_s / timelineEnd) * 100;
                    const recoveryWidth = (injection.recovery_s / timelineEnd) * 100;
                    return (
                      <div key={injection.id ?? index} className="flex items-center gap-2">
                        <span className="w-28 shrink-0 truncate font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                          {meta.label}
                        </span>
                        <div className="relative h-4 flex-1 overflow-hidden rounded-[1px] bg-white/[0.04]">
                          <div
                            className="absolute inset-y-0 border-l"
                            style={{
                              left: `${left}%`,
                              width: `${Math.max(width, 0.6)}%`,
                              backgroundColor: `${meta.accent}55`,
                              borderColor: meta.accent,
                            }}
                            title={`${injection.start_s}s → ${injection.start_s + injection.duration_s}s`}
                          />
                          {injection.recovery_s > 0 && (
                            <div
                              className="absolute inset-y-0"
                              style={{
                                left: `${left + width}%`,
                                width: `${recoveryWidth}%`,
                                background: `repeating-linear-gradient(135deg, ${meta.accent}33, ${meta.accent}33 2px, transparent 2px, transparent 4px)`,
                              }}
                            />
                          )}
                        </div>
                        <span className="w-20 shrink-0 text-right font-mono text-[9px] text-faint">
                          {injection.start_s}s +{injection.duration_s}s
                        </span>
                      </div>
                    );
                  })}
                  <div className="flex justify-between border-t border-line pt-1 font-mono text-[8.5px] text-faint">
                    <span>t=0</span>
                    <span>{seconds(timelineEnd / 2, 0)}</span>
                    <span>t={seconds(timelineEnd, 0)}</span>
                  </div>
                </div>
              ) : (
                <div className="py-3 text-center font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                  no injections · baseline measurement
                </div>
              )}
            </div>
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel
            title="Architecture"
            eyebrow={exampleKey ? "Shipped example" : "Saved graph"}
            actions={
              architecture ? (
                <Badge tone={validation?.valid ? "green" : "red"} dot>
                  {validation?.valid ? "runnable" : `${validation?.errors.length ?? 0} errors`}
                </Badge>
              ) : null
            }
            flush
          >
            {sourceLoading ? (
              <div className="p-4">
                <LoadingBlock rows={3} label="Loading architecture" />
              </div>
            ) : sourceError ? (
              <ErrorBlock error={sourceError} onRetry={() => setSourceError(null)} className="m-3" />
            ) : architecture ? (
              <>
                <div className="border-b border-line px-3 py-2">
                  <div className="truncate text-xs text-ink">{architecture.name}</div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                    {architecture.nodes.length} components · {architecture.edges.length} edges ·{" "}
                    {validation?.stats.failure_domains?.length ?? 0} domains
                  </div>
                </div>
                <div className="h-[250px]">
                  <ArchitectureCanvas
                    architecture={architecture}
                    criticalPath={validation?.stats.critical_path ?? []}
                    readOnly
                    fitView
                    className="h-full"
                  />
                </div>
                <div className="border-t border-line px-3 py-2">
                  <LinkButton
                    href={
                      source.startsWith("arch:")
                        ? `/studio?id=${architecture.id}`
                        : `/studio?example=${exampleKey ?? ""}`
                    }
                    variant="subtle"
                    size="sm"
                    className="w-full"
                  >
                    Open in studio
                  </LinkButton>
                </div>
              </>
            ) : (
              <EmptyState
                icon={<FlaskConical size={18} />}
                title="Choose an architecture"
                description="Saved architectures and shipped examples appear in the source selector."
              />
            )}
          </Panel>

          <Panel
            title="Run"
            eyebrow={simulation ? `simulation ${shortId(simulation.id)}` : "not started"}
            actions={
              simulation ? (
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
              ) : null
            }
          >
            {!simulation && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2">
                    <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">requests</div>
                    <div className="mono text-sm text-ink">{num(scenario.requests)}</div>
                  </div>
                  <div className="rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2">
                    <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">injections</div>
                    <div className="mono text-sm text-ink">{scenario.injections.length}</div>
                  </div>
                  <div className="rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2">
                    <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">seed</div>
                    <div className="mono text-sm text-ink">{scenario.seed}</div>
                  </div>
                  <div className="rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2">
                    <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">window</div>
                    <div className="mono text-sm text-ink">{seconds(scenario.duration_s, 0)}</div>
                  </div>
                </div>
                <Button variant="primary" className="w-full" onClick={() => void run()} disabled={submitting || !architecture}>
                  <CirclePlay size={14} /> {submitting ? "Submitting…" : "Run simulation"}
                </Button>
                <p className="text-[10px] leading-4 text-faint">
                  Results are persisted and appear in the Observatory. The same seed, load profile,
                  and injection list reproduce the same event timeline.
                </p>
              </div>
            )}

            {simulation && (
              <div className="space-y-3">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
                  <span>{simulation.name || scenario.name}</span>
                  <span>{Math.round((simulation.progress ?? 0) * 100)}%</span>
                </div>
                <ProgressBar
                  value={running ? simulation.progress || 0.05 : simulation.status === "completed" ? 1 : 0}
                  tone={failed ? "red" : completed ? "green" : "cyan"}
                />
                <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                  <span>queued {dateTime(simulation.created_at)}</span>
                  {simulation.completed_at && <span>done {dateTime(simulation.completed_at)}</span>}
                </div>

                {failed && (
                  <Banner tone="red" title="Simulation failed">
                    {simulation.error ?? "The engine rejected this configuration."}
                  </Banner>
                )}

                {completed && result && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <Stat
                        label="Success rate"
                        value={pct(result.summary.success_rate, 1)}
                        sub={`${num(result.summary.succeeded)} / ${num(result.summary.requests_measured)} measured`}
                        tone={result.summary.success_rate >= 0.95 ? "green" : result.summary.success_rate >= 0.8 ? "amber" : "red"}
                      />
                      <Stat
                        label="Resilience"
                        value={result.summary.resilience_score.toFixed(1)}
                        sub="0–100 measured"
                        tone="accent"
                      />
                      <Stat label="p95 latency" value={ms(result.summary.latency_p95_ms)} sub="measured" />
                      <Stat
                        label="Recovery"
                        value={ms(result.summary.recovery_time_ms)}
                        sub={result.summary.recovery_time_ms === null ? "no recovery observed" : "after final injection"}
                        tone={result.summary.recovery_time_ms === null ? "red" : "cyan"}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <LinkButton href={`/observatory/${simulation.id}`} variant="primary" size="sm">
                        Open observatory
                      </LinkButton>
                      <LinkButton href={`/reports/${simulation.id}`} variant="secondary" size="sm">
                        View report
                      </LinkButton>
                      <Button variant="subtle" size="sm" onClick={() => void run()}>
                        <RefreshCw size={11} /> Re-run
                      </Button>
                    </div>
                    {result.summary.failed_components.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {result.summary.failed_components.map((component) => (
                          <Badge key={component} tone="red">
                            {component}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {result.timeline && result.timeline.length > 0 && (
                      <div className="rounded-[2px] border border-line bg-[#0a0c0f] p-2.5">
                        <div className="mb-1 flex items-center justify-between font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
                          <span>event tail</span>
                          <span>{num(result.event_count ?? result.timeline.length)} events</span>
                        </div>
                        <div className="space-y-1">
                          {result.timeline.slice(-4).map((event) => (
                            <div key={event.seq} className="flex gap-2 font-mono text-[9px] leading-4">
                              <span className="shrink-0 text-faint">{event.t.toFixed(1)}s</span>
                              <span
                                className={cn(
                                  "shrink-0 uppercase",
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
                              <span className="truncate text-muted">{event.message}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {running && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.08em] text-cyan">
                      <Clock size={12} className="animate-pulse" /> engine executing
                    </div>
                    <p className="text-[10px] leading-4 text-faint">
                      The scheduler advances the event heap through {num(scenario.requests)} requests.
                      Progress is persisted, so you can leave this page and return.
                    </p>
                  </div>
                )}

                {Boolean(poll.error) && <ErrorBlock error={poll.error} onRetry={poll.refresh} title="Polling error" />}
              </div>
            )}
          </Panel>

          <Panel title="Reproducibility" eyebrow="Same inputs, same timeline">
            <div className="space-y-2 font-mono text-[10px] leading-4 text-muted">
              <div className="flex justify-between gap-2">
                <span className="text-faint">seed</span>
                <span className="text-ink">{scenario.seed}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-faint">engine</span>
                <span className="text-right text-ink">discrete-event · per-attempt RNG</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-faint">data</span>
                <span className="text-right text-amber">simulated</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-faint">request timeout</span>
                <span className="text-ink">{ms(scenario.request_timeout_ms)}</span>
              </div>
            </div>
            <p className="mt-2 border-t border-line pt-2 text-[10px] leading-4 text-faint">
              Warmup requests are executed but excluded from measured metrics. Recovery time is
              measured from the final injection end to the first successful request afterwards.
            </p>
          </Panel>

          {validation && !validation.valid && (
            <Banner tone="red" title="Architecture not runnable">
              {validation.errors[0]?.message}
            </Banner>
          )}
          {validation && validation.valid && validation.warnings.length > 0 && (
            <Banner tone="amber" title={`${validation.warnings.length} architecture warning${validation.warnings.length === 1 ? "" : "s"}`}>
              {validation.warnings[0]?.message}
            </Banner>
          )}
        </div>
      </div>
    </div>
  );
}

export default function LabPage() {
  return (
    <Suspense
      fallback={
        <div className="p-6">
          <LoadingBlock rows={5} label="Loading failure injection lab" />
        </div>
      }
    >
      <LabClient />
    </Suspense>
  );
}
