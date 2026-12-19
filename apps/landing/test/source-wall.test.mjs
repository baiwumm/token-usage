import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  COLLECTOR_SOURCE_COUNT,
  LANDING_SOURCES,
  tileColorFor,
} from "../src/lib/sources.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const logoDir = path.join(root, "public", "brand-logos");

test("source wall lists every canonical brand once and matches the collector count", () => {
  assert.equal(COLLECTOR_SOURCE_COUNT, 70);
  assert.equal(LANDING_SOURCES.length, 67);
  assert.equal(new Set(LANDING_SOURCES.map((s) => s.id)).size, 67);
  assert.equal(new Set(LANDING_SOURCES.map((s) => s.label)).size, 67);
});

test("every source wall logo exists and the tile fallback stays deterministic", () => {
  assert.ok(LANDING_SOURCES.every((s) => typeof s.logo === "string"));
  for (const source of LANDING_SOURCES) {
    assert.ok(source.logo.startsWith("/brand-logos/"), source.id);
    const file = path.join(logoDir, source.logo.replace("/brand-logos/", ""));
    assert.ok(fs.existsSync(file), `missing logo for ${source.id}: ${source.logo}`);
  }
  assert.match(tileColorFor("Unknown Source"), /^#[0-9a-f]{6}$/);
});
