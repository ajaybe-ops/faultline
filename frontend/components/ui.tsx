"use client";

import Link from "next/link";
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";

import { cn } from "@/lib/cn";
import { errorDetails, errorMessage } from "@/lib/api";
import { pct, statusLabel, statusTone } from "@/lib/format";
import type { NodeStatus, ValidationIssue } from "@/lib/types";

/* -------------------------------------------------------------------------- */
/* Buttons                                                                    */
/* -------------------------------------------------------------------------- */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";
type ButtonSize = "sm" | "md" | "lg";

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    "border-accent bg-accent text-[#0b0c0e] hover:bg-[#ff7d46] hover:border-[#ff7d46] shadow-[0_0_18px_-8px_rgba(255,106,43,0.9)]",
  secondary:
    "border-line2 bg-panel2 text-ink hover:bg-[#1b212a] hover:border-[#3b4553]",
  ghost: "border-transparent bg-transparent text-muted hover:text-ink hover:bg-white/[0.04]",
  danger: "border-red/40 bg-red/10 text-red hover:bg-red/20",
  subtle: "border-line bg-transparent text-muted hover:text-ink hover:border-line2",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-7 px-2.5 text-[11px] gap-1.5",
  md: "h-8 px-3 text-xs gap-2",
  lg: "h-9 px-4 text-[13px] gap-2",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", className?: string) {
  return cn(
    "inline-flex select-none items-center justify-center rounded-[2px] border font-mono uppercase tracking-[0.08em] transition-colors disabled:cursor-not-allowed disabled:opacity-40",
    buttonVariants[variant],
    buttonSizes[size],
    className,
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button className={buttonClass(variant, size, className)} {...props} />;
}

