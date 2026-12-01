import { expect, test } from "./fixtures";

test.describe("product surfaces", () => {
  test("Command Center renders measured overview data", async ({ page, consoleErrors }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "System resilience overview" })).toBeVisible();
    await expect(page.getByText("SIMULATED DATA").filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText("MEAN RESILIENCE")).toBeVisible();
    await expect(page.getByText("PERSISTED RUNS", { exact: false }).first()).toBeVisible({
      timeout: 20_000,
    });
    expect(consoleErrors).toEqual([]);
  });

  test("Methodology states the simulation contract", async ({ page, consoleErrors }) => {
    await page.goto("/method");
    await expect(
      page.getByRole("heading", { name: "What FAULTLINE measures, and what it does not" }),
    ).toBeVisible();
    await expect(page.getByText("Discrete-event engine", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Ten injection kinds", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Simulated data, stated plainly")).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test("Architecture Studio loads a shipped example", async ({ page, consoleErrors }) => {
    await page.goto("/studio");
    await expect(page.getByRole("heading", { name: "Architecture Studio" })).toBeVisible();

    const exampleSelect = page.locator("select").first();
    await expect(exampleSelect.locator("option", { hasText: "Basic RAG system" })).toHaveCount(1, {
      timeout: 20_000,
    });
    await exampleSelect.selectOption({ label: "Basic RAG system" });
    await page.getByRole("button", { name: "Load example" }).click();

    await expect(page.getByText("Loaded Basic RAG system")).toBeVisible();
    await expect(page.getByText("LLM Provider").first()).toBeVisible();
    await expect(page.getByText("7 components", { exact: false }).first()).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });
});

test.describe("run and evidence flow", () => {
  test("Failure Injection Lab runs and exposes results", async ({ page, consoleErrors }) => {
    await page.goto("/lab?example=basic-rag");
    await expect(page.getByRole("heading", { name: "Failure Injection Lab" })).toBeVisible();

    const runButton = page.getByRole("button", { name: "Run simulation" }).first();
    await expect(runButton).toBeEnabled({ timeout: 30_000 });
    await runButton.click();

    await expect(page.getByText("Simulation queued")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("link", { name: "Open observatory" })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText("Success rate").first()).toBeVisible();
    await expect(page.getByText("Resilience").first()).toBeVisible();

    await page.getByRole("link", { name: "Open observatory" }).click();
    await expect(page.getByRole("heading", { name: /Basic RAG system|Vector DB latency storm/ }).first()).toBeVisible();
    await expect(page.getByText("Request flow")).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test("Reports download canonical JSON and Markdown", async ({ page, consoleErrors }) => {
    await page.goto("/reports");
    await expect(page.getByRole("heading", { name: "Experiment Reports" })).toBeVisible();

    const firstReport = page.locator('table a[href^="/reports/"]').first();
    await expect(firstReport).toBeVisible({ timeout: 20_000 });
    const href = await firstReport.getAttribute("href");
    expect(href).toBeTruthy();

    await firstReport.click();
    await expect(page.getByText("Reproducibility").first()).toBeVisible();
    await expect(page.getByText("Experiment configuration")).toBeVisible();

    const jsonLink = page.locator('a[href*="format=json"]').first();
    const markdownLink = page.locator('a[href*="format=markdown"]').first();
    const jsonHref = await jsonLink.getAttribute("href");
    const markdownHref = await markdownLink.getAttribute("href");
    expect(jsonHref).toBeTruthy();
    expect(markdownHref).toBeTruthy();
    const jsonResponse = await page.request.get(jsonHref!);
    const markdownResponse = await page.request.get(markdownHref!);

    expect(jsonResponse.ok()).toBeTruthy();
    expect(jsonResponse.headers()["content-type"]).toContain("application/json");
    expect((await jsonResponse.json()).simulation_id).toBeTruthy();
    expect(markdownResponse.ok()).toBeTruthy();
    expect(markdownResponse.headers()["content-type"]).toContain("text/markdown");
    expect(await markdownResponse.text()).toContain("FAULTLINE");
    expect(consoleErrors).toEqual([]);
  });

  test("A/B comparison resolves both sides and reports deltas", async ({ page, consoleErrors }) => {
    await page.goto("/compare");
    await expect(page.getByRole("heading", { name: "Architecture Comparison" })).toBeVisible();

    const firstSelect = page.locator("select").nth(0);
    const secondSelect = page.locator("select").nth(1);
    await expect(firstSelect).toHaveValue(/^arch:/, { timeout: 20_000 });
    await expect(secondSelect).toHaveValue(/^arch:/, { timeout: 20_000 });

    await page.getByRole("button", { name: "Run A/B" }).first().click();
    await expect(page.getByText("Comparison complete")).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText(/^Winner:/)).toBeVisible();
    await expect(page.getByText("Delta ledger")).toBeVisible();
    await expect(page.getByText("B minus A").first()).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });
});
