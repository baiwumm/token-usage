#!/usr/bin/env node
// Brand logos live once in assets/brand-logos/ and are mirrored into each
// consumer app's public/brand-logos/ before dev/build/verify. The generated
// public copies are gitignored so there is one source of truth to edit.
//
// Usage:
//   node scripts/sync-brand-logos.mjs            # sync all three targets
//   node scripts/sync-brand-logos.mjs web        # sync one target
//   node scripts/sync-brand-logos.mjs web desktop monitor-ui

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = path.join(root, "assets", "brand-logos");
const TARGETS = {
  web: path.join(root, "apps", "web", "public", "brand-logos"),
  desktop: path.join(root, "apps", "desktop", "public", "brand-logos"),
  "monitor-ui": path.join(root, "packages", "monitor-ui", "public", "brand-logos"),
};

const requested = process.argv.slice(2);
if (requested.length === 0) requested.push(...Object.keys(TARGETS));
const unknown = requested.filter((name) => !TARGETS[name]);
if (unknown.length > 0) {
  console.error(`Unknown brand-logos target: ${unknown.join(", ")}`);
  process.exit(2);
}
if (!existsSync(sourceDir) || !statSync(sourceDir).isDirectory()) {
  console.error(`Canonical brand-logos directory not found: ${sourceDir}`);
  process.exit(1);
}

const files = readdirSync(sourceDir, { withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name)
  .sort();
const fileSet = new Set(files);
let copied = 0;
let removed = 0;
let unchanged = 0;

for (const name of requested) {
  const targetDir = TARGETS[name];
  mkdirSync(targetDir, { recursive: true });
  for (const existing of readdirSync(targetDir, { withFileTypes: true })) {
    if (!existing.isFile() || fileSet.has(existing.name)) continue;
    rmSync(path.join(targetDir, existing.name), { force: true });
    removed += 1;
  }
  for (const file of files) {
    const from = path.join(sourceDir, file);
    const to = path.join(targetDir, file);
    if (existsSync(to) && readFileSync(from).equals(readFileSync(to))) {
      unchanged += 1;
      continue;
    }
    cpSync(from, to);
    copied += 1;
  }
}

const changed = copied + removed > 0;
console.log(
  `brand-logos: ${files.length} files -> ${requested.join(", ")} ` +
    `(${changed ? `copied ${copied}, removed ${removed}, unchanged ${unchanged}` : "up to date"})`,
);
