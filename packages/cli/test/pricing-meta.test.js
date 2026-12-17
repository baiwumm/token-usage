"use strict";

// A3 (docs/archive/upstream-2026-11-03.md): `status --json` exposes pricing
// data provenance + staleness via getPricingMeta(). This guards the accessor's
// shape so the status payload never silently loses the block.

const assert = require("node:assert/strict");
const { test } = require("node:test");

const { getPricingMeta, getModelPricingInfo, computeRowCost } = require("../src/lib/pricing");

test("getPricingMeta exposes source, seed age and curated counts", () => {
  const meta = getPricingMeta();
  assert.equal(typeof meta.source, "string");
  assert.ok(meta.source.length > 0, "pricing source must be set (seed sync load)");
  assert.ok(
    typeof meta.seed_generated_at === "string" && !Number.isNaN(Date.parse(meta.seed_generated_at)),
    `seed_generated_at must be an ISO timestamp, got ${meta.seed_generated_at}`,
  );
  assert.ok(meta.litellm_models > 2000, `seed snapshot should carry 2k+ models, got ${meta.litellm_models}`);
  assert.ok(meta.curated_exact > 0, "curated exact overrides must be counted");
  assert.ok(meta.curated_fuzzy > 0, "curated fuzzy overrides must be counted");
});

// The 2026-11-03 gap-fill pair (plan §7): both were real seven-figure-token
// misses in the local queue; pin their curated resolution so a future cleanup
// cannot silently drop them back to unpriced.
test("u2-flash and step-5-preview resolve via curated exact", () => {
  const u2 = getModelPricingInfo("u2-flash", { source: "dsh" });
  assert.equal(u2.status, "priced");
  assert.equal(u2.source, "curated:exact");
  assert.deepEqual(
    { input: u2.input, output: u2.output, cache_read: u2.cache_read },
    { input: 0.14, output: 0.28, cache_read: 0.03 },
  );
  const step = getModelPricingInfo("step-5-preview", { source: "pi-stepfun" });
  assert.equal(step.status, "priced");
  assert.equal(step.source, "curated:exact");
  assert.deepEqual(
    { input: step.input, output: step.output, cache_read: step.cache_read },
    { input: 1, output: 2.7, cache_read: 0.1 },
  );
  const step5 = getModelPricingInfo("step-5", { source: "stepcode" });
  assert.equal(step5.status, "priced");
  assert.equal(step5.source, "curated:exact");
  assert.deepEqual(
    { input: step5.input, output: step5.output, cache_read: step5.cache_read, cache_write: step5.cache_write },
    { input: 1, output: 2.7, cache_read: 0.1, cache_write: 1 },
  );
  // StepCode folds reasoning into output; computeRowCost must not double-bill it.
  const costWithReasoning = computeRowCost({
    source: "stepcode",
    model: "step-5",
    input_tokens: 1_000_000,
    cached_input_tokens: 2_000_000,
    cache_creation_input_tokens: 0,
    output_tokens: 100_000,
    reasoning_output_tokens: 80_000,
  });
  const costWithoutReasoning = computeRowCost({
    source: "stepcode",
    model: "step-5",
    input_tokens: 1_000_000,
    cached_input_tokens: 2_000_000,
    cache_creation_input_tokens: 0,
    output_tokens: 100_000,
    reasoning_output_tokens: 0,
  });
  assert.ok(Math.abs(costWithReasoning - (1 + 0.2 + 0.27)) < 1e-9);
  assert.equal(costWithReasoning, costWithoutReasoning);
});

// Qwen Work CN routes GLM-5.4 through its bundled harness; pin the Z.ai /
// OpenRouter list price (verified 2026-12-15) so Qwen Work cost is not zero.
test("glm-5.4 resolves via curated exact and fuzzy for versioned ids", () => {
  const exact = getModelPricingInfo("glm-5.4", { source: "qwenwork" });
  assert.equal(exact.status, "priced");
  assert.equal(exact.source, "curated:exact");
  assert.deepEqual(
    { input: exact.input, output: exact.output, cache_read: exact.cache_read },
    { input: 1.4, output: 4.4, cache_read: 0.26 },
  );
  const versioned = getModelPricingInfo("glm-5.4-261123", { source: "qwenwork" });
  assert.equal(versioned.status, "priced");
  assert.equal(versioned.source, "curated:fuzzy");
});

