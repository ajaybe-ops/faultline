"use client";

import Link from "next/link";
import {
  Binary,
  BookOpen,
  Boxes,
  CircleSlash,
  Clock,
  Cpu,
  Fingerprint,
  GitCompareArrows,
  Layers,
  ShieldCheck,
  Sigma,
  TriangleAlert,
} from "lucide-react";

import {
  Badge,
  Banner,
  KeyValue,
  LinkButton,
  PageHeader,
  Panel,
  SimulatedBadge,
} from "@/components/ui";
import { api } from "@/lib/api";
import { useHealth } from "@/lib/hooks";

const INJECTIONS: Array<{ kind: string; effect: string; reason: string }> = [
  { kind: "outage", effect: "Availability collapses to 1 − severity for the window.", reason: "unavailable" },
  { kind: "latency", effect: "Median latency multiplied by 1 + 9 × severity.", reason: "timeout / slow" },
  { kind: "timeout", effect: "Per-call timeout probability rises with severity.", reason: "timeout" },
  { kind: "rate_limit", effect: "Requests are rejected before work begins.", reason: "rate_limited" },
  { kind: "db_unavailable", effect: "Vector store or database is unavailable.", reason: "unavailable" },
  { kind: "malformed", effect: "Calls fail with a malformed-response probability.", reason: "malformed_response" },
  { kind: "retrieval_degradation", effect: "Result quality falls to 1 − 0.85 × severity.", reason: "quality drop" },
  { kind: "token_exhaustion", effect: "Calls fail as if the token budget is exhausted.", reason: "token_exhausted" },
  { kind: "dependency_failure", effect: "Downstream dependency failures are forced.", reason: "dependency_failure" },
  { kind: "cascading", effect: "Staged outages across a chain with a stagger delay.", reason: "unavailable" },
];

const SCORE_RULES = [
  ["Base", "resilience = measured success rate × 100"],
  ["No recovery", "× 0.60 when failures occurred and no successful request followed the final injection"],
  ["Slow recovery", "× 0.85 when recovery took longer than 10 seconds"],
  ["No injections", "No recovery penalty is applied; the score is the measured success rate"],
];

