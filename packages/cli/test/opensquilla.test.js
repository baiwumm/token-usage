"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  resolveOpenSquillaDbPaths,
  readOpenSquillaUsageRows,
  parseOpenSquillaIncremental,
} = require("../src/lib/opensquilla");

// `node:sqlite` ships with Node 22.5+; older runtimes (and the CLI's own
// supported range) may not expose it, so the DB-backed tests are skipped there.
let DatabaseSync;
try {
  ({ DatabaseSync } = require("node:sqlite"));
} catch {
  /* older Node */
}

function withTempDir(t, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-opensquilla-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return run(dir);
}

function readQueue(queuePath) {
  if (!fs.existsSync(queuePath)) return [];
  return fs
    .readFileSync(queuePath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((row) => row.total_tokens > 0);
}

// Mirrors the shipped schema: `usage_events` is the settled ledger header and
// `usage_event_items` holds one row per model call inside an event.
function createLedger(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE usage_events (
      event_id TEXT PRIMARY KEY,
      status TEXT,
      completed_at_ms INTEGER,
      model TEXT
    );
    CREATE TABLE usage_event_items (
      event_id TEXT,
      ordinal INTEGER,
      model TEXT,
      input_tokens INTEGER,
      output_tokens INTEGER,
      reasoning_tokens INTEGER,
      cache_read_tokens INTEGER,
      cache_write_tokens INTEGER,
      total_tokens INTEGER
    );
  `);
  return db;
}

function insertEvent(db, event) {
  db.prepare(
    "INSERT INTO usage_events (event_id, status, completed_at_ms, model) VALUES (?, ?, ?, ?)",
  ).run(event.eventId, event.status, event.completedAtMs, event.model || null);
  db.prepare(
    `INSERT INTO usage_event_items
       (event_id, ordinal, model, input_tokens, output_tokens, reasoning_tokens,
        cache_read_tokens, cache_write_tokens, total_tokens)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    event.eventId,
    event.ordinal,
    event.itemModel || null,
    event.input,
    event.output,
    event.reasoning ?? 0,
    event.cacheRead ?? 0,
    event.cacheWrite ?? 0,
    event.total ?? 0,
  );
}

test("resolveOpenSquillaDbPaths honors the DB override, home override and ~ expansion", () => {
  const home = path.join(os.tmpdir(), "opensquilla-resolve-home");
  const absoluteDb = path.join(os.tmpdir(), "opensquilla-explicit", "sessions.db");

  assert.deepEqual(
    resolveOpenSquillaDbPaths({
      home,
      env: { TOKENUSAGE_OPENSQUILLA_DB: absoluteDb },
      platform: "linux",
    }),
    [path.resolve(absoluteDb)],
  );
  assert.deepEqual(
    resolveOpenSquillaDbPaths({
      home,
      env: { TOKENUSAGE_OPENSQUILLA_DB: "~/custom/state/sessions.db" },
      platform: "linux",
    }),
    [path.resolve(home, "custom", "state", "sessions.db")],
  );
  assert.deepEqual(
    resolveOpenSquillaDbPaths({
      home,
      env: { TOKENUSAGE_OPENSQUILLA_HOME: "~/sq" },
      platform: "linux",
    }),
    [path.resolve(home, "sq", "state", "sessions.db")],
  );
});

test("resolveOpenSquillaDbPaths lists the Desktop and CLI session DBs per platform", () => {
  const home = path.join(os.tmpdir(), "opensquilla-default-home");
  const appdata = path.join(os.tmpdir(), "opensquilla-appdata");
  const xdg = path.join(os.tmpdir(), "opensquilla-xdg");
  const cliDb = path.join(home, ".opensquilla", "state", "sessions.db");

  assert.deepEqual(
    resolveOpenSquillaDbPaths({ home, env: { APPDATA: appdata }, platform: "win32" }),
    [
      path.join(
        appdata,
        "@opensquilla",
        "desktop-electron",
        "opensquilla",
        "state",
        "sessions.db",
      ),
      cliDb,
    ],
  );
  assert.deepEqual(
    resolveOpenSquillaDbPaths({ home, env: {}, platform: "darwin" }),
    [
      path.join(
        home,
        "Library",
        "Application Support",
        "@opensquilla",
        "desktop-electron",
        "opensquilla",
        "state",
        "sessions.db",
      ),
      cliDb,
    ],
  );
  // On Linux the XDG override replaces ~/.config, and both locations are
  // returned so the caller can prefer whichever copy exists.
  assert.deepEqual(
    resolveOpenSquillaDbPaths({ home, env: { XDG_CONFIG_HOME: xdg }, platform: "linux" }),
    [
      path.join(
        xdg,
        "@opensquilla",
        "desktop-electron",
        "opensquilla",
        "state",
        "sessions.db",
      ),
      cliDb,
    ],
  );
});