// Loomy desktop reports the vendor model id from its own config, not the
// harness. `deepseek-v4.1-flash-1017` is what a live DB carried; the curated
// fuzzy rule for the `deepseek-v4.1-flash` family is what prices it (cost stays
// the ordinary token × list price estimate, same as every other local source).
test("loomy deepseek-v4.1-flash-1017 resolves via curated fuzzy", () => {
  const info = getModelPricingInfo("deepseek-v4.1-flash-1017", { source: "loomy" });
  assert.equal(info.status, "priced");
  assert.equal(info.source, "curated:fuzzy");
  assert.deepEqual(
    { input: info.input, output: info.output, cache_read: info.cache_read },
    { input: 0.3, output: 1.2, cache_read: 0.006 },
  );
});

// Scix routes its own vendor models (玻尔·科学空间 membership, not per-token
// billing). `dsflash-high` is the internal id a live DB carried (UI label
// "DeepSeek V4.1 Flash 1214"); the LiteLLM suffix strip lands on "dsflash",
// which has no entry either, so the row stays deliberately unpriced and the
// doctor surfaces it via the pricing.coverage warn (same discipline as
// freebuff's unknown model).
// JoyCode desktop reports Codex-style usage where reasoning is already inside
// output_tokens. The model id carries JoyCode's `-agent` suffix; the curated
// fuzzy rule for the deepseek-v4.1-flash family still prices it. Reasoning
// must not be billed a second time.
test("joycode reasoning stays inside output and deepseek agent id resolves via curated fuzzy", () => {
  const info = getModelPricingInfo("DeepSeek-V4.1-Flash-1017-agent", { source: "joycode" });
  assert.equal(info.status, "priced");
  assert.equal(info.source, "curated:fuzzy");
  assert.deepEqual(
    { input: info.input, output: info.output, cache_read: info.cache_read },
    { input: 0.3, output: 1.2, cache_read: 0.006 },
  );
  const base = {
    source: "joycode",
    model: "DeepSeek-V4.1-Flash-1017-agent",
    input_tokens: 1000,
    cached_input_tokens: 0,
    cache_creation_input_tokens: 0,
    output_tokens: 100,
  };
  const withReasoning = computeRowCost({ ...base, reasoning_output_tokens: 80 });
  const withoutReasoning = computeRowCost({ ...base, reasoning_output_tokens: 0 });
  assert.ok(Math.abs(withReasoning - withoutReasoning) < 1e-12);
});

test("new source models resolve or stay unpriced as expected", () => {
  const catPaw = getModelPricingInfo("DeepSeek-V4.1-Flash", { source: "catpaw" });
  assert.equal(catPaw.status, "priced");
  const sclaw = getModelPricingInfo("SCNet-Max", { source: "sclaw" });
  assert.equal(sclaw.status, "unpriced");
  const sensenova = getModelPricingInfo("sn-sensenova-6-9-flash", { source: "office-raccoon" });
  assert.equal(sensenova.status, "unpriced");
  const particle = getModelPricingInfo("particle", { source: "free-pi" });
  assert.equal(particle.status, "unpriced");
});

test("scix dsflash-high stays unpriced for the coverage warn", () => {
  const info = getModelPricingInfo("dsflash-high", { source: "scix" });
  assert.equal(info.status, "unpriced");
  assert.deepEqual(
    { input: info.input, output: info.output, cache_read: info.cache_read, cache_write: info.cache_write },
    { input: 0, output: 0, cache_read: 0, cache_write: 0 },
  );
});

// Free preview aliases and free SKUs must resolve to an explicit $0 instead of
// staying unpriced (which would add the ">= lower bound" caveat to totals).
test("free preview aliases and free suffixes stay at $0", () => {
  const cases = [
    ["space-bunny", "dsh"],
    ["union-alpha", "opencode"],
    ["mimo-v2.6-flash:free", "dsh"],
    ["conatus-free", "dsh"],
  ];

  for (const [model, source] of cases) {
    const info = getModelPricingInfo(model, { source });
    assert.equal(info.status, "free", `${model} should be free`);
    assert.deepEqual(
      { input: info.input, output: info.output, cache_read: info.cache_read, cache_write: info.cache_write },
      { input: 0, output: 0, cache_read: 0, cache_write: 0 },
      `${model} must price at zero`,
    );
  }
});
