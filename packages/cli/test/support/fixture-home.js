"use strict";

// Per-source fixture harness (docs/archive/plan-2026-12-19-source-parity.md §3).
//
// Every collector test needs an isolated HOME: providers read `~/.claude`,
// `%APPDATA%/...`, `XDG_CONFIG_HOME`, ... so a shared process-wide environment
// would let one fixture leak into another. `createFixtureContext()` builds a
// throwaway tree, points every home-ish variable at it, and restores the real
// environment afterwards.
//
// Registry entries (test/fixtures/*.js) receive this context:
//
//   ctx.dir             temp root (also HOME)
//   ctx.home            alias of ctx.dir
//   ctx.env             the env object with the overrides applied
//   ctx.queuePath       where the collector should append hourly rows
//   ctx.cursors         a fresh cursors object (persist across run() calls)
//   ctx.projectQueuePath  project-level queue path (some parsers write it)
//   ctx.cleanup()       restore env + delete the tree
//
// `setup(ctx)` writes the synthetic files/SQLite DB, `run(ctx)` calls the real
// parser, `assert(rows, ctx, result)` checks the queued rows.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ENV_KEYS = [
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
];

function createFixtureContext(prefix = "tokenusage-fixture-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const home = dir;
  const appData = path.join(dir, "AppData", "Roaming");
  const localAppData = path.join(dir, "AppData", "Local");
  const xdgConfig = path.join(dir, ".config");
  const xdgData = path.join(dir, ".local", "share");
  const xdgCache = path.join(dir, ".cache");
  for (const target of [appData, localAppData, xdgConfig, xdgData, xdgCache]) {
    fs.mkdirSync(target, { recursive: true });
  }

  // Snapshot the whole environment: fixtures may set their own provider
  // overrides (TOKENUSAGE_*, KILO_HOME, ...), and a leaked key would silently
  // point the next fixture at this temp tree.
  const snapshot = { ...process.env };
  const saved = new Map();
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.APPDATA = appData;
  process.env.LOCALAPPDATA = localAppData;
  process.env.XDG_CONFIG_HOME = xdgConfig;
  process.env.XDG_DATA_HOME = xdgData;
  process.env.XDG_CACHE_HOME = xdgCache;

  return {
    dir,
    home,
    env: process.env,
    appData,
    localAppData,
    xdgConfig,
    xdgData,
    queuePath: path.join(dir, "queue.jsonl"),
    projectQueuePath: path.join(dir, "project-queue.jsonl"),
    cursors: {},
    cleanup() {
      for (const key of Object.keys(process.env)) {
        if (!(key in snapshot)) delete process.env[key];
      }
      for (const [key, value] of Object.entries(snapshot)) {
        if (process.env[key] !== value) process.env[key] = value;
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function readQueueRows(queuePath) {
  if (!fs.existsSync(queuePath)) return [];
  return fs
    .readFileSync(queuePath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

module.exports = { createFixtureContext, readQueueRows, ENV_KEYS };