test(
  "OpenSquilla splits inclusive input, zeroes the reasoning subset, and only counts finalized events",
  { skip: !DatabaseSync },
  async (t) =>
    withTempDir(t, async (dir) => {
      const dbPath = path.join(dir, "sessions.db");
      const db = createLedger(dbPath);
      const completedMs = Date.UTC(2026, 11, 18, 10, 5, 0); // 2026-12-18T10:05:00Z
      const completedSeconds = Date.UTC(2026, 11, 18, 11, 5, 0);
      // Raw ledger counters for the cache-bearing event (inclusive input).
      const cacheInputRaw = 1000;
      const cacheReadRaw = 600;
      const cacheOutputRaw = 100;

      // Settled event whose input includes the cache-read slice; reasoning is
      // an output subset and must not be reported as a separate channel.
      insertEvent(db, {
        eventId: "evt-cache",
        status: "finalized",
        completedAtMs: completedMs,
        model: "squilla-cache",
        ordinal: 0,
        itemModel: "squilla-cache",
        input: cacheInputRaw,
        output: cacheOutputRaw,
        reasoning: 40,
        cacheRead: cacheReadRaw,
        cacheWrite: 50,
        // Consistent ledger total = inclusive input + output + cache write.
        // The queue recomputes its own total from the split components instead
        // of trusting this column, so it must land on the same number.
        total: 1150,
      });
      // Second settled event: the completion timestamp is stored in SECONDS
      // (a seconds-scaled value in the `_ms` column) and must be scaled up.
      insertEvent(db, {
        eventId: "evt-seconds",
        status: "finalized",
        completedAtMs: Math.floor(completedSeconds / 1000),
        model: "squilla-plain",
        ordinal: 1,
        itemModel: "squilla-plain",
        input: 200,
        output: 20,
        total: 220,
      });
      // In-flight event â€?not settled, must be ignored even though it has usage.
      insertEvent(db, {
        eventId: "evt-running",
        status: "running",
        completedAtMs: completedMs,
        model: "squilla-running",
        ordinal: 0,
        itemModel: "squilla-running",
        input: 999,
        output: 999,
        total: 1998,
      });
      // Finalized but never stamped with a completion time â€?still in flight.
      insertEvent(db, {
        eventId: "evt-open",
        status: "finalized",
        completedAtMs: null,
        model: "squilla-open",
        ordinal: 0,
        itemModel: "squilla-open",
        input: 777,
        output: 777,
        total: 1554,
      });
      db.close();

      const entries = readOpenSquillaUsageRows(dbPath);
      // The SQL orders by the raw `completed_at_ms` column, so a seconds-scaled
      // row can sort ahead of a millisecond one; lookup by dedup id instead.
      assert.deepEqual(
        entries.map((entry) => entry.id).sort(),
        ["evt-cache:0", "evt-seconds:1"],
      );
      const cacheEntry = entries.find((entry) => entry.id === "evt-cache:0");
      assert.ok(cacheEntry);
      assert.equal(cacheEntry.sessionID, "evt-cache");
      assert.equal(cacheEntry.data.modelID, "squilla-cache");
      assert.equal(cacheEntry.data.role, "assistant");
      assert.deepEqual(cacheEntry.data.tokens, {
        input: cacheInputRaw - cacheReadRaw, // inclusive input minus cache read
        // reasoning (40) stays inside output, never added on top
        output: cacheOutputRaw,
        reasoning: 0,
        cache: { read: cacheReadRaw, write: 50 },
      });
      assert.deepEqual(cacheEntry.data.time, {
        created: completedMs,
        completed: completedMs,
      });
      const secondsEntry = entries.find((entry) => entry.id === "evt-seconds:1");
      assert.ok(secondsEntry);
      assert.deepEqual(secondsEntry.data.time, {
        created: completedSeconds,
        completed: completedSeconds,
      });

      const queuePath = path.join(dir, "queue.jsonl");
      const cursors = {};
      const first = await parseOpenSquillaIncremental({
        dbPaths: [dbPath],
        cursors,
        queuePath,
      });

      // Only the two finalized events are processed; the running and
      // incomplete rows never reach the queue.
      assert.equal(first.recordsProcessed, 2);
      assert.equal(first.eventsAggregated, 2);
      assert.equal(first.bucketsQueued, 2); // two model/hour buckets touched

      const rows = readQueue(queuePath);
      assert.equal(rows.length, 2);
      assert.ok(rows.every((row) => row.source === "opensquilla"));
      assert.ok(rows.every((row) => row.reasoning_output_tokens === 0));

      const cacheRow = rows.find((row) => row.model === "squilla-cache");
      assert.ok(cacheRow);
      assert.equal(cacheRow.input_tokens, cacheInputRaw - cacheReadRaw);
      assert.equal(cacheRow.cached_input_tokens, cacheReadRaw);
      assert.equal(cacheRow.cache_creation_input_tokens, 50);
      assert.equal(cacheRow.output_tokens, cacheOutputRaw);
      assert.equal(cacheRow.reasoning_output_tokens, 0);
      // Kernel total = net input + output + reasoning(0) + cache read/write:
      // the cached slice is never billed at the full input rate twice.
      assert.equal(
        cacheRow.total_tokens,
        cacheInputRaw - cacheReadRaw + cacheReadRaw + 50 + cacheOutputRaw,
      );

      const plainRow = rows.find((row) => row.model === "squilla-plain");
      assert.ok(plainRow);
      assert.equal(plainRow.input_tokens, 200);
      assert.equal(plainRow.cached_input_tokens, 0);
      assert.equal(plainRow.output_tokens, 20);
      assert.equal(plainRow.total_tokens, 220);
      // The seconds-scaled timestamp landed in the 11:00 half-hour bucket.
      assert.equal(plainRow.hour_start, "2026-12-18T11:00:00.000Z");
      assert.equal(cacheRow.hour_start, "2026-12-18T10:00:00.000Z");

      // Idempotent: the same finalized rows contribute nothing on a re-run.
      const second = await parseOpenSquillaIncremental({
        dbPaths: [dbPath],
        cursors,
        queuePath,
      });
      assert.equal(second.eventsAggregated, 0);
      assert.equal(second.recordsProcessed, 2);
      assert.equal(readQueue(queuePath).length, 2);
    }),
);

