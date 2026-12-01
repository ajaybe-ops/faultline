"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  FlaskConical,
  Gauge,
  RefreshCw,
  Telescope,
} from "lucide-react";

import {
  Badge,
  Button,
  EmptyState,
  ErrorBlock,
  LinkButton,
  LoadingBlock,
  PageHeader,
  Panel,
  SimulatedBadge,
  Stat,
  Tabs,
} from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, ms, num, pct, relativeTime } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import type { SimulationListItem } from "@/lib/types";

type Filter = "all" | "completed" | "running" | "failed" | "queued";

export default function ObservatoryPage() {
  const simulations = useAsync(() => api.simulations.list({ limit: 100 }), []);
  const [filter, setFilter] = useState<Filter>("all");

  const items = useMemo(() => simulations.data?.items ?? [], [simulations.data]);
  const filtered = useMemo(
    () => (filter === "all" ? items : items.filter((item) => item.status === filter)),
    [items, filter],
  );

  const counts = useMemo(() => {
    const base: Record<Filter, number> = {
      all: items.length,
      completed: 0,
      running: 0,
      failed: 0,
      queued: 0,
    };
    for (const item of items) {
      base[item.status] += 1;
    }
    return base;
  }, [items]);

  const completed = items.filter((item) => item.status === "completed" && item.summary);
  const meanSuccess =
    completed.length > 0
      ? completed.reduce((sum, item) => sum + (item.summary?.success_rate ?? 0), 0) / completed.length
      : null;
  const meanScore =
    completed.length > 0
      ? completed.reduce((sum, item) => sum + (item.summary?.resilience_score ?? 0), 0) / completed.length
      : null;
  const withFailures = completed.filter((item) => (item.summary?.failed ?? 0) > 0).length;

  return (
    <div>
      <PageHeader
        eyebrow="Observatory / Runs"
        title="Failure Observatory"
        description="Every persisted simulation, its measured outcome, and its causal evidence. Open a run to inspect the event timeline, component behaviour, failure chains, recovery, and recommendations."
        meta={
          <>
            <SimulatedBadge />
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
              {num(simulations.data?.total ?? items.length)} persisted runs
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
              source: deterministic engine
            </span>
          </>
        }
        actions={
          <>
            <Button variant="subtle" size="md" onClick={simulations.reload} disabled={simulations.loading}>
              <RefreshCw size={13} className={simulations.loading ? "animate-spin" : undefined} /> Refresh
            </Button>
            <LinkButton href="/lab" variant="primary">
              <FlaskConical size={13} /> New experiment
            </LinkButton>
          </>
        }
      />

      {Boolean(simulations.error) && (
        <ErrorBlock error={simulations.error} onRetry={simulations.reload} title="Cannot load simulations" className="mb-3" />
      )}

      <div className="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Completed runs"
          value={num(completed.length)}
          sub={`${num(counts.running)} running · ${num(counts.failed)} failed`}
          tone="cyan"
          icon={<Telescope size={14} />}
        />
        <Stat
          label="Mean success rate"
          value={meanSuccess === null ? "—" : pct(meanSuccess, 1)}
          sub="measured request cohort"
          tone={meanSuccess !== null && meanSuccess >= 0.95 ? "green" : "amber"}
        />
        <Stat
          label="Mean resilience"
          value={meanScore === null ? "—" : meanScore.toFixed(1)}
          sub="0–100 measured"
          tone="accent"
          icon={<Gauge size={14} />}
        />
        <Stat
          label="Runs with failures"
          value={num(withFailures)}
          sub="of completed runs"
          tone={withFailures > 0 ? "red" : "green"}
        />
      </div>

      <Panel
        title="Run log"
        eyebrow={`${filtered.length} shown`}
        actions={<Tabs items={(Object.keys(counts) as Filter[]).map((key) => ({ id: key, label: key, count: counts[key] }))} value={filter} onChange={setFilter} />}
        flush
      >
        {simulations.loading && !simulations.data && (
          <div className="p-4">
            <LoadingBlock rows={5} label="Loading simulations" />
          </div>
        )}
        {!simulations.loading && !filtered.length && (
          <EmptyState
            icon={<Telescope size={18} />}
            title={filter === "all" ? "No simulations yet" : `No ${filter} simulations`}
            description={
              filter === "all"
                ? "Run an experiment in the Failure Injection Lab. Results are persisted and reproducible from the seed."
                : "Switch the filter or run a new experiment."
            }
            action={
              <LinkButton href="/lab" variant="primary" size="sm">
                <FlaskConical size={12} /> Open the lab
              </LinkButton>
            }
          />
        )}
        {filtered.length > 0 && (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Experiment</th>
                  <th>Architecture</th>
                  <th className="text-right">Seed</th>
                  <th className="text-right">Success</th>
                  <th className="text-right">p95</th>
                  <th className="text-right">Score</th>
                  <th className="text-right">Recovery</th>
                  <th>Failed components</th>
                  <th className="text-right">Created</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((item: SimulationListItem) => (
                  <tr key={item.id} className="group">
                    <td>
                      <Badge
                        tone={
                          item.status === "completed"
                            ? "green"
                            : item.status === "failed"
                              ? "red"
                              : item.status === "running"
                                ? "cyan"
                                : "amber"
                        }
                        dot
                      >
                        {item.status}
                      </Badge>
                    </td>
                    <td>
                      <Link href={`/observatory/${item.id}`} className="block max-w-[280px] truncate text-xs text-ink group-hover:text-accent">
                        {item.name}
                      </Link>
                      <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                        {item.id}
                      </span>
                    </td>
                    <td className="max-w-[200px] truncate text-[11px] text-muted">{item.architecture_name}</td>
                    <td className="mono text-right text-[11px] text-muted">{item.seed ?? "—"}</td>
                    <td className="text-right">
                      <span
                        className={
                          (item.summary?.success_rate ?? 0) >= 0.95
                            ? "mono text-green"
                            : (item.summary?.success_rate ?? 0) >= 0.8
                              ? "mono text-amber"
                              : item.summary
                                ? "mono text-red"
                                : "mono text-faint"
                        }
                      >
                        {pct(item.summary?.success_rate, 1)}
                      </span>
                    </td>
                    <td className="mono text-right text-[11px] text-muted">{ms(item.summary?.latency_p95_ms)}</td>
                    <td className="mono text-right text-[11px] text-ink">
                      {item.summary?.resilience_score?.toFixed(1) ?? "—"}
                    </td>
                    <td className="mono text-right text-[11px] text-muted">{ms(item.summary?.recovery_time_ms)}</td>
                    <td>
                      {item.failed_components.length ? (
                        <div className="flex flex-wrap gap-1">
                          {item.failed_components.slice(0, 3).map((component) => (
                            <Badge key={component} tone="red">
                              {component}
                            </Badge>
                          ))}
                          {item.failed_components.length > 3 && (
                            <Badge tone="neutral">+{item.failed_components.length - 3}</Badge>
                          )}
                        </div>
                      ) : (
                        <Badge tone={item.status === "completed" ? "green" : "neutral"}>none</Badge>
                      )}
                    </td>
                    <td className="text-right font-mono text-[10px] text-faint">
                      <div>{relativeTime(item.created_at)}</div>
                      <div className="text-[9px]">{dateTime(item.created_at)}</div>
                    </td>
                    <td className="text-right">
                      <Link href={`/observatory/${item.id}`} className="inline-flex text-faint group-hover:text-accent">
                        <ArrowRight size={13} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
