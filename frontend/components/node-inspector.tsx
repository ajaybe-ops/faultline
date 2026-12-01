"use client";

import { useState } from "react";
import { AlertTriangle, Check, ShieldAlert, Trash2 } from "lucide-react";

import { ComponentIcon } from "./component-icon";
import {
  Badge,
  Button,
  Divider,
  Field,
  Input,
  RangeField,
  Select,
  Tabs,
  TextArea,
  Toggle,
} from "./ui";
import { COMPONENT_TYPES, componentMeta, graphStats } from "@/lib/graph";
import type {
  Architecture,
  ComponentType,
  EdgeSpec,
  NodeSpec,
  ValidationReport,
} from "@/lib/types";

type InspectorTab = "component" | "resilience" | "quality";

function toNumber(value: string, fallback = 0): number {
  if (value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function ValidationList({ report }: { report: ValidationReport }) {
  return (
    <div className="space-y-2">
      {report.errors.map((issue, index) => (
        <div key={`e-${index}`} className="flex items-start gap-2 text-[11px] leading-4 text-red">
          <ShieldAlert size={12} className="mt-0.5 shrink-0" />
          <span>
            <span className="font-mono text-[9px] uppercase tracking-[0.08em]">{issue.code}</span>
            <span className="block text-[#ffb3ba]">{issue.message}</span>
          </span>
        </div>
      ))}
      {report.warnings.map((issue, index) => (
        <div key={`w-${index}`} className="flex items-start gap-2 text-[11px] leading-4 text-amber">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span>
            <span className="font-mono text-[9px] uppercase tracking-[0.08em]">{issue.code}</span>
            <span className="block text-[#ffd99a]">{issue.message}</span>
          </span>
        </div>
      ))}
      {!report.errors.length && !report.warnings.length && (
        <div className="flex items-center gap-2 text-[11px] text-green">
          <Check size={12} /> No structural issues detected.
        </div>
      )}
    </div>
  );
}

export function NodeInspector({
  node,
  architecture,
  onChange,
  onRename,
  onDelete,
}: {
  node: NodeSpec;
  architecture: Architecture;
  onChange: (patch: Partial<NodeSpec>) => void;
  onRename: (newId: string) => boolean;
  onDelete: () => void;
}) {
  const [tab, setTab] = useState<InspectorTab>("component");
  const [idDraft, setIdDraft] = useState(node.id);
  const [idError, setIdError] = useState<string | null>(null);
  const meta = componentMeta(node.type);

  const commitId = () => {
    const next = idDraft.trim();
    if (next === node.id) {
      setIdError(null);
      return;
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(next)) {
      setIdError("Use letters, digits, dash or underscore.");
      return;
    }
    if (!onRename(next)) {
      setIdError("That id is already in use.");
      return;
    }
    setIdError(null);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line px-4 py-3">
        <div className="flex items-start gap-2.5">
          <span
            className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] border"
            style={{
              color: meta.color,
              borderColor: `${meta.color}44`,
              backgroundColor: `${meta.color}12`,
            }}
          >
            <ComponentIcon type={node.type} size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm text-ink">{node.label}</div>
            <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
              {node.id} · {meta.short}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={onDelete} aria-label="Delete component">
            <Trash2 size={13} />
          </Button>
        </div>
        <Tabs
          className="mt-3"
          value={tab}
          onChange={setTab}
          items={[
            { id: "component", label: "Component" },
            { id: "resilience", label: "Resilience" },
            { id: "quality", label: "Quality & cost" },
          ]}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "component" && (
          <div className="space-y-4">
            <Field label="Component id" hint="Referenced by injections, edges, and fallbacks." error={idError}>
              <Input
                value={idDraft}
                onChange={(event) => setIdDraft(event.target.value)}
                onBlur={commitId}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.currentTarget.blur();
                  }
                }}
                className="font-mono"
              />
            </Field>
            <Field label="Label">
              <Input value={node.label} onChange={(event) => onChange({ label: event.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Type">
                <Select
                  value={node.type}
                  onChange={(event) => onChange({ type: event.target.value as ComponentType })}
                >
                  {COMPONENT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {componentMeta(type).label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Failure domain" hint="Shared domain = correlated faults.">
                <Input
                  value={node.failure_domain}
                  placeholder="region-a"
                  onChange={(event) => onChange({ failure_domain: event.target.value })}
                  className="font-mono"
                />
              </Field>
            </div>
            <Field label="Description">
              <TextArea
                value={node.description}
                onChange={(event) => onChange({ description: event.target.value })}
              />
            </Field>

            <Divider label="Performance envelope" />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Latency (ms)">
                <Input
                  type="number"
                  min={1}
                  step={1}
                  value={node.latency_ms}
                  onChange={(event) => onChange({ latency_ms: toNumber(event.target.value, 1) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Latency sigma">
                <Input
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  value={node.latency_sigma}
                  onChange={(event) => onChange({ latency_sigma: toNumber(event.target.value) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Timeout (ms)">
                <Input
                  type="number"
                  min={1}
                  step={10}
                  value={node.timeout_ms}
                  onChange={(event) => onChange({ timeout_ms: toNumber(event.target.value, 1) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Availability" hint="Per-call baseline, 0–1.">
                <Input
                  type="number"
                  min={0}
                  max={1}
                  step={0.001}
                  value={node.availability}
                  onChange={(event) => onChange({ availability: toNumber(event.target.value) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Concurrency">
                <Input
                  type="number"
                  min={1}
                  step={1}
                  value={node.concurrency}
                  onChange={(event) => onChange({ concurrency: Math.round(toNumber(event.target.value, 1)) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Failure probability" hint="Extra intrinsic failure rate.">
                <Input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={node.failure_probability}
                  onChange={(event) => onChange({ failure_probability: toNumber(event.target.value) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Queue limit">
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={node.queue_limit}
                  onChange={(event) => onChange({ queue_limit: Math.round(toNumber(event.target.value)) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Queue timeout (ms)">
                <Input
                  type="number"
                  min={0}
                  step={50}
                  value={node.queue_timeout_ms}
                  onChange={(event) => onChange({ queue_timeout_ms: toNumber(event.target.value) })}
                  className="font-mono"
                />
              </Field>
            </div>
            <p className="text-[10px] leading-4 text-faint">
              Latency is sampled from a log-normal distribution; timeout and queue limits are
              enforced by the scheduler, not approximated after the run.
            </p>
          </div>
        )}

        {tab === "resilience" && (
          <div className="space-y-5">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">Retry policy</span>
                <Badge tone={node.retry.max_attempts > 1 ? "cyan" : "neutral"}>
                  {node.retry.max_attempts} attempt{node.retry.max_attempts === 1 ? "" : "s"}
                </Badge>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Max attempts">
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    value={node.retry.max_attempts}
                    onChange={(event) =>
                      onChange({
                        retry: { ...node.retry, max_attempts: Math.round(toNumber(event.target.value, 1)) },
                      })
                    }
                    className="font-mono"
                  />
                </Field>
                <Field label="Backoff (ms)">
                  <Input
                    type="number"
                    min={0}
                    step={10}
                    value={node.retry.backoff_ms}
                    onChange={(event) =>
                      onChange({ retry: { ...node.retry, backoff_ms: toNumber(event.target.value) } })
                    }
                    className="font-mono"
                  />
                </Field>
                <Field label="Multiplier">
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    step={0.1}
                    value={node.retry.backoff_multiplier}
                    onChange={(event) =>
                      onChange({
                        retry: { ...node.retry, backoff_multiplier: toNumber(event.target.value, 1) },
                      })
                    }
                    className="font-mono"
                  />
                </Field>
                <Field label="Jitter">
                  <Input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={node.retry.jitter}
                    onChange={(event) =>
                      onChange({ retry: { ...node.retry, jitter: toNumber(event.target.value) } })
                    }
                    className="font-mono"
                  />
                </Field>
              </div>
              <RangeField
                label="Retry budget"
                value={node.retry.budget_ratio}
                min={0}
                max={1}
                step={0.05}
                onChange={(value) => onChange({ retry: { ...node.retry, budget_ratio: value } })}
                format={(value) => `${Math.round(value * 100)}% of requests`}
                hint="Caps the share of requests allowed to retry, limiting retry storms."
              />
            </div>

            <Divider label="Circuit breaker" />
            <Toggle
              checked={node.circuit_breaker.enabled}
              onChange={(checked) =>
                onChange({ circuit_breaker: { ...node.circuit_breaker, enabled: checked } })
              }
              label="Enable circuit breaker"
              description="CLOSED → OPEN after consecutive failures; HALF_OPEN probes recovery."
            />
            {node.circuit_breaker.enabled && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Failure threshold">
                  <Input
                    type="number"
                    min={1}
                    value={node.circuit_breaker.failure_threshold}
                    onChange={(event) =>
                      onChange({
                        circuit_breaker: {
                          ...node.circuit_breaker,
                          failure_threshold: Math.round(toNumber(event.target.value, 1)),
                        },
                      })
                    }
                    className="font-mono"
                  />
                </Field>
                <Field label="Cooldown (ms)">
                  <Input
                    type="number"
                    min={0}
                    step={500}
                    value={node.circuit_breaker.cooldown_ms}
                    onChange={(event) =>
                      onChange({
                        circuit_breaker: {
                          ...node.circuit_breaker,
                          cooldown_ms: toNumber(event.target.value),
                        },
                      })
                    }
                    className="font-mono"
                  />
                </Field>
                <Field label="Half-open calls">
                  <Input
                    type="number"
                    min={1}
                    value={node.circuit_breaker.half_open_max_calls}
                    onChange={(event) =>
                      onChange({
                        circuit_breaker: {
                          ...node.circuit_breaker,
                          half_open_max_calls: Math.round(toNumber(event.target.value, 1)),
                        },
                      })
                    }
                    className="font-mono"
                  />
                </Field>
                <Field label="Success threshold">
                  <Input
                    type="number"
                    min={1}
                    value={node.circuit_breaker.success_threshold}
                    onChange={(event) =>
                      onChange({
                        circuit_breaker: {
                          ...node.circuit_breaker,
                          success_threshold: Math.round(toNumber(event.target.value, 1)),
                        },
                      })
                    }
                    className="font-mono"
                  />
                </Field>
              </div>
            )}

            <Divider label="Fallback & dependency" />
            <Field label="Fallback target" hint="Used when this component fails after retries.">
              <Select
                value={node.fallback_id ?? ""}
                onChange={(event) => onChange({ fallback_id: event.target.value || null })}
              >
                <option value="">None</option>
                {architecture.nodes
                  .filter((candidate) => candidate.id !== node.id)
                  .map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.label} · {candidate.id}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Dependency mode" hint="How upstream dependencies combine.">
              <Select
                value={node.dependency_mode}
                onChange={(event) =>
                  onChange({ dependency_mode: event.target.value as NodeSpec["dependency_mode"] })
                }
              >
                <option value="all">All dependencies must succeed</option>
                <option value="any">Any single dependency is enough</option>
              </Select>
            </Field>
          </div>
        )}

        {tab === "quality" && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Output quality" hint="0–1 semantic quality score.">
                <Input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={node.quality}
                  onChange={(event) => onChange({ quality: toNumber(event.target.value, 1) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Minimum quality" hint="Validator rejects below this.">
                <Input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={node.min_quality}
                  onChange={(event) => onChange({ min_quality: toNumber(event.target.value) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Cache TTL (ms)">
                <Input
                  type="number"
                  min={0}
                  step={100}
                  value={node.cache_ttl_ms}
                  onChange={(event) => onChange({ cache_ttl_ms: toNumber(event.target.value) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Cache capacity">
                <Input
                  type="number"
                  min={1}
                  step={1}
                  value={node.cache_capacity}
                  onChange={(event) =>
                    onChange({ cache_capacity: Math.round(toNumber(event.target.value, 1)) })
                  }
                  className="font-mono"
                />
              </Field>
              <Field label="Cost per call (USD)" hint="Estimate used by the cost model.">
                <Input
                  type="number"
                  min={0}
                  step={0.00001}
                  value={node.cost_per_call}
                  onChange={(event) => onChange({ cost_per_call: toNumber(event.target.value) })}
                  className="font-mono"
                />
              </Field>
              <Field label="Tokens per call">
                <Input
                  type="number"
                  min={0}
                  step={10}
                  value={node.tokens_per_call}
                  onChange={(event) =>
                    onChange({ tokens_per_call: Math.round(toNumber(event.target.value)) })
                  }
                  className="font-mono"
                />
              </Field>
              <Field label="Token limit" hint="0 = unlimited. Token exhaustion injects burn this.">
                <Input
                  type="number"
                  min={0}
                  step={100}
                  value={node.token_limit}
                  onChange={(event) =>
                    onChange({ token_limit: Math.round(toNumber(event.target.value)) })
                  }
                  className="font-mono"
                />
              </Field>
            </div>
            <div className="rounded-[2px] border border-line bg-white/[0.02] p-3 text-[10px] leading-4 text-faint">
              Costs are estimates from the configured per-call price. They are not billed
              amounts. Quality is a synthetic score; the validator enforces the minimum.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function EdgeInspector({
  edge,
  architecture,
  onDelete,
}: {
  edge: EdgeSpec;
  architecture: Architecture;
  onDelete: () => void;
}) {
  const source = architecture.nodes.find((node) => node.id === edge.source);
  const target = architecture.nodes.find((node) => node.id === edge.target);
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line px-4 py-3">
        <div className="eyebrow">Connection</div>
        <div className="mt-1 text-sm text-ink">
          {source?.label ?? edge.source} <span className="text-faint">→</span> {target?.label ?? edge.target}
        </div>
        <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">{edge.id}</div>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="rounded-[2px] border border-line bg-[#0a0c0f] p-3">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
            <div>
              <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">source</div>
              <div className="mt-1 text-xs text-ink">{source?.label ?? edge.source}</div>
              <div className="font-mono text-[9px] text-faint">{edge.source}</div>
            </div>
            <span className="text-faint">→</span>
            <div>
              <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">target</div>
              <div className="mt-1 text-xs text-ink">{target?.label ?? edge.target}</div>
              <div className="font-mono text-[9px] text-faint">{edge.target}</div>
            </div>
          </div>
        </div>
        <p className="text-[10px] leading-4 text-faint">
          Execution flows from source to target: the target depends on the source. Fallback
          routes are configured on the source component and rendered dashed.
        </p>
        <Button variant="danger" size="sm" onClick={onDelete}>
          <Trash2 size={12} /> Remove connection
        </Button>
      </div>
    </div>
  );
}

export function ArchitectureInspector({
  architecture,
  validation,
  onChange,
  onValidate,
  validating,
  serverReport,
}: {
  architecture: Architecture;
  validation: ValidationReport;
  onChange: (patch: Partial<Architecture>) => void;
  onValidate: () => void;
  validating: boolean;
  serverReport: ValidationReport | null;
}) {
  const stats = graphStats(architecture);
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line px-4 py-3">
        <div className="eyebrow">Architecture</div>
        <div className="mt-1 truncate text-sm text-ink">{architecture.name || "Untitled"}</div>
        <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
          {architecture.id || "unsaved draft"} · v{architecture.version}
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <Field label="Name">
          <Input value={architecture.name} onChange={(event) => onChange({ name: event.target.value })} />
        </Field>
        <Field label="Description">
          <TextArea
            value={architecture.description}
            onChange={(event) => onChange({ description: event.target.value })}
          />
        </Field>

        <Divider label="Graph summary" />
        <div className="grid grid-cols-2 gap-2">
          {[
            ["Components", architecture.nodes.length],
            ["Connections", architecture.edges.length],
            ["Max depth", stats.maxDepth],
            ["Critical path", `${Math.round(stats.criticalPathMs)} ms`],
            ["Entry points", stats.entryPoints.length],
            ["Terminals", stats.terminals.length],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2">
              <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">{label}</div>
              <div className="mono mt-0.5 text-sm text-ink">{value}</div>
            </div>
          ))}
        </div>
        {stats.criticalPath.length > 0 && (
          <div className="rounded-[2px] border border-line bg-[#0a0c0f] p-2.5">
            <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">Critical flow</div>
            <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-muted">
              {stats.criticalPath.map((id, index) => (
                <span key={id} className="flex items-center gap-1">
                  {index > 0 && <span className="text-faint">→</span>}
                  <span className="rounded-[1px] border border-line px-1 py-0.5 font-mono text-[9px]">
                    {architecture.nodes.find((node) => node.id === id)?.label ?? id}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}

        <Divider label="Validation" />
        <div className="flex items-center justify-between gap-2">
          <Badge tone={validation.valid ? "green" : "red"} dot>
            {validation.valid ? "structurally valid" : `${validation.errors.length} errors`}
          </Badge>
          <Button size="sm" variant="subtle" onClick={onValidate} disabled={validating}>
            {validating ? "Checking…" : "Validate on server"}
          </Button>
        </div>
        <ValidationList report={serverReport ?? validation} />
        {serverReport && (
          <p className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
            showing server validation result
          </p>
        )}
      </div>
    </div>
  );
}
