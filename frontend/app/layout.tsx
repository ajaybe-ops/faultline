import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@xyflow/react/dist/style.css";
import "./globals.css";

import { AppShell } from "@/components/app-shell";
import { UpgradeDialogHost } from "@/components/upgrade-dialog";

export const metadata: Metadata = {
  title: {
    default: "FAULTLINE · AI failure simulation",
    template: "%s · FAULTLINE",
  },
  description:
    "Break your AI system before production does. Deterministic failure injection, causal propagation, recovery analysis, and A/B architecture comparison.",
  applicationName: "FAULTLINE",
  keywords: [
    "AI reliability",
    "failure injection",
    "chaos engineering",
    "RAG",
    "resilience",
    "simulation",
  ],
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#08090B",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen antialiased">
        <AppShell>{children}</AppShell>
        <UpgradeDialogHost />
      </body>
    </html>
  );
}
