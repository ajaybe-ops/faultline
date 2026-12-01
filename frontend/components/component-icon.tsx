"use client";

import {
  Binary,
  Circle,
  Database,
  Layers,
  LifeBuoy,
  ListFilter,
  Network,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { componentMeta } from "@/lib/graph";
import type { ComponentType } from "@/lib/types";

const ICONS: Record<string, LucideIcon> = {
  Network,
  Sparkles,
  Binary,
  Database,
  Search,
  ListFilter,
  Zap,
  Layers,
  Wrench,
  ShieldCheck,
  LifeBuoy,
  Circle,
};

export function ComponentIcon({
  type,
  size = 14,
  className,
}: {
  type: ComponentType;
  size?: number;
  className?: string;
}) {
  const meta = componentMeta(type);
  const Icon = ICONS[meta.icon] ?? Circle;
  return <Icon size={size} className={className} aria-hidden="true" />;
}
