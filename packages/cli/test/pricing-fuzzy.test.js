"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const { lookupPricing } = require("../src/lib/pricing/matcher");

const rates = (input, output) => ({ input, output, cache_read: 0, cache_write: 0 });

function curated() {
  return {
    exact: {
      base: rates(1, 2),
      scoped: rates(3, 4),
      "dot-base": rates(5, 6),
    },
    alias: { auto: "base" },
    fuzzy: [
      { match: "missing-ref", ref: "does-not-exist" },
      { match: "vendor/", ref: "base" },
      { match: "vendor/special/", ref: "scoped" },
      { match: "glm-5.1", ref: "dot-base" },
    ],
    source_exact: {
      acode: { "vendor/special/model": rates(7, 8) },
    },
  };
}

test("source-exact pricing wins over global exact, alias and fuzzy matches", () => {
  const result = lookupPricing("vendor/special/model", {
    source: "acode",
    curated: curated(),
    litellm: {},
  });

  assert.equal(result.hit, true);
  assert.equal(result.source, "curated:source-exact");
  assert.deepEqual(result.value, rates(7, 8));
});

test("fuzzy matches are ordered and broken references are ignored", () => {
  const result = lookupPricing("vendor/special/model", {
    curated: curated(),
    litellm: {},
  });

  assert.equal(result.hit, true);
  assert.equal(result.source, "curated:fuzzy");
  assert.deepEqual(result.value, rates(1, 2), "the first matching fuzzy entry wins");
});

test("dot-restored model ids can match dotted fuzzy keys", () => {
  const result = lookupPricing("glm-5-1-0-preview", {
    curated: curated(),
    litellm: {},
  });

  assert.equal(result.hit, true);
  assert.equal(result.source, "curated:fuzzy");
  assert.deepEqual(result.value, rates(5, 6));
});

test("aliases resolve before fuzzy fallback", () => {
  const result = lookupPricing("auto", {
    curated: curated(),
    litellm: {},
  });

  assert.equal(result.hit, true);
  assert.equal(result.source, "curated:alias");
  assert.deepEqual(result.value, rates(1, 2));
});
