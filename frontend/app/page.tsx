"use client";

import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Clock,
  FlaskConical,
  Gauge,
  Radio,
  ServerCrash,
  ShieldAlert,
  Workflow,
} from "lucide-react";

import { ActivityChart } from "@/components/charts";
import {
  Badge,
  Banner,
  ErrorBlock,
  LinkButton,
  LoadingBlock,
  Meter,
  PageHeader,
  Panel,
  SimulatedBadge,
  Stat,
  StatusBadge,
} from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, ms, num, pct, relativeTime } from "@/lib/format";
import { useAsync } from "@/lib/hooks";

export default function CommandCenterPage() {
  const overview = useAsync(() => api.overview(), []);
  const examples = useAsync(() => api.examples(), []);

  const data = overview.data;
  const totals = data?.totals;
  const score = totals?.resilience_score ?? null;
  const scoreTone = score === null ? "neutral" : score >= 85 ? "green" : score >= 60 ? "amber" : "red";

  return (
    <div>
      <PageHeader
        eyebrow="Operations / Command Center"
        title="System resilience overview"
        description="Every number below is aggregated from persisted simulation runs of the deterministic FAULTLINE engine. This is a model of your architecture, not production telemetry."
        meta={
          <>
            <SimulatedBadge />
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
              generated {data ? dateTime(data.generated_at) : "—"}
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
              {totals ? `${num(totals.simulations)} persisted runs` : "loading runs"}
            </span>
          </>
        }
        actions={
          <>
            <LinkButton href="/studio" variant="secondary">
              <Workflow size={13} /> Build architecture
            </LinkButton>
            <LinkButton href="/lab" variant="primary">
              <FlaskConical size={13} /> Run experiment
            </LinkButton>
          </>
        }
      />

      {Boolean(overview.error) && (
        <ErrorBlock
          error={overview.error}
          onRetry={overview.reload}
          title="Cannot load the Command Center"
          className="mb-4"
        />
      )}

      {overview.loading && !data && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-[92px] animate-pulse rounded-[3px] border border-line bg-white/[0.025]" />
          ))}
        </div>
      )}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
            <Stat
              label="Mean resilience"
              value={score === null ? "—" : score.toFixed(1)}
              sub="0–100 · measured outcomes"
              tone={scoreTone}
              icon={<Gauge size={14} />}
            />
            <Stat
              label="Recovery success"
              value={totals?.recovery_success_rate === null ? "—" : pct(totals?.recovery_success_rate, 0)}
              sub="failed runs that recovered"
              tone="cyan"
              icon={<Radio size={14} />}
            />
            <Stat
              label="Requests simulated"
              value={num(totals?.requests_simulated)}
              sub="across recent completed runs"
              icon={<Activity size={14} />}
            />
            <Stat
              label="Failures observed"
              value={num(totals?.failures_observed)}
              sub="request-level failures"
              tone={(totals?.failures_observed ?? 0) > 0 ? "red" : "green"}
              icon={<ServerCrash size={14} />}
            />
            <Stat
              label="Failed components"
              value={num(totals?.failed_components)}
              sub="in the latest experiment"
              tone={(totals?.failed_components ?? 0) > 0 ? "red" : "green"}
              icon={<ShieldAlert size={14} />}
            />
            <Stat
              label="Active experiments"
              value={num(totals?.active_experiments)}
              sub={`${num(totals?.architectures)} architectures stored`}
              tone="accent"
              icon={<Clock size={14} />}
            />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
            <div className="space-y-4">
              <Panel
                title="Failure activity"
                eyebrow="Last 24 completed runs"
                subtitle="Bars are completed simulations per day; the line is the measured success rate of those runs."
                actions={<Badge tone="neutral">{data.activity.length} days</Badge>}
              >
                <ActivityChart data={data.activity} />
                <div className="mt-2 flex flex-wrap items-center gap-4 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 bg-cyan" /> simulations
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-px w-4 bg-accent" /> success rate
                  </span>
                </div>
              </Panel>

              <Panel
                title="System health matrix"
                eyebrow="Component status across runs"
                subtitle="Status is computed from each run's node summary. A component observed as failed or isolated in any run is listed first."
                flush
              >
                {data.system_health.length ? (
                  <div className="divide-y divide-line/70">
                    {data.system_health.slice(0, 12).map((row) => {
                      const total = Math.max(1, row.observed_in);
                      const failedShare = (row.failed + row.isolated) / total;
                      return (
                        <div key={row.node_id} className="flex items-center gap-3 px-4 py-2.5">
                          <div className="w-40 min-w-0">
                            <div className="truncate text-xs text-ink">{row.label}</div>
                            <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                              {row.node_id} · {row.observed_in} runs
                            </div>
                          </div>
                          <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-white/[0.05]">
                            <span className="bg-green" style={{ width: `${(row.healthy / total) * 100}%` }} />
                            <span className="bg-cyan" style={{ width: `${(row.recovering / total) * 100}%` }} />
                            <span className="bg-amber" style={{ width: `${(row.degraded / total) * 100}%` }} />
                            <span className="bg-red" style={{ width: `${(row.failed / total) * 100}%` }} />
                            <span className="bg-[#ff8791]" style={{ width: `${(row.isolated / total) * 100}%` }} />
                          </div>
                          <div className="w-16 text-right font-mono text-[10px]">
                            <span className={failedShare > 0 ? "text-red" : "text-green"}>
                              {failedShare > 0 ? `${Math.round(failedShare * 100)}% fail` : "stable"}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="px-4 py-8 text-center text-xs text-muted">
                    No completed runs yet. Run an experiment to populate the matrix.
                  </div>
                )}
              </Panel>

              <Panel
                title="Recent experiments"
                eyebrow="Persisted simulation runs"
                actions={
                  <Link
                    href="/observatory"
                    className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-muted hover:text-accent"
                  >
                    Open observatory <ArrowRight size={11} />
                  </Link>
                }
                flush
              >
                {data.recent.length ? (
                  <div className="overflow-x-auto">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Experiment</th>
                          <th>Architecture</th>
                          <th className="text-right">Success</th>
                          <th className="text-right">p95</th>
                          <th className="text-right">Score</th>
                          <th className="text-right">Recovery</th>
                          <th>Failed</th>
                          <th className="text-right">When</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recent.map((run) => (
                          <tr key={run.id} className="group">
                            <td>
                              <Link href={`/observatory/${run.id}`} className="block max-w-[260px] truncate text-xs text-ink group-hover:text-accent">
                                {run.name}
                              </Link>
                              <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                                seed {run.seed ?? "—"}
                              </span>
                            </td>
                            <td className="max-w-[190px] truncate text-[11px] text-muted">{run.architecture_name}</td>
                            <td className="text-right">
                              <span
                                className={
                                  (run.success_rate ?? 0) >= 0.95
                                    ? "mono text-green"
                                    : (run.success_rate ?? 0) >= 0.8
                                      ? "mono text-amber"
                                      : "mono text-red"
                                }
                              >
                                {pct(run.success_rate, 1)}
                              </span>
                            </td>
                            <td className="mono text-right text-[11px] text-muted">{ms(run.p95_latency_ms)}</td>
                            <td className="mono text-right text-[11px] text-ink">
                              {run.resilience_score?.toFixed(1) ?? "—"}
                            </td>
                            <td className="mono text-right text-[11px] text-muted">{ms(run.recovery_time_ms)}</td>
                            <td>
                              {run.failed_components.length ? (
                                <Badge tone="red">{run.failed_components.length}</Badge>
                              ) : (
                                <Badge tone="green">0</Badge>
                              )}
                            </td>
                            <td className="text-right font-mono text-[10px] text-faint">{relativeTime(run.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="px-4 py-10 text-center text-xs text-muted">
                    No experiments yet.{" "}
                    <Link href="/lab" className="text-accent hover:underline">
                      Run the first one
                    </Link>
                    .
                  </div>
                )}
              </Panel>
            </div>

            <div className="space-y-4">
              <Panel
                title="Failure hotspots"
                eyebrow="Root-cause attribution"
                subtitle="Originated failures are failures first caused at a component; impacted failures propagated through it."
                flush
              >
                {data.hotspots.length ? (
                  <div className="divide-y divide-line/70">
                    {data.hotspots.map((hotspot, index) => {
                      const max = Math.max(...data.hotspots.map((h) => h.originated_failures), 1);
                      return (
                        <div key={hotspot.node_id} className="px-4 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="font-mono text-[9px] text-faint">{String(index + 1).padStart(2, "0")}</span>
                              <span className="truncate text-xs text-ink">{hotspot.label}</span>
                            </div>
                            <span className="mono text-[10px] text-red">{num(hotspot.originated_failures)}</span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-2">
                            <Meter value={hotspot.originated_failures / max} tone="red" height={3} className="flex-1" />
                            <span className="font-mono text-[9px] text-faint">
                              {hotspot.simulations} run{hotspot.simulations === 1 ? "" : "s"}
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-[9px] text-faint">
                            {num(hotspot.impacted_failures)} impacted
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="px-4 py-8 text-center text-xs text-muted">No failures attributed yet.</div>
                )}
              </Panel>

              <Panel title="Failed components" eyebrow="Latest completed run" flush>
                {data.failed_component_details.length ? (
                  <div className="divide-y divide-line/70">
                    {data.failed_component_details.map((component) => (
                      <Link
                        key={`${component.simulation_id}-${component.id}`}
                        href={`/observatory/${component.simulation_id}`}
                        className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-white/[0.025]"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs text-ink">{component.label}</div>
                          <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">{component.id}</div>
                        </div>
                        <StatusBadge status={component.status} />
                      </Link>
                    ))}
                  </div>
                ) : (
                  <div className="px-4 py-8 text-center text-xs text-muted">
                    The latest run reports no failed components.
                  </div>
                )}
              </Panel>

              <Panel
                title="Shipped scenarios"
                eyebrow="Executable reference cases"
                subtitle="Load a complete architecture and injection set into the lab."
                flush
              >
                {examples.loading && !examples.data ? (
                  <div className="p-4">
                    <LoadingBlock rows={2} label="Loading scenarios" />
                  </div>
                ) : (
                  <div className="divide-y divide-line/70">
                    {(examples.data?.scenarios ?? []).slice(0, 5).map((scenario) => (
                      <Link
                        key={scenario.key}
                        href={`/lab?example=${scenario.key}`}
                        className="group block px-4 py-2.5 hover:bg-white/[0.025]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs text-ink group-hover:text-accent">{scenario.name}</span>
                          <ArrowRight size={11} className="shrink-0 text-faint group-hover:text-accent" />
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {scenario.tags.slice(0, 3).map((tag) => (
                            <span key={tag} className="font-mono text-[8.5px] uppercase tracking-[0.08em] text-faint">
                              {tag}
                            </span>
                          ))}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </Panel>

              <Banner tone="neutral" title="Data provenance">
                {data.methodology.resilience_score}
                <div className="mt-1.5 font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                  {data.methodology.availability}
                </div>
              </Banner>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
