/**
 * Capture documentation screenshots from a running FAULTLINE instance.
 *
 * Usage:
 *   node scripts/capture-screenshots.mjs
 *
 * Requires the API on :8000 and the web app on :3000. The script exercises the
 * Lab and A/B flows, so it writes new simulations to the configured database.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, "../../docs/screenshots");
const web = process.env.FAULTLINE_WEB_URL ?? "http://127.0.0.1:3000";
const api = process.env.FAULTLINE_API_URL ?? "http://127.0.0.1:8000";

const viewport = { width: 1600, height: 1000 };

async function latestSimulation(predicate) {
  const response = await fetch(`${api}/api/simulations?limit=100`);
  if (!response.ok) throw new Error(`simulation list failed: ${response.status}`);
  const body = await response.json();
  return body.items.find(predicate) ?? body.items[0];
}

async function main() {
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ channel: "chromium" });
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, colorScheme: "dark" });
  page.setDefaultTimeout(120_000);

  const capture = async (name, { fullPage = false } = {}) => {
    const file = path.join(outDir, name);
    await page.waitForTimeout(500);
    await page.screenshot({ path: file, fullPage });
    console.log(`captured ${name}`);
  };

  // Command Center
  await page.goto(`${web}/`, { waitUntil: "domcontentloaded" });
  await page.getByText("MEAN RESILIENCE").waitFor();
  await capture("command-center.png");

  // Architecture Studio with a shipped example loaded
  await page.goto(`${web}/studio?example=basic-rag`, { waitUntil: "domcontentloaded" });
  await page.getByText("Loaded Basic RAG system").waitFor();
  await page.getByText("LLM Provider").first().waitFor();
  await page.getByRole("button", { name: "Auto-layout" }).click();
  await page.locator(".react-flow__controls-fitview").click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await capture("studio.png");

  // Failure Injection Lab: run the shipped basic RAG scenario
  await page.goto(`${web}/lab?example=basic-rag`, { waitUntil: "domcontentloaded" });
  const runButton = page.getByRole("button", { name: "Run simulation" }).first();
  await runButton.waitFor();
  await runButton.click();
  await page.getByRole("link", { name: "Open observatory" }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture("lab.png");

  // Observatory index
  await page.goto(`${web}/observatory`, { waitUntil: "domcontentloaded" });
  await page.getByText("Run log").waitFor();
  await capture("observatory-index.png");

  // Observatory detail for the cascading failure run
  const cascading = await latestSimulation((run) => run.name.includes("Cascading"));
  await page.goto(`${web}/observatory/${cascading.id}`, { waitUntil: "domcontentloaded" });
  await page.getByText("Request flow").waitFor();
  await capture("observatory.png");

  // A/B comparison through the real UI
  await page.goto(`${web}/compare`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => {
    const selects = document.querySelectorAll("select");
    return selects.length > 1 && selects[0].value.startsWith("arch:") && selects[1].value.startsWith("arch:");
  });
  await page.getByRole("button", { name: "Run A/B" }).first().click();
  await page.getByText("Delta ledger").waitFor();
  await capture("compare.png");

  // Reports index and a report detail
  await page.goto(`${web}/reports`, { waitUntil: "domcontentloaded" });
  await page.getByText("Report index").waitFor();
  await capture("reports-index.png");

  const baseline = await latestSimulation((run) => run.name.includes("baseline"));
  await page.goto(`${web}/reports/${baseline.id}`, { waitUntil: "domcontentloaded" });
  await page.getByText("Experiment configuration").waitFor();
  await capture("report.png");

  // Methodology
  await page.goto(`${web}/method`, { waitUntil: "domcontentloaded" });
  await page.getByText("Execution model").first().waitFor();
  await capture("method.png");

  await browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
