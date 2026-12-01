"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileJson,
  FileText,
  Fingerprint,
  FlaskConical,
  Printer,
  RefreshCw,
  ShieldAlert,
  Telescope,
} from "lucide-react";

import {
  Badge,
  Banner,
  Button,
  ErrorBlock,
  KeyValue,
  LinkButton,
  LoadingBlock,
  PageHeader,
  Panel,
  SimulatedBadge,
  Stat,
  StatusBadge,
} from "@/components/ui";
import { api } from "@/lib/api";
import {
  dateTime,
  ms,
  num,
  pct,
  priorityTone,
  seconds,
  shortId,
  usd,
} from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import type { ReportDocument } from "@/lib/types";

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="subtle"
      size="sm"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
      {copied ? "Copied" : label}
    </Button>
  );
}

function SectionTable({
  head,
  rows,
}: {
  head: string[];
  rows: Array<Array<ReactNode>>;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table">
        <thead>
          <tr>
            {head.map((cell) => (
              <th key={cell}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className="text-[11px] text-muted">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ReportDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === "string" ? params.id : null;
  const report = useAsync<ReportDocument>(() => {
    if (!id) return Promise.reject(new Error("Missing report id"));
    return api.reports.get(id);
  }, [id]);

  const doc = report.data;

  return (
    <div>
      <PageHeader
        eyebrow={
          <span className="inline-flex items-center gap-2">
            <Link href="/reports" className="inline-flex items-center gap-1 text-faint hover:text-ink">
              <ArrowLeft size={11} /> Reports
            </Link>
            <span className="text-line2">/</span>
            <span>{doc ? shortId(doc.simulation_id, 12) : "report"}</span>
          </span>
        }
        title={doc ? doc.experiment.name || "Untitled experiment" : "Experiment Report"}
        description={
          doc
            ? `Immutable evidence bundle for simulation ${doc.simulation_id}. Generated ${dateTime(
                doc.generated_at,
              )}.`
            : "Loading the persisted report bundle from the simulation engine."
        }
        meta={
          <>
            <SimulatedBadge />
            {doc && (
              <>
                <Badge tone="neutral">seed {doc.reproducibility.seed}</Badge>
                <Badge tone="neutral">report v{doc.report_version}</Badge>
                <Badge tone="cyan">{doc.experiment.requests} requests</Badge>
              </>
            )}
          </>
        }
        actions={
          doc ? (
            <div className="no-print flex flex-wrap items-center gap-2">
              <Button variant="subtle" size="md" onClick={report.reload} disabled={report.loading}>
                <RefreshCw size={13} className={report.loading ? "animate-spin" : undefined} />
                Refresh
              </Button>
              <LinkButton
                href={api.reports.downloadUrl(doc.simulation_id, "json")}
                variant="secondary"
                size="md"
              >
                <FileJson size={13} /> JSON
              </LinkButton>
              <LinkButton
                href={api.reports.downloadUrl(doc.simulation_id, "markdown")}
                variant="secondary"
                size="md"
              >
                <Download size={13} /> Markdown
              </LinkButton>
              <Button variant="primary" size="md" onClick={() => window.print()}>
                <Printer size={13} /> Print
              </Button>
            </div>
          ) : null
        }
      />

      {Boolean(report.error) && (
        <ErrorBlock
          error={report.error}
          onRetry={report.reload}
          title="Cannot load report"
          className="mb-3"
        />
      )}

      {report.loading && !doc && (
        <Panel>
          <LoadingBlock rows={8} label="Loading report" />
        </Panel>
      )}

      {doc && (
        <div className="space-y-4">
          <Banner tone="amber" title="Simulated data — not production telemetry">
            Every number in this report was produced by the deterministic FAULTLINE discrete-event
            engine under the configuration below. Theoretical reliability is reported separately and
            is not a measurement.
          </Banner>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Stat
              label="Success rate"
              value={pct(doc.summary.success_rate, 2)}
              sub={`${num(doc.summary.succeeded)} / ${num(doc.summary.requests_measured)} measured`}
              tone={doc.summary.success_rate >= 0.95 ? "green" : "amber"}
            />
            <Stat
              label="Resilience score"
              value={doc.summary.resilience_score.toFixed(1)}
              sub="0–100 measured formula"
              tone="accent"
            />
            <Stat
              label="p95 latency"
              value={ms(doc.summary.latency_p95_ms)}
              sub={`p99 ${ms(doc.summary.latency_p99_ms)}`}
              tone="cyan"
            />
            <Stat
              label="Recovery time"
              value={ms(doc.summary.recovery_time_ms)}
              sub="first success after final injection"
              tone={doc.summary.recovery_time_ms === null ? "neutral" : "green"}
            />
            <Stat
              label="Cost / request"
              value={usd(doc.summary.cost_per_request, 6)}
              sub={`${usd(doc.summary.total_cost, 4)} simulated total`}
              tone="violet"
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <Panel
              title="Experiment configuration"
              eyebrow="Section 1"
              subtitle={doc.experiment.description}
            >
              <KeyValue
                columns={2}
                items={[
                  { label: "Scenario", value: doc.experiment.name || "—" },
                  { label: "Seed", value: doc.reproducibility.seed, mono: true },
                  { label: "Requests", value: num(doc.experiment.requests), mono: true },
                  {
                    label: "Arrival rate",
                    value: `${doc.experiment.arrival_rate_rps} req/s`,
                    mono: true,
                  },
                  { label: "Duration", value: seconds(doc.experiment.duration_s), mono: true },
                  {
                    label: "Request timeout",
                    value: ms(doc.experiment.request_timeout_ms),
                    mono: true,
                  },
                  { label: "Warmup requests", value: num(doc.experiment.warmup_requests), mono: true },
                  {
                    label: "Query working set",
                    value: num(doc.experiment.query_working_set),
                    mono: true,
                  },
                  { label: "Measured window", value: seconds(doc.summary.simulated_window_s), mono: true },
                  { label: "Wall time", value: ms(doc.wall_time_ms), mono: true },
                ]}
              />
            </Panel>

            <Panel title="Architecture" eyebrow="Section 2" subtitle={doc.architecture.name}>
              <div className="space-y-3">
                <div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-faint">
                    critical flow
                  </div>
                  <div className="mono mt-1 text-[10px] leading-5 text-cyan">
                    {doc.architecture.critical_flow}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-faint">
                    fallback routes
                  </div>
                  {doc.architecture.fallback_routes.length ? (
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {doc.architecture.fallback_routes.map((route) => (
                        <Badge key={`${route.from}-${route.to}`} tone="amber">
                          {route.from} → {route.to}
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-1 text-[10px] text-faint">No fallback routes configured.</div>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="panel-inset rounded-[2px] px-2.5 py-2">
                    <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
                      components
                    </div>
                    <div className="mono mt-0.5 text-sm text-ink">{doc.architecture.nodes.length}</div>
                  </div>
                  <div className="panel-inset rounded-[2px] px-2.5 py-2">
                    <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
                      connections
                    </div>
                    <div className="mono mt-0.5 text-sm text-ink">{doc.architecture.edges.length}</div>
                  </div>
                  <div className="panel-inset rounded-[2px] px-2.5 py-2">
                    <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
                      injections
                    </div>
                    <div className="mono mt-0.5 text-sm text-ink">{doc.injections.length}</div>
                  </div>
                </div>
              </div>
            </Panel>
          </div>

          <Panel
            title="Injected failures"
            eyebrow="Section 3"
            subtitle="Every fault is applied to a named component for a bounded window with an explicit recovery curve."
            flush
          >
            {doc.injections.length ? (
              <SectionTable
                head={["Fault", "Kind", "Target", "Severity", "Probability", "Start", "Duration", "Recovery"]}
                rows={doc.injections.map((injection) => [
                  <span key="label" className="text-ink">
                    {injection.label || injection.kind}
                  </span>,
                  <span key="kind" className="mono text-amber">
                    {injection.kind}
                  </span>,
                  <span key="target" className="mono">
                    {injection.target}
                  </span>,
                  pct(injection.severity, 0),
                  pct(injection.probability, 0),
                  `${injection.start_s} s`,
                  `${injection.duration_s} s`,
                  `${injection.recovery} · ${injection.recovery_s} s`,
                ])}
              />
            ) : (
              <div className="px-4 py-6 text-center font-mono text-[10px] uppercase tracking-[0.12em] text-faint">
                Baseline run · no failures injected
              </div>
            )}
          </Panel>

          <Panel
            title="Measured outcome"
            eyebrow="Section 4"
            subtitle="All values are measured from the request cohort after warmup. No vendor data is mixed in."
            flush
          >
            <SectionTable
              head={["Metric", "Measured value", "Metric", "Measured value"]}
              rows={[
                ["Successful requests", `${num(doc.summary.succeeded)} / ${num(doc.summary.requests_measured)}`, "Failed requests", num(doc.summary.failed)],
                ["Success rate", pct(doc.summary.success_rate, 2), "Failure rate", pct(doc.summary.failure_rate, 2)],
                ["Availability", pct(doc.summary.availability, 2), "Degraded successes", num(doc.summary.degraded_successes)],
                ["p50 latency", ms(doc.summary.latency_p50_ms), "p95 latency", ms(doc.summary.latency_p95_ms)],
                ["p99 latency", ms(doc.summary.latency_p99_ms), "Mean latency", ms(doc.summary.latency_avg_ms)],
                ["Throughput", `${doc.summary.throughput_rps.toFixed(2)} req/s`, "Goodput", `${doc.summary.goodput_rps.toFixed(2)} req/s`],
                ["Retries", num(doc.summary.retries), "Fallback activations", num(doc.summary.fallback_activations)],
                ["Circuit opens", num(doc.summary.circuit_opens), "Error budget burn", doc.summary.error_budget_burn_rate === null ? "—" : doc.summary.error_budget_burn_rate.toFixed(2)],
                ["First failure", doc.summary.first_failure_at_s === null ? "—" : `${doc.summary.first_failure_at_s}s`, "Last failure", doc.summary.last_failure_at_s === null ? "—" : `${doc.summary.last_failure_at_s}s`],
                ["Recovery time", ms(doc.summary.recovery_time_ms), "Resilience score", doc.summary.resilience_score.toFixed(1)],
              ]}
            />
            <div className="border-t border-line px-4 py-2.5 font-mono text-[9px] leading-4 text-faint">
              {doc.summary.resilience_formula}
            </div>
          </Panel>

          <Panel
            title="Component behaviour"
            eyebrow="Section 5"
            subtitle="Calls, failures, latency, queueing, breaker state, and causal attribution per component."
            flush
          >
            <SectionTable
              head={[
                "Component",
                "Type",
                "Status",
                "Calls",
                "Failures",
                "Failure rate",
                "p95",
                "Queue",
                "Utilization",
                "Breaker",
                "Originated",
                "Impacted",
              ]}
              rows={Object.entries(doc.components).map(([nodeId, component]) => [
                <span key="label" className="text-ink">
                  {component.label}
                  <span className="mono ml-1 text-[9px] text-faint">{nodeId}</span>
                </span>,
                <span key="type" className="mono text-[10px]">
                  {component.type}
                </span>,
                <StatusBadge key="status" status={component.status} />,
                num(component.calls),
                num(component.failures),
                pct(component.failure_rate, 1),
                ms(component.p95_latency_ms),
                ms(component.avg_queue_ms),
                pct(component.utilization, 1),
                <Badge
                  key="breaker"
                  tone={
                    component.breaker_state === "OPEN"
                      ? "red"
                      : component.breaker_state === "HALF_OPEN"
                        ? "amber"
                        : "green"
                  }
                >
                  {component.breaker_state}
                </Badge>,
                num(component.originated_failures),
                num(component.impacted_failures),
              ])}
            />
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Failure propagation" eyebrow="Section 6" flush>
              {doc.propagation.length ? (
                <SectionTable
                  head={["From", "To", "Failed requests", "Reasons"]}
                  rows={doc.propagation.map((edge) => [
                    <span key="source" className="mono text-[10px]">
                      {doc.components[edge.source]?.label ?? edge.source}
                    </span>,
                    <span key="target" className="mono text-[10px]">
                      {doc.components[edge.target]?.label ?? edge.target}
                    </span>,
                    num(edge.count),
                    <span key="reasons" className="mono text-[9px]">
                      {Object.entries(edge.reasons)
                        .map(([reason, count]) => `${reason} (${count})`)
                        .join(", ")}
                    </span>,
                  ])}
                />
              ) : (
                <div className="px-4 py-8 text-center text-[11px] text-muted">
                  No dependency-driven propagation was observed.
                </div>
              )}
            </Panel>

            <Panel title="Root causes" eyebrow="Section 7" flush>
              {doc.root_causes.length ? (
                <div className="divide-y divide-line/70">
                  {doc.root_causes.map((cause, index) => (
                    <div key={cause.node_id} className="px-4 py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="mono text-[9px] text-faint">#{index + 1}</span>
                          <span className="text-xs text-ink">{cause.label}</span>
                        </div>
                        <Badge tone={index === 0 ? "red" : "amber"}>
                          score {cause.score.toFixed(2)}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[10px] leading-4 text-muted">{cause.explanation}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        <Badge tone="neutral">{cause.originated_failures} originated</Badge>
                        <Badge tone="neutral">{cause.impacted_failures} impacted</Badge>
                        {cause.injections.map((injection) => (
                          <Badge key={injection} tone="amber">
                            {injection}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="px-4 py-8 text-center text-[11px] text-muted">
                  No failures to attribute.
                </div>
              )}
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Recovery behaviour" eyebrow="Section 8" flush>
              {doc.recovery_events.length ? (
                <div className="divide-y divide-line/70">
                  {doc.recovery_events.slice(0, 20).map((event, index) => (
                    <div key={`${event.t}-${index}`} className="flex gap-3 px-4 py-2">
                      <span className="mono w-14 shrink-0 text-[9px] text-faint">{event.t.toFixed(2)}s</span>
                      <div className="min-w-0">
                        <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-cyan">
                          {event.kind}
                          {event.node_id ? ` · ${event.node_id}` : ""}
                        </div>
                        <div className="text-[10px] leading-4 text-muted">{event.message}</div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="px-4 py-8 text-center text-[11px] text-muted">
                  No recovery events were recorded.
                </div>
              )}
            </Panel>

            <Panel title="Recommendations" eyebrow="Section 9" flush>
              {doc.recommendations.length ? (
                <div className="divide-y divide-line/70">
                  {doc.recommendations.map((recommendation) => (
                    <div key={recommendation.id} className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-ink">{recommendation.title}</span>
                        <Badge tone={priorityTone(recommendation.priority)}>
                          {recommendation.priority}
                        </Badge>
                        <Badge tone="neutral">{recommendation.category}</Badge>
                      </div>
                      <p className="mt-1 text-[10px] leading-4 text-muted">
                        <span className="text-faint">Evidence:</span> {recommendation.evidence}
                      </p>
                      <p className="mt-0.5 text-[10px] leading-4 text-ink">
                        <span className="text-faint">Action:</span> {recommendation.action}
                      </p>
                      <p className="mt-0.5 font-mono text-[9px] text-faint">
                        basis: {recommendation.measured_basis}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="px-4 py-8 text-center text-[11px] text-muted">
                  No recommendations were produced.
                </div>
              )}
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Measured vs theoretical" eyebrow="Section 10">
              <div className="space-y-3">
                <div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-[11px] text-muted">Measured success rate</span>
                    <span className="mono text-sm text-green">{pct(doc.summary.success_rate, 3)}</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full bg-green"
                      style={{ width: `${Math.min(100, doc.summary.success_rate * 100)}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-[11px] text-muted">
                      Theoretical availability <span className="text-faint">(independence estimate)</span>
                    </span>
                    <span className="mono text-sm text-amber">
                      {doc.theoretical.availability_percent.toFixed(4)}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full bg-amber"
                      style={{ width: `${Math.min(100, doc.theoretical.reliability * 100)}%` }}
                    />
                  </div>
                </div>
                <p className="border-t border-line pt-2 text-[10px] leading-4 text-faint">
                  {doc.theoretical.note}
                </p>
                <ul className="space-y-1">
                  {doc.theoretical.assumptions.map((assumption) => (
                    <li key={assumption} className="flex gap-2 text-[10px] leading-4 text-muted">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-faint" />
                      {assumption}
                    </li>
                  ))}
                </ul>
              </div>
            </Panel>

            <Panel title="Reproducibility" eyebrow="Section 11">
              <div className="space-y-2">
                <KeyValue
                  items={[
                    { label: "Seed", value: doc.reproducibility.seed, mono: true },
                    { label: "Engine", value: doc.reproducibility.engine, mono: true },
                    {
                      label: "Config SHA-256",
                      value: <span className="mono break-all text-[10px]">{doc.reproducibility.config_sha256}</span>,
                    },
                  ]}
                />
                <div className="rounded-[2px] border border-line bg-[#0a0c0f] p-2.5">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
                      reproduce command
                    </span>
                    <CopyButton value={doc.reproducibility.command} label="Copy" />
                  </div>
                  <pre className="mono overflow-x-auto whitespace-pre-wrap break-all text-[9px] leading-4 text-cyan">
                    {doc.reproducibility.command}
                  </pre>
                </div>
              </div>
            </Panel>
          </div>

          <Panel title="Limitations" eyebrow="Section 12" subtitle="Read this before citing any number.">
            <ul className="space-y-1.5">
              {doc.limitations.map((limitation) => (
                <li key={limitation} className="flex gap-2 text-[11px] leading-5 text-muted">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-amber" />
                  {limitation}
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <LinkButton href={`/observatory/${doc.simulation_id}`} variant="secondary" size="sm">
                <Telescope size={12} /> Inspect run
              </LinkButton>
              <LinkButton href="/lab" variant="subtle" size="sm">
                <FlaskConical size={12} /> Re-run experiment
              </LinkButton>
              <LinkButton href="/method" variant="subtle" size="sm">
                <FileText size={12} /> Methodology
              </LinkButton>
              <span className="ml-auto flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                <Fingerprint size={11} /> {shortId(doc.reproducibility.config_sha256, 12)}
              </span>
            </div>
          </Panel>

          <div className="flex items-center gap-2 border-t border-line pt-3 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
            <ShieldAlert size={11} className="text-amber" />
            FAULTLINE report · simulated data · generated {dateTime(doc.generated_at)}
          </div>
        </div>
      )}
    </div>
  );
}
