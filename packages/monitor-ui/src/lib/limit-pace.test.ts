import { describe, expect, it } from "vitest";

import {
  computeLimitPace,
  limitSamples,
  normalizeUsageLimits,
  type UsageLimitsPayload,
} from "./limit-pace";

const NOW = Date.parse("2026-12-02T12:00:00.000Z");

describe("computeLimitPace", () => {
  it("estimates ETA from two observed quota samples", () => {
    const pace = computeLimitPace(
      { used_percent: 50, reset_at: "2026-12-02T23:00:00.000Z" },
      {
        usedPercent: 40,
        observedAtMs: NOW - 2 * 3_600_000,
        resetAt: "2026-12-02T23:00:00.000Z",
      },
      NOW,
    );

    expect(pace).toMatchObject({
      usedPercent: 50,
      remainingPercent: 50,
      ratePerHour: 5,
      etaAt: "2026-12-02T22:00:00.000Z",
    });
  });

  it("falls back to the known quota window length", () => {
    const pace = computeLimitPace(
      {
        used_percent: 60,
        reset_at: "2026-12-02T14:00:00.000Z",
        limit_window_seconds: 5 * 3600,
      },
      null,
      NOW,
    );

    expect(pace?.ratePerHour).toBe(20);
    expect(pace?.etaAt).toBe("2026-12-02T14:00:00.000Z");
  });

  it("does not invent an ETA without enough evidence", () => {
    const pace = computeLimitPace(
      { used_percent: 25, reset_at: "2026-12-02T17:00:00.000Z" },
      null,
      NOW,
    );

    expect(pace).toMatchObject({
      usedPercent: 25,
      ratePerHour: null,
      etaAt: null,
    });
  });

  it("clamps provider percentages and reports an exhausted window immediately", () => {
    const pace = computeLimitPace({ used_percent: 140 }, null, NOW);

    expect(pace).toMatchObject({
      usedPercent: 100,
      remainingPercent: 0,
      etaAt: "2026-12-02T12:00:00.000Z",
    });
  });

  it("does not predict exhaustion after the current window resets", () => {
    const pace = computeLimitPace(
      { used_percent: 50, reset_at: "2026-12-02T13:00:00.000Z" },
      {
        usedPercent: 40,
        observedAtMs: NOW - 2 * 3_600_000,
        resetAt: "2026-12-02T13:00:00.000Z",
      },
      NOW,
    );

    expect(pace?.ratePerHour).toBe(5);
    expect(pace?.etaAt).toBeNull();
  });

  it("ignores samples from an older quota window", () => {
    const pace = computeLimitPace(
      { used_percent: 95, reset_at: "2026-12-02T17:00:00.000Z" },
      {
        usedPercent: 90,
        observedAtMs: NOW - 3_600_000,
        resetAt: "2026-12-02T11:00:00.000Z",
      },
      NOW,
    );

    expect(pace?.ratePerHour).toBeNull();
    expect(pace?.etaAt).toBeNull();
  });

  it("ignores a decrease caused by a quota reset", () => {
    const pace = computeLimitPace(
      { used_percent: 10, reset_at: "2026-12-02T17:00:00.000Z" },
      {
        usedPercent: 90,
        observedAtMs: NOW - 3_600_000,
        resetAt: "2026-12-02T11:00:00.000Z",
      },
      NOW,
    );

    expect(pace?.ratePerHour).toBeNull();
    expect(pace?.etaAt).toBeNull();
  });
});

describe("normalizeUsageLimits / limitSamples", () => {
  const payload: UsageLimitsPayload = {
    fetched_at: "2026-12-02T12:00:00.000Z",
    claude: {
      configured: true,
      plan_label: "Max",
      primary_window: {
        used_percent: 50,
        reset_at: "2026-12-02T17:00:00.000Z",
        limit_window_seconds: 18_000,
      },
    },
    codex: { configured: false, primary_window: { used_percent: 80 } },
    cursor: { configured: true, error: "token expired" },
    empty: { configured: true },
  };

  it("keeps configured quota windows and provider errors without leaking payload internals", () => {
    const providers = normalizeUsageLimits(payload, {}, NOW);

    expect(providers.map((provider) => provider.key)).toEqual([
      "claude",
      "cursor",
    ]);
    expect(providers[0]).toMatchObject({ label: "Claude", plan: "Max" });
    expect(providers[0]?.windows[0]?.pace.usedPercent).toBe(50);
    expect(providers[1]).toMatchObject({
      label: "Cursor",
      error: "token expired",
    });
  });

  it("records only the numbers needed for the next pace estimate", () => {
    expect(limitSamples(payload, NOW)).toEqual({
      "claude:primary_window": {
        usedPercent: 50,
        observedAtMs: NOW,
        resetAt: "2026-12-02T17:00:00.000Z",
      },
    });
  });
});
