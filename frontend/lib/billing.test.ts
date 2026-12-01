import { describe, expect, it } from "vitest";

import { formatCredits, isLocalApi, isPaidPlan, loadUsage, planLabel } from "./billing";

describe("billing", () => {
  it("recognises every loopback spelling as local", () => {
    expect(isLocalApi("http://localhost:8000")).toBe(true);
    expect(isLocalApi("http://127.0.0.1:8000")).toBe(true);
    expect(isLocalApi("http://[::1]:8000")).toBe(true);
    expect(isLocalApi("https://faultline-api.onrender.com")).toBe(false);
  });

  it("returns null in local mode without calling the network", async () => {
    await expect(loadUsage("http://localhost:8000")).resolves.toBeNull();
    await expect(loadUsage("http://127.0.0.1:8000")).resolves.toBeNull();
  });

  it("formats credits and plan names", () => {
    expect(formatCredits(0)).toBe("0");
    expect(formatCredits(2000)).toBe("2,000");
    expect(planLabel("free")).toBe("Free");
    expect(planLabel("pro")).toBe("Pro");
    expect(planLabel("team")).toBe("Team");
    expect(planLabel("unknown")).toBe("Free");
    expect(isPaidPlan("pro")).toBe(true);
    expect(isPaidPlan("free")).toBe(false);
  });
});
