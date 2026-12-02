import assert from "node:assert/strict";
import { test } from "node:test";

import {
  findSourceFromReadme,
  pickSnapshotKeys,
  validateSnapshot,
} from "../scripts/sync-snapshot.mjs";

function validPayload() {
  return {
    schemaVersion: 1,
    fetchedAt: "2026-12-02T00:00:00.000Z",
    totals: { tokens: 123, costUsd: 0.5, activeDays: 1 },
    meta: { sourceCount: 1, modelCount: 1, longestStreakDays: 1 },
    heatmap: {
      from: "2026-12-01",
      to: "2026-12-01",
      activeDays: 1,
      cells: [["2026-12-01", 123, 1]],
    },
    sources: [{ label: "Codex", tokens: 123, share: 1 }],
    models: [{ label: "test-model", tokens: 123 }],
    series: [123],
  };
}

test("snapshot source prefers the public-page token over the badge token", () => {
  const source = findSourceFromReadme(`
    [badge](https://app.example.test/api/badge?token=tu_badge_aaaaaaaa)
    [page](https://app.example.test/u/tu_page_bbbbbbbb)
  `);

  assert.deepEqual(source, {
    origin: "https://app.example.test",
    token: "tu_page_bbbbbbbb",
  });
});

test("snapshot source falls back to the legacy badge token", () => {
  assert.deepEqual(
    findSourceFromReadme("https://app.example.test/api/badge?token=tu_badge_aaaaaaaa"),
    { origin: "https://app.example.test", token: "tu_badge_aaaaaaaa" },
  );
  assert.equal(findSourceFromReadme("no public links"), null);
});

test("snapshot validation accepts a complete payload", () => {
  assert.equal(validateSnapshot(validPayload()), null);
});

test("snapshot validation rejects bad schema, cells and rankings", () => {
  assert.equal(validateSnapshot({ ...validPayload(), schemaVersion: 2 }), "schema");
  assert.equal(
    validateSnapshot({
      ...validPayload(),
      heatmap: { ...validPayload().heatmap, cells: [["2026-12-01", "123", 1]] },
    }),
    "cells",
  );
  assert.equal(
    validateSnapshot({ ...validPayload(), sources: [{ label: "Codex", tokens: "123", share: 1 }] }),
    "sources",
  );
});

test("snapshot writer keeps only the consumed keys", () => {
  const picked = pickSnapshotKeys({ ...validPayload(), schemaVersion: 1, private: "drop me" });

  assert.deepEqual(Object.keys(picked), [
    "fetchedAt",
    "totals",
    "meta",
    "heatmap",
    "sources",
    "models",
    "series",
  ]);
  assert.equal(picked.private, undefined);
  assert.equal(picked.schemaVersion, undefined);
});
