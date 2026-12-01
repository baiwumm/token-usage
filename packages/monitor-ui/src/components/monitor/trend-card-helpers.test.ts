import type { UsagePoint } from "../../lib/monitor";

import { describe, expect, it } from "vitest";

import { toTrendPoint } from "./trend-card-helpers";

const point = (overrides: Partial<UsagePoint> = {}): UsagePoint => ({
  key: "2026-12-01",
  tokens: 120,
  costUsd: 1.5,
  conversations: 3,
  cacheTokens: 40,
  inputTokens: 60,
  outputTokens: 20,
  ...overrides,
});

describe("toTrendPoint", () => {
  it("压缩日键为 MM-DD（YYYY-MM-DD 长度为 10）", () => {
    expect(toTrendPoint(point()).label).toBe("12-01");
  });

  it("月键保留完整年月，跨年同月不冲突（T1.8 修复点）", () => {
    expect(toTrendPoint(point({ key: "2026-11" })).label).toBe("2026-11");
    expect(toTrendPoint(point({ key: "2025-11" })).label).toBe("2025-11");
  });

  it("逐字段映射 token 构成与成本", () => {
    const mapped = toTrendPoint(point());

    expect(mapped).toEqual({
      key: "2026-12-01",
      label: "12-01",
      tokens: 120,
      cost: 1.5,
      conversations: 3,
      input: 60,
      cached: 40,
      output: 20,
    });
  });
});
