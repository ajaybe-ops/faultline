"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Download,
  FileJson,
  FileText,
  FlaskConical,
  Gauge,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";

import {
  Badge,
  Button,
  EmptyState,
  ErrorBlock,
  Input,
  LinkButton,
  LoadingBlock,
  PageHeader,
  Panel,
  SimulatedBadge,
  Stat,
} from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, ms, num, pct, shortId } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import type { ReportListItem } from "@/lib/types";

export default function ReportsPage() {
  const reports = useAsync(() => api.reports.list(100), []);
  const [search, setSearch] = useState("");

  const items = useMemo(() => reports.data?.items ?? [], [reports.data]);
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) =>
      [item.name, item.architecture_name, item.id, String(item.seed)]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [items, search]);

  const completed = items.filter((item) => item.success_rate !== null);
  const meanSuccess =
    completed.length > 0
      ? completed.reduce((sum, item) => sum + (item.success_rate ?? 0), 0) / completed.length
      : null;
  const meanScore =
    completed.length > 0
      ? completed.reduce((sum, item) => sum + (item.resilience_score ?? 0), 0) / completed.length
      : null;
  const withFailures = completed.filter((item) => item.failed_components.length > 0).length;

  return (
    <div>
      <PageHeader
        eyebrow="Reports / Evidence"
        title="Experiment Reports"
        description="Download the exact evidence produced by a simulation: configuration, injection plan, measured outcome, component behaviour, causal chain, recovery, recommendations, and reproducibility hashes. JSON is the canonical machine-readable form; Markdown is the human review form."
        meta={
          <>
            <SimulatedBadge />
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
              {num(reports.data?.total ?? items.length)} reports
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
              JSON · Markdown · print
            </span>
          </>
        }
        actions={
          <>
            <Button variant="subtle" size="md" onClick={reports.reload} disabled={reports.loading}>
              <RefreshCw size={13} className={reports.loading ? "animate-spin" : undefined} /> Refresh
            </Button>
            <LinkButton href="/lab" variant="primary">
              <FlaskConical size={13} /> Run experiment
            </LinkButton>
          </>
        }
      />

      {Boolean(reports.error) && (
        <ErrorBlock
          error={reports.error}
          onRetry={reports.reload}
          title="Cannot load reports"
          className="mb-3"
        />
      )}

      <div className="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Available reports"
          value={num(items.length)}
          sub="completed simulations only"
          tone="cyan"
          icon={<FileText size={14} />}
        />
        <Stat
          label="Mean success rate"
          value={meanSuccess === null ? "—" : pct(meanSuccess, 2)}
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
          label="Reports with failures"
          value={num(withFailures)}
          sub="of completed experiments"
          tone={withFailures > 0 ? "red" : "green"}
          icon={<ShieldAlert size={14} />}
        />
      </div>

      <Panel
        title="Report index"
        eyebrow={`${filtered.length} shown`}
        actions={
          <div className="relative">
            <Search
              size={12}
              className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-faint"
            />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter by experiment, architecture, seed…"
              className="h-7 w-[260px] pl-7 text-[11px]"
              aria-label="Filter reports"
            />
          </div>
        }
        flush
      >
        {reports.loading && !reports.data && (
          <div className="p-4">
            <LoadingBlock rows={5} label="Loading reports" />
          </div>
        )}

        {!reports.loading && !filtered.length && (
          <EmptyState
            icon={<FileText size={18} />}
            title={items.length ? "No reports match this filter" : "No reports yet"}
            description={
              items.length
                ? "Clear the filter or search for a different experiment."
                : "Reports are generated from completed simulations. Run an experiment in the Failure Injection Lab, then return here to export the evidence."
            }
            action={
              items.length ? (
                <Button variant="secondary" size="sm" onClick={() => setSearch("")}>
                  Clear filter
                </Button>
              ) : (
                <LinkButton href="/lab" variant="primary" size="sm">
                  <FlaskConical size={12} /> Open the lab
                </LinkButton>
              )
            }
          />
        )}

        {filtered.length > 0 && (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[1000px]">
              <thead>
                <tr>
                  <th>Experiment</th>
                  <th>Architecture</th>
                  <th className="text-right">Seed</th>
                  <th className="text-right">Success</th>
                  <th className="text-right">Resilience</th>
                  <th className="text-right">Recovery</th>
                  <th>Failed components</th>
                  <th>Created</th>
                  <th className="text-right">Export</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item: ReportListItem) => (
                  <tr key={item.id}>
                    <td>
                      <Link
                        href={`/reports/${item.id}`}
                        className="group inline-flex items-center gap-1.5 text-xs text-ink hover:text-accent"
                      >
                        <span className="max-w-[240px] truncate">{item.name}</span>
                        <ArrowUpRight
                          size={11}
                          className="shrink-0 text-faint group-hover:text-accent"
                        />
                      </Link>
                      <div className="mono mt-0.5 text-[9px] text-faint">{shortId(item.id, 12)}</div>
                    </td>
                    <td className="max-w-[180px] truncate text-[11px] text-muted">
                      {item.architecture_name}
                    </td>
                    <td className="mono text-right text-[11px] text-muted">{item.seed}</td>
                    <td className="mono text-right text-[11px] text-ink">
                      {item.success_rate === null ? "—" : pct(item.success_rate, 2)}
                    </td>
                    <td className="text-right">
                      <Badge
                        tone={
                          item.resilience_score === null
                            ? "neutral"
                            : item.resilience_score >= 85
                              ? "green"
                              : item.resilience_score >= 60
                                ? "amber"
                                : "red"
                        }
                      >
                        {item.resilience_score === null ? "—" : item.resilience_score.toFixed(1)}
                      </Badge>
                    </td>
                    <td className="mono text-right text-[11px] text-muted">
                      {ms(item.recovery_time_ms)}
                    </td>
                    <td>
                      {item.failed_components.length ? (
                        <div className="flex max-w-[220px] flex-wrap gap-1">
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
                        <Badge tone="green">none</Badge>
                      )}
                    </td>
                    <td className="mono whitespace-nowrap text-[10px] text-faint">
                      {dateTime(item.created_at)}
                    </td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        <a
                          href={api.reports.downloadUrl(item.id, "json")}
                          className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-line2 px-1.5 font-mono text-[9px] uppercase tracking-[0.08em] text-muted hover:border-accent/50 hover:text-accent"
                          title="Download JSON report"
                        >
                          <FileJson size={10} /> JSON
                        </a>
                        <a
                          href={api.reports.downloadUrl(item.id, "markdown")}
                          className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-line2 px-1.5 font-mono text-[9px] uppercase tracking-[0.08em] text-muted hover:border-accent/50 hover:text-accent"
                          title="Download Markdown report"
                        >
                          <Download size={10} /> MD
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Panel title="What is in a report" eyebrow="Contents">
          <ul className="space-y-2">
            {[
              ["Configuration", "Seed, request count, arrival process, timeouts, warmup, working set."],
              ["Injection plan", "Every fault, target, severity, window, and recovery curve."],
              ["Measured outcome", "Success, availability, latency percentiles, throughput, cost, resilience."],
              ["Causal evidence", "Propagation edges, root causes, recovery events, recommendations."],
            ].map(([title, body]) => (
              <li key={title} className="flex gap-2">
                <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-accent" />
                <div>
                  <div className="text-[11px] text-ink">{title}</div>
                  <div className="text-[10px] leading-4 text-faint">{body}</div>
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Reproducibility" eyebrow="Same seed, same outcome">
          <p className="text-[11px] leading-5 text-muted">
            Each report carries the scenario seed and a SHA-256 of the architecture plus scenario
            configuration. Re-submitting that configuration with the same engine version reproduces
            the same event timeline, request outcomes, and metrics.
          </p>
          <div className="mt-3 rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2">
            <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
              reproducibility contract
            </div>
            <div className="mono mt-1 text-[10px] leading-5 text-cyan">
              seed + config_sha256 + engine version
            </div>
          </div>
        </Panel>

        <Panel title="Data provenance" eyebrow="Simulated, not telemetry">
          <p className="text-[11px] leading-5 text-muted">
            Every figure comes from the deterministic discrete-event engine. Reports never mix
            production telemetry, vendor benchmarks, or estimated third-party data into measured
            fields. The theoretical reliability estimate is reported separately and labelled as
            theoretical.
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Badge tone="amber">simulated</Badge>
            <Badge tone="neutral">no paid APIs</Badge>
            <Badge tone="neutral">offline capable</Badge>
          </div>
        </Panel>
      </div>
    </div>
  );
}