test(
  "OpenSquilla counts a migrated CLI copy of a Desktop event only once",
  { skip: !DatabaseSync },
  async (t) =>
    withTempDir(t, async (dir) => {
      const desktopDb = path.join(dir, "desktop", "sessions.db");
      const cliDb = path.join(dir, "cli", "sessions.db");
      fs.mkdirSync(path.dirname(desktopDb), { recursive: true });
      fs.mkdirSync(path.dirname(cliDb), { recursive: true });
      const sharedCompletedMs = Date.UTC(2026, 11, 18, 12, 5, 0);
      const cliOnlyCompletedMs = Date.UTC(2026, 11, 18, 13, 5, 0);

      const desktop = createLedger(desktopDb);
      insertEvent(desktop, {
        eventId: "evt-shared",
        status: "finalized",
        completedAtMs: sharedCompletedMs,
        model: "squilla-desktop",
        ordinal: 0,
        itemModel: "squilla-desktop",
        input: 100,
        output: 10,
        total: 110,
      });
      desktop.close();

      const cli = createLedger(cliDb);
      // Byte-identical migrated copy of the Desktop event.
      insertEvent(cli, {
        eventId: "evt-shared",
        status: "finalized",
        completedAtMs: sharedCompletedMs,
        model: "squilla-desktop",
        ordinal: 0,
        itemModel: "squilla-desktop",
        input: 100,
        output: 10,
        total: 110,
      });
      insertEvent(cli, {
        eventId: "evt-cli-only",
        status: "finalized",
        completedAtMs: cliOnlyCompletedMs,
        model: "squilla-cli-only",
        ordinal: 0,
        itemModel: "squilla-cli-only",
        input: 50,
        output: 5,
        total: 55,
      });
      cli.close();

      const queuePath = path.join(dir, "queue.jsonl");
      const result = await parseOpenSquillaIncremental({
        dbPaths: [desktopDb, cliDb],
        cursors: {},
        queuePath,
      });

      assert.equal(result.recordsProcessed, 2);
      assert.equal(result.eventsAggregated, 2);
      const rows = readQueue(queuePath);
      assert.equal(rows.length, 2);
      const sharedRow = rows.find((row) => row.model === "squilla-desktop");
      assert.ok(sharedRow);
      assert.equal(sharedRow.total_tokens, 110); // counted once, not 220
      const cliRow = rows.find((row) => row.model === "squilla-cli-only");
      assert.ok(cliRow);
      assert.equal(cliRow.total_tokens, 55);
    }),
);

test(
  "OpenSquilla treats a missing database or missing ledger tables as zero usage",
  { skip: !DatabaseSync },
  async (t) =>
    withTempDir(t, async (dir) => {
      const emptyDbPath = path.join(dir, "empty.db");
      const emptyDb = new DatabaseSync(emptyDbPath);
      emptyDb.exec("CREATE TABLE unrelated (id INTEGER)");
      emptyDb.close();

      assert.deepEqual(readOpenSquillaUsageRows(emptyDbPath), []);
      assert.deepEqual(readOpenSquillaUsageRows(path.join(dir, "missing.db")), []);

      const queuePath = path.join(dir, "queue.jsonl");
      const result = await parseOpenSquillaIncremental({
        dbPaths: [emptyDbPath, path.join(dir, "missing.db")],
        cursors: {},
        queuePath,
      });

      assert.deepEqual(result, {
        recordsProcessed: 0,
        eventsAggregated: 0,
        bucketsQueued: 0,
      });
      assert.equal(fs.existsSync(queuePath), false);
    }),
);
