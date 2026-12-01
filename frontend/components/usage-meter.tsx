"use client";

import { CreditCard, Gauge } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "@/lib/cn";
import { formatCredits, loadUsage, planLabel, type Usage } from "@/lib/billing";
import {
  OPEN_UPGRADE_EVENT,
  QUOTA_EXCEEDED_EVENT,
} from "@/lib/billing-events";

/**
 * Sidebar credit meter for cloud accounts.
 *
 * Renders nothing in the open-source build: `loadUsage()` returns `null` for a
 * local API, so this component never claims screen space or shows "0 / 100".
 */
export function UsageMeter({ className }: { className?: string }) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    loadUsage()
      .then((value) => {
        if (active) {
          setUsage(value);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const refresh = () => {
      loadUsage()
        .then(setUsage)
        .catch(() => {});
    };
    window.addEventListener(QUOTA_EXCEEDED_EVENT, refresh);
    return () => window.removeEventListener(QUOTA_EXCEEDED_EVENT, refresh);
  }, []);

  if (!loaded || usage === null) return null;

  const total = usage.credits_total;
  const ratio = total && total > 0 ? usage.credits_used / total : 0;
  const percent = Math.min(100, Math.round(ratio * 100));
  const atLimit = total !== null && usage.credits_used >= total;

  return (
    <div
      className={cn(
        "rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-faint">
          <Gauge size={10} />
          credits
        </span>
        <span
          className={cn(
            "font-mono text-[9px] uppercase tracking-[0.1em]",
            atLimit ? "text-red" : "text-muted",
          )}
        >
          {planLabel(usage.plan)}
        </span>
      </div>
      <div className="mt-1.5 flex items-baseline justify-between font-mono">
        <span className={cn("text-[13px]", atLimit ? "text-red" : "text-ink")}>
          {formatCredits(usage.credits_used)}
        </span>
        <span className="text-[9px] text-faint">
          / {total === null ? "unlimited" : formatCredits(total)}
        </span>
      </div>
      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-line">
        <div
          className={cn("h-full transition-[width]", atLimit ? "bg-red" : "bg-accent")}
          style={{ width: `${total === null ? 0 : percent}%` }}
        />
      </div>
      {atLimit && (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event(OPEN_UPGRADE_EVENT))}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-[2px] border border-accent/40 bg-accent/10 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-accent transition-colors hover:bg-accent/20"
        >
          <CreditCard size={10} />
          upgrade
        </button>
      )}
    </div>
  );
}
