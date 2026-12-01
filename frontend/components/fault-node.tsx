"use client";

import { Handle, Position } from "@xyflow/react";

import { ComponentIcon } from "./component-icon";
import { cn } from "@/lib/cn";
import { componentMeta, type FlowNodeData } from "@/lib/graph";
import { ms, pct, statusTone } from "@/lib/format";

export function FaultNodeCard({ data, selected }: { data: FlowNodeData; selected?: boolean }) {
  const { spec, summary, terminal, fallbackTarget, critical } = data;
  const meta = componentMeta(spec.type);
  const status = summary?.status ?? "healthy";
  const tone = statusTone(status);
  const toneClass = {
    green: "text-green",
    amber: "text-amber",
    red: "text-red",
    cyan: "text-cyan",
    neutral: "text-muted",
  }[tone];
  const borderTone = {
    green: "border-l-green",
    amber: "border-l-amber",
    red: "border-l-red",
    cyan: "border-l-cyan",
    neutral: "border-l-line2",
  }[tone];

  return (
    <div
      className={cn(
        "group relative w-[210px] rounded-[2px] border border-line2 border-l-2 bg-[#0f1318] px-2.5 py-2 shadow-[0_10px_24px_-16px_rgba(0,0,0,0.9)] transition-colors",
        borderTone,
        selected && "border-accent",
      )}
      style={{ borderLeftColor: summary ? undefined : meta.color }}
      data-node-id={spec.id}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!border-line2 !bg-[#0b0d10]"
        isConnectable={false}
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!border-line2 !bg-[#0b0d10]"
        isConnectable={false}
      />

      <div className="flex items-start gap-2">
        <span
          className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border"
          style={{
            color: meta.color,
            borderColor: `${meta.color}44`,
            backgroundColor: `${meta.color}12`,
          }}
        >
          <ComponentIcon type={spec.type} size={12} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11.5px] font-medium leading-4 text-ink">{spec.label}</div>
          <div className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
            <span className="truncate">{meta.short}</span>
            {critical && <span className="text-accent">· critical</span>}
          </div>
        </div>
        <span className={cn("mt-1 h-1.5 w-1.5 shrink-0 rounded-full", {
          "bg-green": tone === "green",
          "bg-amber": tone === "amber",
          "bg-red": tone === "red",
          "bg-cyan": tone === "cyan",
          "bg-faint": tone === "neutral",
        })} />
      </div>

      <div className="mt-2 flex items-center justify-between gap-1 border-t border-line/70 pt-1.5 font-mono text-[9px] text-muted">
        <span>{ms(spec.latency_ms)}</span>
        <span className="text-faint">/ {ms(spec.timeout_ms)}</span>
        {summary ? (
          <span className={cn("ml-auto", summary.failures > 0 ? "text-red" : "text-green")}>
            {summary.calls > 0 ? pct(summary.failure_rate, 0) : "idle"}
          </span>
        ) : (
          <span className="ml-auto text-faint">{spec.availability >= 0.999 ? "3x9s" : "2x9s"}</span>
        )}
      </div>

      {(spec.circuit_breaker.enabled || spec.fallback_id || terminal || fallbackTarget) && (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {spec.circuit_breaker.enabled && (
            <span className="rounded-[1px] border border-amber/25 bg-amber/10 px-1 font-mono text-[8px] uppercase tracking-[0.08em] text-amber">
              breaker
            </span>
          )}
          {spec.fallback_id && (
            <span className="rounded-[1px] border border-[#ffd166]/25 bg-[#ffd166]/10 px-1 font-mono text-[8px] uppercase tracking-[0.08em] text-[#ffd166]">
              fallback
            </span>
          )}
          {terminal && (
            <span className="rounded-[1px] border border-line2 bg-white/[0.03] px-1 font-mono text-[8px] uppercase tracking-[0.08em] text-faint">
              terminal
            </span>
          )}
          {fallbackTarget && (
            <span className="rounded-[1px] border border-line2 bg-white/[0.03] px-1 font-mono text-[8px] uppercase tracking-[0.08em] text-faint">
              standby
            </span>
          )}
          {summary && summary.originated_failures > 0 && (
            <span className="ml-auto font-mono text-[8px] text-red">
              {summary.originated_failures} origin
            </span>
          )}
        </div>
      )}
      {summary && summary.breaker_state !== "CLOSED" && (
        <div className={cn("mt-1 font-mono text-[8px] uppercase tracking-[0.08em]", toneClass)}>
          breaker {summary.breaker_state}
        </div>
      )}
    </div>
  );
}
