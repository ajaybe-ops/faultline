import { describe, expect, it } from "vitest";

import {
  compact,
  ms,
  num,
  pct,
  pctRaw,
  percentDelta,
  seconds,
  shortId,
  signed,
  statusLabel,
  statusTone,
  usd,
} from "./format";

describe("number formatting", () => {
  it("formats integers with grouping and handles missing values", () => {
    expect(num(1234567)).toBe("1,234,567");
    expect(num(null)).toBe("—");
    expect(num(Number.NaN)).toBe("—");
  });

  it("formats ratios as percentages", () => {
    expect(pct(0.98765, 2)).toBe("98.77%");
    expect(pct(1)).toBe("100.0%");
    expect(pct(undefined)).toBe("—");
    expect(pctRaw(94.25, 1)).toBe("94.3%");
  });

  it("keeps latency units readable", () => {
    expect(ms(12.4)).toBe("12 ms");
    expect(ms(1500)).toBe("1.50 s");
    expect(ms(61_000)).toBe("61.0 s");
    expect(seconds(45)).toBe("45.0 s");
    expect(seconds(300)).toBe("5.0 min");
  });

  it("formats currency and deltas", () => {
    expect(usd(0)).toBe("$0");
    expect(usd(0.001234, 6)).toBe("$0.001234");
    expect(usd(0.000001)).toBe("$1.00e-6");
    expect(signed(2.345, 2, " pp")).toBe("+2.35 pp");
    expect(signed(-1, 1, "%")).toBe("-1.0%");
    expect(percentDelta(1.234)).toBe("+1.23 pp");
  });

  it("formats compact values and short ids", () => {
    expect(compact(1_500_000)).toBe("1.5M");
    expect(shortId("abcdef1234567890", 8)).toBe("abcdef12");
    expect(shortId("abc")).toBe("abc");
    expect(shortId(null)).toBe("—");
  });
});

describe("status formatting", () => {
  it("maps statuses to tones", () => {
    expect(statusTone("healthy")).toBe("green");
    expect(statusTone("degraded")).toBe("amber");
    expect(statusTone("failed")).toBe("red");
    expect(statusTone("recovering")).toBe("cyan");
    expect(statusTone("isolated")).toBe("red");
    expect(statusTone("unknown")).toBe("neutral");
  });

  it("humanizes status labels", () => {
    expect(statusLabel("half_open")).toBe("Half Open");
    expect(statusLabel("healthy")).toBe("Healthy");
  });
});
