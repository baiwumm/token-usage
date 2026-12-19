"use strict";

// Table-driven collector fixtures + the "every source is accounted for" guard
// (docs/archive/plan-2026-12-19-source-parity.md §3–4).
//
// The guard exists because a new provider used to be addable with no test at
// all (prime-agent shipped a parser but no AUTO_SYNC_SOURCES entry). Now every
// id in AUTO_SYNC_SOURCES must either have a fixture here or be named in one of
// the other test files — otherwise CI fails and points at the source.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const { AUTO_SYNC_SOURCES } = require("../src/commands/sync");
const { entries } = require("./fixtures/registry");
const { createFixtureContext, readQueueRows } = require("./support/fixture-home");

const registryIds = new Set(entries.map((entry) => entry.id));

test("every auto-sync source is covered by a fixture or another test", () => {
  const testDir = __dirname;
  const self = path.basename(__filename);
  const corpus = [];
  for (const name of fs.readdirSync(testDir)) {
    if (!name.endsWith(".test.js") || name === self) continue;
    corpus.push(fs.readFileSync(path.join(testDir, name), "utf8"));
  }
  // Nested test dirs (e.g. test/contract) count too.
  for (const sub of fs.readdirSync(testDir, { withFileTypes: true })) {
    if (!sub.isDirectory()) continue;
    for (const name of fs.readdirSync(path.join(testDir, sub.name))) {
      if (!name.endsWith(".test.js")) continue;
      corpus.push(fs.readFileSync(path.join(testDir, sub.name, name), "utf8"));
    }
  }
  const haystack = corpus.join("\n");
  const missing = [...AUTO_SYNC_SOURCES]
    .filter((id) => !registryIds.has(id) && !haystack.includes(id))
    .sort();
  assert.deepEqual(
    missing,
    [],
    `sources with neither a fixture nor a test: ${missing.join(", ")}`,
  );
});

test("fixture registry has no duplicate ids and no unknown source", () => {
  const seen = new Set();
  for (const entry of entries) {
    assert.ok(AUTO_SYNC_SOURCES.has(entry.id), `unknown source id: ${entry.id}`);
    assert.ok(!seen.has(entry.id), `duplicate fixture for ${entry.id}`);
    seen.add(entry.id);
  }
});

for (const entry of entries) {
  test(`fixture: ${entry.id}`, async () => {
    const ctx = createFixtureContext();
    try {
      await entry.setup(ctx);
      const result = await entry.run(ctx);
      const rows = readQueueRows(ctx.queuePath);
      await entry.assert(rows, ctx, result);
      if (entry.idempotent !== false) {
        await entry.run(ctx);
        const again = readQueueRows(ctx.queuePath);
        assert.equal(
          again.length,
          rows.length,
          `a second run appended ${again.length - rows.length} extra rows`,
        );
      }
    } finally {
      ctx.cleanup();
    }
  });
}