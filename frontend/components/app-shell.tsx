"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  BookOpen,
  FileText,
  FlaskConical,
  GitCompareArrows,
  LayoutDashboard,
  Menu,
  Telescope,
  Workflow,
  X,
} from "lucide-react";

import { cn } from "@/lib/cn";
import { useHealth } from "@/lib/hooks";
import { SimulatedBadge } from "./ui";
import { UsageMeter } from "./usage-meter";

const NAV = [
  {
    group: "Operate",
    items: [
      { href: "/", label: "Command Center", icon: LayoutDashboard, hint: "Fleet overview" },
      { href: "/studio", label: "Architecture Studio", icon: Workflow, hint: "Build the graph" },
      { href: "/lab", label: "Failure Injection Lab", icon: FlaskConical, hint: "Run an experiment" },
      { href: "/observatory", label: "Failure Observatory", icon: Telescope, hint: "Inspect outcomes" },
      { href: "/compare", label: "Architecture Comparison", icon: GitCompareArrows, hint: "A/B under one seed" },
      { href: "/reports", label: "Experiment Reports", icon: FileText, hint: "Export evidence" },
    ],
  },
  {
    group: "Reference",
    items: [{ href: "/method", label: "Methodology", icon: BookOpen, hint: "What is measured" }],
  },
] as const;

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function Brand() {
  return (
    <Link href="/" className="group flex items-center gap-2.5">
      <span className="relative flex h-7 w-7 items-center justify-center border border-accent/50 bg-accent/[0.08]">
        <span className="absolute inset-x-1 top-1/2 h-px -translate-y-1/2 rotate-[-32deg] bg-accent" />
        <span className="absolute inset-x-1 top-1/2 h-px -translate-y-1/2 rotate-[32deg] bg-accent/60" />
      </span>
      <span className="min-w-0">
        <span className="block font-mono text-[13px] font-semibold tracking-[0.24em] text-ink">FAULTLINE</span>
        <span className="block truncate font-mono text-[8.5px] uppercase tracking-[0.16em] text-faint">
          resilience engineering
        </span>
      </span>
    </Link>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav className="space-y-5">
      {NAV.map((section) => (
        <div key={section.group}>
          <div className="mb-1.5 px-2 font-mono text-[9px] uppercase tracking-[0.18em] text-faint">
            {section.group}
          </div>
          <div className="space-y-0.5">
            {section.items.map((item) => {
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  className={cn(
                    "group relative flex items-center gap-2.5 rounded-[2px] px-2 py-[7px] transition-colors",
                    active
                      ? "bg-white/[0.055] text-ink"
                      : "text-muted hover:bg-white/[0.03] hover:text-ink",
                  )}
                >
                  {active && <span className="absolute inset-y-1 left-0 w-px bg-accent" />}
                  <Icon
                    size={14}
                    className={cn("shrink-0", active ? "text-accent" : "text-faint group-hover:text-muted")}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] leading-4">{item.label}</span>
                    <span className="block truncate font-mono text-[8.5px] uppercase tracking-[0.08em] text-faint">
                      {item.hint}
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

function ApiStatus() {
  const health = useHealth();
  const online = health.online;
  return (
    <div className="rounded-[2px] border border-line bg-[#0a0c0f] px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-faint">API link</span>
        <span
          className={cn(
            "flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.1em]",
            online === null && "text-muted",
            online === true && "text-green",
            online === false && "text-red",
          )}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              online === null && "animate-pulse bg-muted",
              online === true && "bg-green shadow-[0_0_6px_rgba(62,230,160,0.7)]",
              online === false && "bg-red",
            )}
          />
          {online === null ? "checking" : online ? "online" : "offline"}
        </span>
      </div>
      <div className="mt-1 flex items-center justify-between font-mono text-[9px] text-faint">
        <span>{health.database ?? "—"}</span>
        <span>v{health.version ?? "0.1.0"}</span>
      </div>
      {online === false && (
        <p className="mt-1.5 border-t border-line pt-1.5 text-[9px] leading-3.5 text-red/80">
          Start the backend on :8000
        </p>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="min-h-screen bg-bg text-ink">
      <div className="pointer-events-none fixed inset-0 z-0 workspace-grid opacity-60" />
      <div className="pointer-events-none fixed inset-x-0 top-0 z-0 h-40 bg-gradient-to-b from-accent/[0.035] to-transparent" />

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[232px] flex-col border-r border-line bg-[#0a0c0f]/95 backdrop-blur lg:flex">
        <div className="flex h-[58px] items-center border-b border-line px-4">
          <Brand />
        </div>
        <div className="flex-1 overflow-y-auto px-2.5 py-4">
          <NavList />
        </div>
        <div className="space-y-2 border-t border-line p-2.5">
          <UsageMeter />
          <ApiStatus />
          <div className="flex items-center justify-between px-1 font-mono text-[8.5px] uppercase tracking-[0.1em] text-faint">
            <span>engine deterministic</span>
            <span>v0.1.0</span>
          </div>
        </div>
      </aside>

      {/* Mobile header */}
      <header className="sticky top-0 z-40 flex h-[52px] items-center justify-between border-b border-line bg-[#0a0c0f]/95 px-3 backdrop-blur lg:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-8 w-8 items-center justify-center border border-line2 text-muted"
          aria-label="Open navigation"
        >
          <Menu size={16} />
        </button>
        <Brand />
        <SimulatedBadge className="scale-90" />
      </header>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-[280px] flex-col border-r border-line bg-[#0a0c0f]">
            <div className="flex h-[52px] items-center justify-between border-b border-line px-4">
              <Brand />
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-muted hover:text-ink"
                aria-label="Close navigation"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-2.5 py-4">
              <NavList onNavigate={() => setOpen(false)} />
            </div>
            <div className="space-y-2 border-t border-line p-2.5">
              <UsageMeter />
              <ApiStatus />
            </div>
          </aside>
        </div>
      )}

      <div className="relative z-10 lg:pl-[232px]">
        <div className="hidden h-[58px] items-center justify-between border-b border-line bg-[#0a0c0f]/60 px-6 backdrop-blur lg:flex">
          <div className="flex items-center gap-3 font-mono text-[9px] uppercase tracking-[0.16em] text-faint">
            <span className="text-muted">FAULTLINE</span>
            <span>/</span>
            <span className="text-accent">control room</span>
            <span className="hidden text-faint xl:inline">
              deterministic discrete-event engine · seed-reproducible
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-faint">
              all figures simulated
            </span>
            <SimulatedBadge />
          </div>
        </div>

        <main className="min-h-[calc(100vh-58px)] px-3 py-4 sm:px-5 lg:px-7 lg:py-6">
          {children}
          <footer className="mt-10 flex flex-col gap-1 border-t border-line pt-3 font-mono text-[9px] uppercase tracking-[0.1em] text-faint sm:flex-row sm:items-center sm:justify-between">
            <span>FAULTLINE · break your AI system before production does</span>
            <span>Simulation output · not production telemetry</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
