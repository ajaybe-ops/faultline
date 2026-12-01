"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { EventBucket, HistogramBin, RequestBucket } from "@/lib/graph";
import type { Overview } from "@/lib/types";

const AXIS = "#5C6474";
const GRID = "#1B2028";
const TOOLTIP_STYLE = {
  background: "#0C0E11",
  border: "1px solid #2E3542",
  borderRadius: 2,
  fontSize: 11,
  fontFamily: "JetBrains Mono Variable, ui-monospace, monospace",
  color: "#E7EAF0",
  padding: "6px 8px",
};

const subscribeToNothing = () => () => {};

/** True after hydration, false during server rendering. */
function useMounted() {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}

function ChartFrame({
  height = 220,
  children,
  empty,
  mounted,
}: {
  height?: number;
  children: ReactNode;
  empty?: boolean;
  mounted: boolean;
}) {
  if (empty) {
    return (
      <div
        className="flex items-center justify-center rounded-[2px] border border-dashed border-line text-[10px] uppercase tracking-[0.12em] text-faint"
        style={{ height }}
      >
        No data in this window
      </div>
    );
  }
  if (!mounted) {
    return <div className="animate-pulse rounded-[2px] bg-white/[0.025]" style={{ height }} />;
  }
  return <div style={{ height }} className="w-full">{children}</div>;
}

export function ActivityChart({ data }: { data: Overview["activity"] }) {
  const mounted = useMounted();
  return (
    <ChartFrame height={200} empty={!data.length} mounted={mounted}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            tickFormatter={(value: string) => value.slice(5)}
          />
          <YAxis
            yAxisId="left"
            allowDecimals={false}
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={false}
            width={30}
          />
          <YAxis
            yAxisId="right"
            orientation="right"
            domain={[0, 1]}
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={false}
            width={34}
            tickFormatter={(value: number) => `${Math.round(value * 100)}%`}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelStyle={{ color: "#8E96A6" }}
            cursor={{ fill: "rgba(255,255,255,0.03)" }}
            formatter={(value, name) =>
              name === "success_rate"
                ? [`${(Number(value) * 100).toFixed(1)}%`, "success"]
                : [String(value), "simulations"]
            }
          />
          <Bar yAxisId="left" dataKey="simulations" fill="#3AD4E8" barSize={14} radius={[1, 1, 0, 0]} />
          <Line
            yAxisId="right"
            type="monotone"
            dataKey="success_rate"
            stroke="#FF6A2B"
            strokeWidth={1.5}
            dot={{ r: 2, fill: "#FF6A2B", strokeWidth: 0 }}
            activeDot={{ r: 3 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function RequestFlowChart({ buckets }: { buckets: RequestBucket[] }) {
  const mounted = useMounted();
  return (
    <ChartFrame height={230} empty={!buckets.length} mounted={mounted}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={buckets} margin={{ top: 8, right: 4, bottom: 0, left: -20 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="t"
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            tickFormatter={(value: number) => `${value}s`}
          />
          <YAxis
            yAxisId="left"
            allowDecimals={false}
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={false}
            width={32}
          />
          <YAxis
            yAxisId="right"
            orientation="right"
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={false}
            width={40}
            tickFormatter={(value: number) => `${Math.round(value)}`}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelStyle={{ color: "#8E96A6" }}
            cursor={{ fill: "rgba(255,255,255,0.03)" }}
            labelFormatter={(label) => `t + ${label}s`}
          />
          <Bar yAxisId="left" dataKey="success" stackId="requests" fill="#3EE6A0" barSize={9} />
          <Bar yAxisId="left" dataKey="failure" stackId="requests" fill="#FF4D5E" barSize={9} />
          <Line
            yAxisId="right"
            type="monotone"
            dataKey="p95"
            stroke="#FFB547"
            strokeWidth={1.25}
            strokeDasharray="4 3"
            dot={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function LatencyHistogramChart({ bins }: { bins: HistogramBin[] }) {
  const mounted = useMounted();
  return (
    <ChartFrame height={190} empty={!bins.length} mounted={mounted}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={bins} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            interval={2}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={false}
            width={30}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelStyle={{ color: "#8E96A6" }}
            cursor={{ fill: "rgba(255,255,255,0.03)" }}
            labelFormatter={(label) => `≥ ${label} ms`}
          />
          <Bar dataKey="count" fill="#3AD4E8" radius={[1, 1, 0, 0]} />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function EventDensityChart({ buckets }: { buckets: EventBucket[] }) {
  const mounted = useMounted();
  return (
    <ChartFrame height={190} empty={!buckets.length} mounted={mounted}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={buckets} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="t"
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            tickFormatter={(value: number) => `${value}s`}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={false}
            width={30}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelStyle={{ color: "#8E96A6" }}
            cursor={{ fill: "rgba(255,255,255,0.03)" }}
            labelFormatter={(label) => `t + ${label}s`}
          />
          <Bar dataKey="success" stackId="events" fill="#3EE6A0" barSize={8} />
          <Bar dataKey="info" stackId="events" fill="#3AD4E8" barSize={8} />
          <Bar dataKey="warning" stackId="events" fill="#FFB547" barSize={8} />
          <Bar dataKey="error" stackId="events" fill="#FF4D5E" barSize={8} />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function SuccessCompareChart({
  a,
  b,
  labels = ["A", "B"],
}: {
  a: { success_rate: number; availability: number };
  b: { success_rate: number; availability: number };
  labels?: [string, string];
}) {
  const mounted = useMounted();
  const data = [
    { metric: "Success rate", a: a.success_rate, b: b.success_rate },
    { metric: "Availability", a: a.availability, b: b.availability },
  ];
  return (
    <ChartFrame height={190} mounted={mounted}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="metric"
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={{ stroke: GRID }}
          />
          <YAxis
            domain={[0, 1]}
            tick={{ fill: AXIS, fontSize: 9, fontFamily: "JetBrains Mono Variable" }}
            tickLine={false}
            axisLine={false}
            width={40}
            tickFormatter={(value: number) => `${Math.round(value * 100)}%`}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelStyle={{ color: "#8E96A6" }}
            cursor={{ fill: "rgba(255,255,255,0.03)" }}
            formatter={(value, name) => [
              `${(Number(value) * 100).toFixed(2)}%`,
              name === "a" ? labels[0] : labels[1],
            ]}
          />
          <Bar dataKey="a" name="a" fill="#5C6474" barSize={22} radius={[1, 1, 0, 0]} />
          <Bar dataKey="b" name="b" fill="#FF6A2B" barSize={22} radius={[1, 1, 0, 0]} />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function Sparkline({
  values,
  color = "#3AD4E8",
  height = 42,
}: {
  values: number[];
  color?: string;
  height?: number;
}) {
  const mounted = useMounted();
  const data = values.map((value, index) => ({ index, value }));
  if (!values.length) return <div style={{ height }} />;
  return (
    <ChartFrame height={height} mounted={mounted}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
          <Area type="monotone" dataKey="value" stroke={color} strokeWidth={1.25} fill={color} fillOpacity={0.12} />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
