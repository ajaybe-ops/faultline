"use client";

import { ArrowUpRight, CreditCard, X } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "@/lib/cn";
import {
  formatCredits,
  isLocalApi,
  isPaidPlan,
  loadUsage,
  planLabel,
  startCheckout,
  startPortal,
  type Usage,
} from "@/lib/billing";
import {
  OPEN_UPGRADE_EVENT,
  QUOTA_EXCEEDED_EVENT,
  type QuotaExceededDetail,
} from "@/lib/billing-events";
import { Button } from "./ui";

/**
 * Single dialog host for the whole app.
 *
 * It listens for the 402 that `lib/api.ts` dispatches, so individual pages do
 * not need their own paywall handling. In the OSS build `loadUsage()` returns
 * `null` and the host renders nothing.
 */
export function UpgradeDialogHost() {
  const local = isLocalApi();
  const [usage, setUsage] = useState<Usage | null>(null);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<QuotaExceededDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadUsage()
      .then((value) => {
        if (active) {
          setUsage(value);
          setReady(true);
        }
      })
      .catch(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onQuota = (event: Event) => {
      const custom = event as CustomEvent<QuotaExceededDetail | undefined>;
      setDetail(custom.detail ?? null);
      setError(null);
      setOpen(true);
      loadUsage()
        .then(setUsage)
        .catch(() => {});
    };
    const onOpen = () => {
      setError(null);
      setOpen(true);
    };
    window.addEventListener(QUOTA_EXCEEDED_EVENT, onQuota);
    window.addEventListener(OPEN_UPGRADE_EVENT, onOpen);
    return () => {
      window.removeEventListener(QUOTA_EXCEEDED_EVENT, onQuota);
      window.removeEventListener(OPEN_UPGRADE_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (local || !ready || usage === null || !open) return null;

  const total = usage.credits_total;
  const paid = isPaidPlan(usage.plan);
  const used = detail?.credits_used ?? usage.credits_used;
  const included = detail?.credits_included ?? total;

  const redirect = async (action: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      const url = await action();
      if (url) {
        window.location.assign(url);
      } else {
        setError("Billing is not configured for this deployment yet.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start checkout.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upgrade-title"
    >
      <button
        type="button"
        aria-label="Close upgrade dialog"
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={() => setOpen(false)}
      />
      <div className="relative w-full max-w-md animate-slide-in border border-line2 bg-panel shadow-panel">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 items-center justify-center border border-accent/30 bg-accent/10 text-accent">
              <CreditCard size={15} />
            </span>
            <div>
              <h2
                id="upgrade-title"
                className="text-[15px] font-medium tracking-tight text-ink"
              >
                {included !== null && used >= included
                  ? "Monthly credit limit reached"
                  : "Upgrade FAULTLINE"}
              </h2>
              <p className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-faint">
                {planLabel(usage.plan)} plan · {usage.lane} lane
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-muted transition-colors hover:text-ink"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <p className="text-sm leading-5 text-muted">
            {included === null ? (
              <>
                You have used{" "}
                <span className="font-mono text-ink">{formatCredits(used)}</span>{" "}
                credits this period.
              </>
            ) : (
              <>
                You have used{" "}
                <span className="font-mono text-ink">{formatCredits(used)}</span>{" "}
                of{" "}
                <span className="font-mono text-ink">
                  {formatCredits(included)}
                </span>{" "}
                credits this period. Upgrade to keep running simulations.
              </>
            )}
          </p>

          <div className="grid grid-cols-2 gap-2">
            <Entitlement label="Pro" detail="2,000 credits / mo" />
            <Entitlement label="Team" detail="10,000 credits / mo" />
          </div>

          <ul className="space-y-1.5 text-xs text-muted">
            <li className="flex items-center gap-2">
              <span className="h-1 w-1 bg-accent" />
              Priority lane — no shared-capacity 429s
            </li>
            <li className="flex items-center gap-2">
              <span className="h-1 w-1 bg-accent" />
              90-day run retention, up from 7 days
            </li>
            <li className="flex items-center gap-2">
              <span className="h-1 w-1 bg-accent" />
              Same deterministic engine and seed-42 reproducibility
            </li>
          </ul>

          {error && (
            <p className="border border-red/30 bg-red/10 px-3 py-2 text-xs leading-4 text-red">
              {error}
            </p>
          )}

          <div className="space-y-2 pt-1">
            {paid ? (
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="w-full"
                disabled={busy}
                onClick={() => redirect(startPortal)}
              >
                {busy ? "opening…" : "Manage billing"}
                <ArrowUpRight size={13} />
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="w-full"
                disabled={busy}
                onClick={() => redirect(() => startCheckout("pro"))}
              >
                {busy ? "opening checkout…" : "Upgrade to Pro"}
                <ArrowUpRight size={13} />
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="md"
              className="w-full"
              onClick={() => setOpen(false)}
            >
              Not now
            </Button>
          </div>
        </div>

        <div className="border-t border-line px-5 py-3 font-mono text-[9px] leading-4 text-faint">
          All runs are simulated. FAULTLINE does not touch production traffic.
        </div>
      </div>
    </div>
  );
}

function Entitlement({ label, detail }: { label: string; detail: string }) {
  return (
    <div className={cn("border border-line bg-[#0a0c0f] px-3 py-2")}>
      <div className="font-mono text-[9px] uppercase tracking-[0.14em] text-accent">
        {label}
      </div>
      <div className="mt-0.5 font-mono text-[10px] text-muted">{detail}</div>
    </div>
  );
}