export function LinkButton({
  href,
  variant = "secondary",
  size = "md",
  className,
  children,
  target,
}: {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children: ReactNode;
  target?: string;
}) {
  const external = href.startsWith("http") || href.startsWith("/api");
  if (external) {
    return (
      <a href={href} target={target ?? "_blank"} rel="noreferrer" className={buttonClass(variant, size, className)}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={buttonClass(variant, size, className)}>
      {children}
    </Link>
  );
}

/* -------------------------------------------------------------------------- */
/* Surfaces                                                                   */
/* -------------------------------------------------------------------------- */

export function Panel({
  id,
  title,
  eyebrow,
  subtitle,
  actions,
  children,
  footer,
  className,
  bodyClassName,
  flush = false,
}: {
  id?: string;
  title?: ReactNode;
  eyebrow?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  bodyClassName?: string;
  flush?: boolean;
}) {
  return (
    <section id={id} className={cn("panel scroll-mt-6 rounded-[3px]", className)}>
      {(title || actions || eyebrow) && (
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {eyebrow && <div className="eyebrow mb-0.5">{eyebrow}</div>}
            {title && <h2 className="text-[13px] font-medium tracking-tight text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 max-w-2xl text-xs leading-5 text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn(!flush && "p-4", bodyClassName)}>{children}</div>
      {footer && <footer className="border-t border-line px-4 py-2.5 text-xs text-muted">{footer}</footer>}
    </section>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  meta,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-4 border-b border-line pb-5 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow mb-1.5">{eyebrow}</div>}
        <h1 className="text-2xl font-medium tracking-[-0.02em] text-ink text-balance">{title}</h1>
        {description && <p className="mt-2 max-w-3xl text-[13px] leading-6 text-muted">{description}</p>}
        {meta && <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Badges / status                                                            */
/* -------------------------------------------------------------------------- */

type Tone = "neutral" | "accent" | "green" | "red" | "amber" | "cyan" | "violet";

const toneClasses: Record<Tone, string> = {
  neutral: "border-line2 bg-white/[0.03] text-muted",
  accent: "border-accent/40 bg-accent/10 text-accent",
  green: "border-green/30 bg-green/10 text-green",
  red: "border-red/40 bg-red/10 text-red",
  amber: "border-amber/30 bg-amber/10 text-amber",
  cyan: "border-cyan/30 bg-cyan/10 text-cyan",
  violet: "border-[#b98cff]/30 bg-[#b98cff]/10 text-[#c9aaff]",
};

export function Badge({
  tone = "neutral",
  children,
  className,
  dot = false,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] uppercase leading-4 tracking-[0.1em]",
        toneClasses[tone],
        className,
      )}
    >
      {dot && <span className="h-1 w-1 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function StatusBadge({ status, className }: { status: NodeStatus | string; className?: string }) {
  return (
    <Badge tone={statusTone(status)} dot className={className}>
      {statusLabel(status)}
    </Badge>
  );
}

export function SimulatedBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[2px] border border-amber/30 bg-amber/[0.07] px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-amber",
        className,
      )}
      title="All figures are produced by the deterministic simulation engine."
    >
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber opacity-60" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-amber" />
      </span>
      Simulated data
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Metrics                                                                    */
/* -------------------------------------------------------------------------- */

export function Stat({
  label,
  value,
  sub,
  tone = "neutral",
  icon,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  icon?: ReactNode;
  className?: string;
}) {
  const toneText: Record<Tone, string> = {
    neutral: "text-ink",
    accent: "text-accent",
    green: "text-green",
    red: "text-red",
    amber: "text-amber",
    cyan: "text-cyan",
    violet: "text-[#c9aaff]",
  };
  return (
    <div className={cn("panel-flat relative overflow-hidden rounded-[3px] px-4 py-3", className)}>
      <div className="flex items-start justify-between gap-2">
        <div className="label-xs">{label}</div>
        {icon && <div className="text-faint">{icon}</div>}
      </div>
      <div className={cn("metric mt-1.5 text-[24px] leading-8", toneText[tone])}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[11px] leading-4 text-muted">{sub}</div>}
    </div>
  );
}

export function KeyValue({
  items,
  columns = 1,
  className,
}: {
  items: Array<{ label: ReactNode; value: ReactNode; mono?: boolean }>;
  columns?: 1 | 2;
  className?: string;
}) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-2", columns === 2 ? "grid-cols-2" : "grid-cols-1", className)}>
      {items.map((item, index) => (
        <div key={index} className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1.5 last:border-0">
          <dt className="text-[11px] text-muted">{item.label}</dt>
          <dd className={cn("text-right text-xs text-ink", item.mono && "mono")}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Meter({
  value,
  tone = "accent",
  className,
  height = 4,
}: {
  value: number;
  tone?: "accent" | "green" | "red" | "amber" | "cyan";
  className?: string;
  height?: number;
}) {
  const colors = {
    accent: "bg-accent",
    green: "bg-green",
    red: "bg-red",
    amber: "bg-amber",
    cyan: "bg-cyan",
  };
  return (
    <div className={cn("w-full overflow-hidden rounded-full bg-white/[0.06]", className)} style={{ height }}>
      <div
        className={cn("h-full rounded-full transition-[width] duration-500", colors[tone])}
        style={{ width: `${Math.max(0, Math.min(100, value * 100))}%` }}
      />
    </div>
  );
}

export function ProgressBar({
  value,
  label,
  tone = "accent",
}: {
  value: number;
  label?: ReactNode;
  tone?: "accent" | "green" | "red" | "amber" | "cyan";
}) {
  return (
    <div>
      {label && (
        <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
          <span>{label}</span>
          <span>{pct(value, 0)}</span>
        </div>
      )}
      <Meter value={value} tone={tone} height={5} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Forms                                                                      */
/* -------------------------------------------------------------------------- */

const controlClass =
  "h-8 w-full rounded-[2px] border border-line2 bg-[#0a0c0f] px-2.5 text-xs text-ink placeholder:text-faint transition-colors focus:border-accent/60 focus:outline-none disabled:opacity-50";

export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
  error,
}: {
  label: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
  error?: ReactNode;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={htmlFor} className="mb-1 block font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
        {label}
      </label>
      {children}
      {hint && !error && <p className="mt-1 text-[10px] leading-4 text-faint">{hint}</p>}
      {error && <p className="mt-1 text-[10px] leading-4 text-red">{error}</p>}
    </div>
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(controlClass, className)} {...props} />;
}

export function TextArea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(controlClass, "h-auto min-h-[64px] py-2 leading-5", className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(controlClass, "appearance-none bg-[#0a0c0f] pr-7", className)} {...props}>
      {children}
    </select>
  );
}

export function RangeField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
  hint,
}: {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  hint?: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">{label}</span>
        <span className="mono text-[11px] text-ink">{format ? format(value) : value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/[0.08] accent-accent [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-black/40 [&::-webkit-slider-thumb]:bg-accent"
      />
      {hint && <p className="mt-1 text-[10px] leading-4 text-faint">{hint}</p>}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-2.5 text-left"
    >
      <span
        className={cn(
          "mt-0.5 flex h-4 w-7 shrink-0 items-center rounded-full border p-0.5 transition-colors",
          checked ? "border-accent/60 bg-accent/25" : "border-line2 bg-white/[0.04]",
        )}
      >
        <span
          className={cn(
            "h-2.5 w-2.5 rounded-full transition-transform",
            checked ? "translate-x-3 bg-accent" : "translate-x-0 bg-faint",
          )}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-xs text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-[10px] leading-4 text-faint">{description}</span>}
      </span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Tabs                                                                       */
/* -------------------------------------------------------------------------- */

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: Array<{ id: T; label: ReactNode; count?: number }>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-1 overflow-x-auto no-scrollbar", className)}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onChange(item.id)}
          className={cn(
            "relative flex h-7 shrink-0 items-center gap-1.5 rounded-[2px] px-2.5 font-mono text-[10px] uppercase tracking-[0.1em] transition-colors",
            value === item.id
              ? "bg-white/[0.06] text-ink"
              : "text-faint hover:bg-white/[0.03] hover:text-muted",
          )}
        >
          {item.label}
          {item.count !== undefined && (
            <span className={cn("text-[9px]", value === item.id ? "text-accent" : "text-faint")}>
              {item.count}
            </span>
          )}
          {value === item.id && <span className="absolute inset-x-2 -bottom-px h-px bg-accent" />}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Feedback                                                                   */
/* -------------------------------------------------------------------------- */

export function Banner({
  tone = "neutral",
  title,
  children,
  action,
  className,
}: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3 rounded-[2px] border px-3 py-2.5 text-xs",
        toneClasses[tone],
        className,
      )}
    >
      <div className="min-w-0 leading-5">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cn("text-[11px] leading-5", title && "mt-0.5 opacity-80")}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      {icon && (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-[2px] border border-line bg-white/[0.02] text-faint">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-medium text-ink">{title}</h3>
      {description && <p className="mt-1 max-w-md text-xs leading-5 text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingBlock({ label = "Loading", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="animate-pulse space-y-2">
          <div className="h-2.5 w-24 rounded bg-white/[0.06]" />
          <div className="h-8 rounded bg-white/[0.035]" />
        </div>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function ErrorBlock({
  error,
  onRetry,
  title = "Request failed",
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  className?: string;
}) {
  const details: ValidationIssue[] = errorDetails(error);
  return (
    <div className={cn("rounded-[2px] border border-red/30 bg-red/[0.06] p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-medium text-red">{title}</h3>
          <p className="mt-1 text-xs leading-5 text-[#ffb3ba]">{errorMessage(error)}</p>
        </div>
        {onRetry && (
          <Button variant="subtle" size="sm" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
      {details.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-red/20 pt-2">
          {details.slice(0, 6).map((detail, index) => (
            <li key={index} className="font-mono text-[10px] leading-4 text-[#ffb3ba]">
              <span className="text-red">{detail.code}</span>
              {detail.node_id ? ` · ${detail.node_id}` : ""} — {detail.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Divider({ label, className }: { label?: ReactNode; className?: string }) {
  if (!label) return <div className={cn("h-px w-full bg-line", className)} />;
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <div className="h-px flex-1 bg-line" />
      <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-faint">{label}</span>
      <div className="h-px flex-1 bg-line" />
    </div>
  );
}
