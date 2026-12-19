#!/usr/bin/env node
// Regenerate the three bundled LiteLLM price seeds (docs/archive/plan-2026-12-19-source-parity.md §2).
//
//   node scripts/admin/sync-pricing.mjs            # fetch + write all three copies
//   node scripts/admin/sync-pricing.mjs --check    # fetch + compare, exit 1 on drift
//   node scripts/admin/sync-pricing.mjs --summary <path>   # write a human diff summary
//
// The seed is a *fallback* for offline / first-run pricing: at runtime the CLI,
// the web app and monitor-ui upgrade it from a 24h on-disk cache or the live
// LiteLLM JSON. Keeping the bundled copy fresh means the very first launch and
// air-gapped deployments price new models correctly.
//
// Only the four cost fields are kept (input / output / cache read / cache
// write), matching the existing 3,930-entry snapshot. Entries that carry none
// of them are dropped; embedding, image and zero-priced rows are kept on
// purpose — the read-time matcher decides what is billable, not this script.
//
// `curated-overrides.json` and the web-only `selfhost-overrides.json` are
// manual price sources of record and are never touched here.

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const UPSTREAM =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Every consumer ships its own copy under its own file name. */
const TARGETS = [
  { label: "cli", file: path.join(ROOT, "packages/cli/src/lib/pricing/seed-snapshot.json") },
  { label: "web", file: path.join(ROOT, "apps/web/src/lib/pricing/seed-snapshot.json") },
  { label: "monitor-ui", file: path.join(ROOT, "packages/monitor-ui/src/lib/pricing-seed.json") },
];

const COST_FIELDS = [
  "input_cost_per_token",
  "output_cost_per_token",
  "cache_read_input_token_cost",
  "cache_creation_input_token_cost",
];

function parseArgs(argv) {
  const options = { check: false, summary: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--check") options.check = true;
    else if (arg === "--summary") options.summary = argv[(index += 1)] || null;
    else if (arg.startsWith("--summary=")) options.summary = arg.slice("--summary=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function pickCostFields(entry) {
  const picked = {};
  for (const field of COST_FIELDS) {
    const value = entry?.[field];
    if (typeof value === "number" && Number.isFinite(value)) picked[field] = value;
  }
  return picked;
}

/** Returns the compact, `_meta`-first JSON text for a parsed upstream payload. */
function buildSeed(rawText, payload) {
  const kept = {};
  let dropped = 0;
  for (const [key, entry] of Object.entries(payload)) {
    if (key === "_meta" || !entry || typeof entry !== "object") continue;
    const picked = pickCostFields(entry);
    if (Object.keys(picked).length === 0) {
      dropped += 1;
      continue;
    }
    kept[key] = picked;
  }
  const count = Object.keys(kept).length;
  const meta = {
    source: UPSTREAM,
    generated_at: new Date().toISOString(),
    upstream_sha256: createHash("sha256").update(rawText).digest("hex"),
    kept_models: count,
  };
  // JSON.stringify keeps insertion order, so `_meta` stays first like the
  // existing snapshot. Compact (one line) to keep the npm package small.
  return { text: JSON.stringify({ _meta: meta, ...kept }), count, dropped, meta, models: kept };
}

function withoutVolatileMeta(json) {
  if (!json || typeof json !== "object") return json;
  const { _meta, ...rest } = json;
  if (!_meta || typeof _meta !== "object") return rest;
  const { generated_at, ...stableMeta } = _meta;
  return { _meta: stableMeta, ...rest };
}

function summarise(oldPayload, newPayload) {
  const oldKeys = new Set(Object.keys(oldPayload || {}).filter((key) => key !== "_meta"));
  const newKeys = new Set(Object.keys(newPayload || {}).filter((key) => key !== "_meta"));
  const added = [...newKeys].filter((key) => !oldKeys.has(key));
  const removed = [...oldKeys].filter((key) => !newKeys.has(key));
  const changed = [];
  for (const key of newKeys) {
    if (!oldKeys.has(key)) continue;
    const before = oldPayload[key];
    const after = newPayload[key];
    for (const field of COST_FIELDS) {
      const a = before?.[field];
      const b = after?.[field];
      // Presence matters too: a field added or dropped is a rate change even
      // when the other side is undefined.
      if (a !== b) {
        changed.push({ model: key, field, before: a, after: b });
        break;
      }
    }
  }
  const lines = [
    `LiteLLM seed diff: **+${added.length} added**, **-${removed.length} removed**, **${changed.length} re-priced**`,
    "",
  ];
  if (added.length) lines.push(`New models: ${added.slice(0, 20).join(", ")}${added.length > 20 ? " …" : ""}`, "");
  if (removed.length) lines.push(`Removed: ${removed.slice(0, 20).join(", ")}${removed.length > 20 ? " …" : ""}`, "");
  if (changed.length) {
    lines.push("Re-priced (first 20):", "");
    for (const item of changed.slice(0, 20)) {
      const perMillion = (value) =>
        typeof value === "number" ? `$${(value * 1_000_000).toFixed(4)}/MTok` : "—";
      lines.push(`- \`${item.model}\` ${item.field}: ${perMillion(item.before)} → ${perMillion(item.after)}`);
    }
    if (changed.length > 20) lines.push(`- … ${changed.length - 20} more`);
  }
  return lines.join("\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  const response = await fetch(UPSTREAM, {
    headers: { "user-agent": "token-usage-pricing-sync" },
  });
  if (!response.ok) throw new Error(`upstream fetch failed: HTTP ${response.status}`);
  const rawText = await response.text();
  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch (error) {
    throw new Error(`upstream JSON parse failed: ${error.message}`);
  }

  const seed = buildSeed(rawText, payload);
  console.log(`upstream entries parsed; kept ${seed.count}, dropped ${seed.dropped}`);
  if (seed.count < 1000) throw new Error(`refusing to write a suspiciously small seed (${seed.count})`);

  const freshPayload = JSON.parse(seed.text);
  let drifted = false;
  let firstOld = null;
  for (const target of TARGETS) {
    let currentText = null;
    try {
      currentText = await fs.readFile(target.file, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (currentText === null) {
      drifted = true;
      continue;
    }
    let current;
    try {
      current = JSON.parse(currentText);
    } catch {
      current = null;
    }
    // Compare without generated_at: a new timestamp alone is not a change and
    // must not make every weekly run open a PR (or leave the PR body missing).
    const differs =
      JSON.stringify(withoutVolatileMeta(current)) !==
      JSON.stringify(withoutVolatileMeta(freshPayload));
    if (differs) {
      drifted = true;
      if (firstOld === null && current) firstOld = current;
    }
  }

  if (drifted && !options.check) {
    for (const target of TARGETS) {
      await fs.writeFile(target.file, seed.text, "utf8");
      console.log(`wrote ${path.relative(ROOT, target.file)}`);
    }
  } else if (!options.check) {
    console.log("seed unchanged; left all three files untouched");
  }

  if (options.summary && (drifted || firstOld)) {
    await fs.writeFile(
      options.summary,
      firstOld ? summarise(firstOld, seed.models) : "LiteLLM price seed created for the first time.",
      "utf8",
    );
    console.log(`wrote ${options.summary}`);
  }

  if (options.check) {
    console.log(drifted ? "seed is STALE" : "seed is fresh");
    process.exitCode = drifted ? 1 : 0;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});