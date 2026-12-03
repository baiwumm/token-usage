import { afterEach, describe, expect, it, vi } from "vitest";

import {
  computeRowCost,
  ensurePricingOverlay,
  getPricingRevision,
  resetPricingForTests,
} from "./pricing";

// T2.6（2026-12-01 审计）：overlay 变更必须失效行级成本缓存——这是 T2.1
// 修复的行为钉（此前 changed 分支只清 negativeCache，computeRowCost 的
// WeakMap 按对象身份续用旧费率）。用真 fetch mock 走完整 ensure 链路：
// r1 定价 $1/M → 记忆化；TTL 过期后 r2 定价 $10/M → 同一行对象必须重算。
function overlayResponse(exact: Record<string, unknown>, revision: string) {
  return new Response(JSON.stringify({ revision, overlay: { exact } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const ROW = {
  source: "codex",
  model: "tu-pricing-test-model",
  input_tokens: 1_000_000,
  cached_input_tokens: 0,
  cache_creation_input_tokens: 0,
  output_tokens: 0,
  reasoning_output_tokens: 0,
  total_tokens: 1_000_000,
};

describe("computeRowCost overlay invalidation", () => {
  afterEach(() => {
    resetPricingForTests();
    vi.restoreAllMocks();
  });

  it("同一行对象在 overlay 变更后按新费率重算", async () => {
    const cheap = vi.fn(async () =>
      overlayResponse(
        { "tu-pricing-test-model": { input: 1, output: 2 } },
        "r1",
      ),
    );

    await ensurePricingOverlay({
      baseUrl: "https://pricing.test",
      fetchImpl: cheap as unknown as typeof fetch,
      now: () => 1_000_000,
      ttlMs: 1,
    });
    const revisionBefore = getPricingRevision();
    const before = computeRowCost(ROW);

    expect(before).toBe(1); // 1M input × $1/M，且已写入行级 WeakMap

    // fetchedAt=1_000_000、now=1_000_002、ttl=1 → 过期重拉 r2。
    const pricey = vi.fn(async () =>
      overlayResponse(
        { "tu-pricing-test-model": { input: 10, output: 2 } },
        "r2",
      ),
    );

    await ensurePricingOverlay({
      baseUrl: "https://pricing.test",
      fetchImpl: pricey as unknown as typeof fetch,
      now: () => 1_000_002,
      ttlMs: 1,
    });

    expect(getPricingRevision()).toBe(revisionBefore + 1);
    expect(computeRowCost(ROW)).toBe(10); // 未失效缓存时这里会仍是 1
    expect(pricey).toHaveBeenCalledTimes(1);
    expect(cheap).toHaveBeenCalledTimes(1);
  });

  it("prices step-5 without double-billing reasoning for stepcode", () => {
    const withReasoning = computeRowCost({
      source: "stepcode",
      model: "step-5",
      input_tokens: 1_000_000,
      cached_input_tokens: 2_000_000,
      cache_creation_input_tokens: 0,
      output_tokens: 100_000,
      reasoning_output_tokens: 80_000,
      total_tokens: 3_100_000,
    });
    const withoutReasoning = computeRowCost({
      source: "stepcode",
      model: "step-5",
      input_tokens: 1_000_000,
      cached_input_tokens: 2_000_000,
      cache_creation_input_tokens: 0,
      output_tokens: 100_000,
      reasoning_output_tokens: 0,
      total_tokens: 3_100_000,
    });

    expect(withReasoning).toBeCloseTo(1 + 0.2 + 0.27, 10);
    expect(withReasoning).toBe(withoutReasoning);
  });
});