export default function MethodologyPage() {
  const health = useHealth();

  return (
    <div>
      <PageHeader
        eyebrow="Reference / Methodology"
        title="What FAULTLINE measures, and what it does not"
        description="FAULTLINE is a deterministic discrete-event simulator for AI system architectures. It executes a request workload against a component graph, injects bounded faults, records every event, and computes measured outcomes with explicit causal attribution. This page documents the contract behind every number the UI shows."
        meta={
          <>
            <SimulatedBadge />
            <Badge tone="neutral">engine v0.1.0</Badge>
            <Badge tone={health.online ? "green" : "red"} dot>
              API {health.online === null ? "checking" : health.online ? "online" : "offline"}
            </Badge>
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
              {health.database ?? "database unknown"}
            </span>
          </>
        }
        actions={
          <LinkButton href="/lab" variant="primary">
            <Cpu size={13} /> Run an experiment
          </LinkButton>
        }
      />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-4">
          <Banner tone="amber" title="Simulated data, stated plainly">
            Every metric in FAULTLINE comes from the simulation engine. The platform does not
            ingest production telemetry, vendor benchmarks, or paid API output. The only
            non-measured figure is the theoretical reliability estimate, which is computed
            analytically, labelled <span className="mono">theoretical</span>, and never merged into
            measured deltas.
          </Banner>

          <Panel id="execution" title="1 · Execution model" eyebrow="Discrete-event engine">
            <div className="space-y-3 text-[12px] leading-6 text-muted">
              <p>
                A run is a deterministic discrete-event simulation driven by a min-heap clock. Each
                request is a generator that yields <span className="mono text-cyan">Sleep</span>,{" "}
                <span className="mono text-cyan">Acquire</span>, and{" "}
                <span className="mono text-cyan">Call</span> operations. The scheduler advances the
                clock to the next ready event, so queueing, timeouts, retries, breaker cooldowns, and
                concurrency limits emerge from the same timeline rather than being post-hoc formulas.
              </p>
              <p>
                Requests enter at the configured arrival rate, resolve terminal nodes (components
                with no outgoing edges, excluding fallback targets), and memoize dependency results
                per request. A node with <span className="mono">dependency_mode = all</span> waits for
                every dependency; <span className="mono">any</span> succeeds when one dependency
                succeeds. A cache lookup short-circuits upstream dependencies. Fallbacks are explicit
                graph edges and activate only after the primary path fails.
              </p>
              <div className="grid gap-2 sm:grid-cols-3">
                {[
                  ["Clock", "Event heap, millisecond resolution"],
                  ["Concurrency", "Per-node capacity + bounded queue"],
                  ["Failure state", "Per-node counters, breaker FSM, injection window"],
                ].map(([title, body]) => (
                  <div key={title} className="panel-inset rounded-[2px] px-3 py-2">
                    <div className="font-mono text-[8.5px] uppercase tracking-[0.12em] text-faint">
                      {title}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-4 text-ink">{body}</div>
                  </div>
                ))}
              </div>
            </div>
          </Panel>

          <Panel id="determinism" title="2 · Determinism and seeds" eyebrow="Reproducibility contract">
            <div className="space-y-3 text-[12px] leading-6 text-muted">
              <p>
                Randomness is not a global stream. Each draw is keyed by a BLAKE2b hash of{" "}
                <span className="mono text-cyan">
                  (seed, purpose, request, node, attempt)
                </span>
                . That makes outcomes independent of execution order, thread scheduling, and Python
                hash randomization. The same configuration and engine version produce the same
                timeline in a different process.
              </p>
              <p>
                Reports record the seed, a SHA-256 of the architecture and scenario configuration, and
                the engine version. Cross-process determinism is covered by the backend test suite.
              </p>
              <div className="rounded-[2px] border border-line bg-[#0a0c0f] p-3">
                <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-faint">
                  reproducibility tuple
                </div>
                <div className="mono mt-1 text-[11px] leading-5 text-cyan">
                  seed + config_sha256 + engine_version → identical event log
                </div>
              </div>
            </div>
          </Panel>

          <Panel id="failure-model" title="3 · Failure model" eyebrow="Ten injection kinds" flush>
            <div className="overflow-x-auto">
              <table className="data-table min-w-[720px]">
                <thead>
                  <tr>
                    <th>Kind</th>
                    <th>Effect on the target</th>
                    <th>Failure reason</th>
                  </tr>
                </thead>
                <tbody>
                  {INJECTIONS.map((injection) => (
                    <tr key={injection.kind}>
                      <td>
                        <span className="mono text-[10px] text-amber">{injection.kind}</span>
                      </td>
                      <td className="text-[11px] text-muted">{injection.effect}</td>
                      <td>
                        <span className="mono text-[9px] text-faint">{injection.reason}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-t border-line px-4 py-2.5 text-[10px] leading-4 text-faint">
              Every injection has a severity, probability, start time, duration, and a recovery curve
              (<span className="mono">step</span> or <span className="mono">linear</span> over{" "}
              <span className="mono">recovery_s</span>). Severity is a 0–1 multiplier; it is not a
              percentage of real-world impact.
            </div>
          </Panel>

          <Panel id="score" title="4 · Resilience score" eyebrow="Measured, not weighted marketing">
            <div className="space-y-2">
              {SCORE_RULES.map(([label, body]) => (
                <div key={label} className="flex gap-3 border-b border-line/60 pb-2 last:border-0">
                  <span className="w-24 shrink-0 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                    {label}
                  </span>
                  <span className="mono text-[11px] leading-5 text-ink">{body}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 border-t border-line pt-2 text-[10px] leading-4 text-faint">
              The score is a convenience summary of measured success and recovery. The report always
              exposes the underlying success rate, latency percentiles, recovery time, and per-component
              evidence so the score can be audited.
            </p>
          </Panel>

          <Panel id="recovery" title="5 · Recovery and causal attribution" eyebrow="From failure to evidence">
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <div className="flex items-center gap-2">
                  <Clock size={13} className="text-cyan" />
                  <span className="text-xs text-ink">Recovery time</span>
                </div>
                <p className="mt-1 text-[11px] leading-5 text-muted">
                  The interval from the end of the final injection window to the first successful
                  request completed after it. If there is no success after the window, recovery is
                  reported as unavailable and the score receives the no-recovery penalty. Recovery is
                  only defined when failures were observed.
                </p>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <GitCompareArrows size={13} className="text-accent" />
                  <span className="text-xs text-ink">Propagation and root cause</span>
                </div>
                <p className="mt-1 text-[11px] leading-5 text-muted">
                  A node failure records whether it originated locally or was caused by a dependency.
                  Propagation edges count how often a source node&apos;s failure produced a target
                  failure. Root-cause ranking combines originated failures, impacted failures, and
                  injection overlap; the explanation is generated from those counters, not from an LLM.
                </p>
              </div>
            </div>
          </Panel>

          <Panel id="compare" title="6 · A/B comparison rules" eyebrow="Two runs, one seed">
            <div className="space-y-2 text-[11px] leading-5 text-muted">
              <p>
                Both architectures are executed with the same scenario object: seed, request count,
                arrival process, timeouts, warmup, working set, and injection list. Targets resolve
                independently on each architecture, so a fault aimed at an LLM hits the LLM node in
                both graphs.
              </p>
              <p>
                Deltas are always <span className="mono text-ink">B − A</span>. Higher is better for
                success, availability, throughput, and resilience; lower is better for latency,
                recovery time, cost, retries, and breaker opens. There is no composite weighted score
                and no hidden preference for either architecture.
              </p>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {[
                ["Same seed", "Identical arrival and latency streams"],
                ["Same injections", "Same targets, resolved per graph"],
                ["Measured deltas", "No heuristic winner beyond the stated rule"],
              ].map(([title, body]) => (
                <div key={title} className="panel-inset rounded-[2px] px-3 py-2">
                  <div className="text-[11px] text-ink">{title}</div>
                  <div className="text-[10px] leading-4 text-faint">{body}</div>
                </div>
              ))}
            </div>
          </Panel>

          <Panel id="theoretical" title="7 · Theoretical reliability" eyebrow="A separate, labelled estimate">
            <div className="space-y-3 text-[11px] leading-5 text-muted">
              <p>
                The theoretical figure is a series/parallel independence estimate computed from each
                component&apos;s configured availability. It assumes independent failures, counts shared
                dependencies once per path, and ignores timeouts, queueing, retries, breakers, and
                correlated outages. It is useful as a sanity bound, not as a prediction.
              </p>
              <div className="flex flex-wrap gap-2">
                <Badge tone="green">measured = simulation output</Badge>
                <Badge tone="amber">theoretical = analytic estimate</Badge>
                <Badge tone="neutral">never mixed</Badge>
              </div>
            </div>
          </Panel>

          <Panel id="limitations" title="8 · Limitations" eyebrow="Read before citing">
            <ul className="space-y-1.5">
              {[
                "All figures are synthetic simulation output, not production telemetry.",
                "Latency is sampled from a median-preserving lognormal distribution; it is not a trace replay.",
                "Component failures are independent draws except where a shared failure domain or explicit dependency is configured.",
                "Dependency fan-out is evaluated sequentially, so parallel branch latency is conservative (sum rather than max).",
                "Cost figures are user-configured estimates, not provider invoices.",
                "The theoretical reliability figure assumes independence and ignores timeouts, queues, retries, and correlated outages.",
                "A clean run at low severity is not proof of resilience. Increase severity or duration to probe the next weakest link.",
              ].map((limitation) => (
                <li key={limitation} className="flex gap-2 text-[11px] leading-5 text-muted">
                  <TriangleAlert size={11} className="mt-1 shrink-0 text-amber" />
                  {limitation}
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel title="Engine facts" eyebrow="Live from the API">
            <KeyValue
              items={[
                { label: "Service", value: health.version ? `v${health.version}` : "—", mono: true },
                { label: "Database", value: health.database ?? "—", mono: true },
                { label: "API base", value: api.baseUrl, mono: true },
                { label: "Engine", value: "discrete-event", mono: true },
                { label: "Data", value: "simulated", mono: true },
              ]}
            />
          </Panel>

          <Panel title="On this page" eyebrow="Sections">
            <nav className="space-y-1">
              {[
                ["Execution model", "#execution"],
                ["Determinism", "#determinism"],
                ["Failure model", "#failure-model"],
                ["Resilience score", "#score"],
                ["Recovery & causality", "#recovery"],
                ["A/B rules", "#compare"],
                ["Theoretical estimate", "#theoretical"],
                ["Limitations", "#limitations"],
              ].map(([label, href]) => (
                <a
                  key={label}
                  href={href}
                  className="flex items-center gap-2 text-[11px] text-muted hover:text-ink"
                >
                  <span className="h-1 w-1 rounded-full bg-line2" />
                  {label}
                </a>
              ))}
            </nav>
          </Panel>

          <Panel title="Read the code" eyebrow="Open source">
            <p className="text-[11px] leading-5 text-muted">
              The engine, API, scenarios, and this frontend are in one repository. Start with the
              simulation engine, then the analysis layer that produces these metrics.
            </p>
            <div className="mt-3 space-y-1.5">
              <div className="mono rounded-[2px] border border-line bg-[#0a0c0f] px-2 py-1.5 text-[9px] text-cyan">
                backend/app/engine/simulator.py
              </div>
              <div className="mono rounded-[2px] border border-line bg-[#0a0c0f] px-2 py-1.5 text-[9px] text-cyan">
                backend/app/engine/analysis.py
              </div>
              <div className="mono rounded-[2px] border border-line bg-[#0a0c0f] px-2 py-1.5 text-[9px] text-cyan">
                backend/app/scenarios/library.py
              </div>
            </div>
            <div className="mt-3">
              <LinkButton href="/reports" variant="secondary" size="sm" className="w-full">
                <BookOpen size={11} /> Browse reports
              </LinkButton>
            </div>
          </Panel>

          <Panel title="Quick links" eyebrow="Continue">
            <div className="space-y-2">
              <LinkButton href="/studio" variant="secondary" size="sm" className="w-full">
                <Boxes size={11} /> Build an architecture
              </LinkButton>
              <LinkButton href="/lab" variant="secondary" size="sm" className="w-full">
                <CircleSlash size={11} /> Inject a failure
              </LinkButton>
              <LinkButton href="/compare" variant="secondary" size="sm" className="w-full">
                <Layers size={11} /> Compare two designs
              </LinkButton>
            </div>
          </Panel>

          <div className="panel-flat rounded-[3px] px-3 py-3">
            <div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.12em] text-faint">
              <Fingerprint size={11} /> provenance
            </div>
            <p className="mt-1.5 text-[10px] leading-4 text-muted">
              No fabricated metrics. No paid API calls. Every displayed number is traceable to a
              simulation event, a request record, or an explicitly labelled analytic estimate.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone="neutral">
                <Binary size={9} /> deterministic
              </Badge>
              <Badge tone="neutral">
                <Sigma size={9} /> measured
              </Badge>
              <Badge tone="neutral">
                <ShieldCheck size={9} /> auditable
              </Badge>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-6 border-t border-line pt-3 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
        <Link href="/" className="hover:text-ink">
          FAULTLINE
        </Link>{" "}
        · methodology · all data simulated · not production telemetry
      </div>
    </div>
  );
}
