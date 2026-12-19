"use strict";

// Fixtures for the two SQLite collectors that do not share a file layout
// (docs/archive/plan-2026-12-19-source-parity.md §4 C1):
//
//   hermes    — own parser + own `sessions` table in ~/.hermes/state.db
//               (rollout.js: resolveHermesPath / resolveHermesDbPath /
//               parseHermesIncremental).
//   kilo-cli  — no parser of its own: kilo is an OpenCode fork, so sync.js
//               feeds its DB through the shared OpenCode kernel
//               (readOpencodeDbMessages + parseOpencodeDbIncremental with
//               source="kilo-cli", cursorKey="kiloCli"). Windows reads
//               %APPDATA%/kilo/kilo.db, every other platform
//               $KILO_HOME/kilo.db (XDG_DATA_HOME/kilo by default).
//
// Timestamps are fixed so the assertions can pin hour_start.

const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");

const {
  parseHermesIncremental,
  parseOpencodeDbIncremental,
  readOpencodeDbMessages,
  resolveHermesDbPath,
  resolveHermesPath,
} = require("../../src/lib/rollout");

// Columns the parser's SELECT reads — keep this list in sync with
// readHermesSessions() rather than inventing a wider schema.
const HERMES_SESSIONS_SQL = [
  "CREATE TABLE sessions (",
  "  id TEXT PRIMARY KEY,",
  "  model TEXT,",
  "  started_at INTEGER NOT NULL,",
  "  ended_at INTEGER,",
  "  input_tokens INTEGER NOT NULL DEFAULT 0,",
  "  output_tokens INTEGER NOT NULL DEFAULT 0,",
  "  cache_read_tokens INTEGER NOT NULL DEFAULT 0,",
  "  cache_write_tokens INTEGER NOT NULL DEFAULT 0,",
  "  reasoning_tokens INTEGER NOT NULL DEFAULT 0,",
  "  message_count INTEGER NOT NULL DEFAULT 0",
  ")",
].join("\n");

const HERMES_INSERT_SQL =
  "INSERT INTO sessions (id, model, started_at, ended_at, input_tokens, output_tokens, " +
  "cache_read_tokens, cache_write_tokens, reasoning_tokens, message_count) " +
  "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

// OpenCode v1 `message` table as the kernel reads it: buildV1Sql selects
// rowid/id/session_id/time_updated/data and orders by time_created, and the
// role filter is json_extract(data, '$.role') = 'assistant'.
const OPENCODE_MESSAGE_SQL =
  "CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, " +
  "time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)";

const OPENCODE_INSERT_SQL =
  "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)";

const HERMES_HOUR_COMPLETED = "2026-12-15T02:00:00.000Z";
const HERMES_HOUR_ACTIVE = "2026-12-15T05:00:00.000Z";
const KILO_HOUR_FIRST = "2026-12-16T09:00:00.000Z";
const KILO_HOUR_SECOND = "2026-12-16T11:30:00.000Z";

// Mirrors sync.js's Kilo CLI path expression (line ~2080): %APPDATA% on
// Windows, $KILO_HOME (i.e. XDG_DATA_HOME/kilo by default) elsewhere.
function resolveKiloCliDbPath(env = process.env, platform = process.platform) {
  const kiloHome = env.KILO_HOME || path.join(env.XDG_DATA_HOME, "kilo");
  if (platform === "win32" && typeof env.APPDATA === "string" && env.APPDATA.trim()) {
    return path.join(env.APPDATA.trim(), "kilo", "kilo.db");
  }
  return path.join(kiloHome, "kilo.db");
}

const hermesFixture = {
  id: "hermes",
  setup(ctx) {
    // The parser checks TOKENUSAGE_HERMES_HOME before the platform default, so
    // pinning it keeps the fixture on one code path everywhere (otherwise
    // Windows would go through %LOCALAPPDATA%/hermes + WSL discovery).
    const hermesPath = path.join(ctx.home, ".hermes");
    fs.mkdirSync(hermesPath, { recursive: true });
    process.env.TOKENUSAGE_HERMES_HOME = hermesPath;

    const dbPath = path.join(hermesPath, "state.db");
    const db = new DatabaseSync(dbPath);
    try {
      db.exec(HERMES_SESSIONS_SQL);
      const insert = db.prepare(HERMES_INSERT_SQL);
      const completedStartedAt = Math.floor(Date.UTC(2026, 11, 15, 2, 0, 0) / 1000);
      insert.run("ses-hermes-done", "hermes-4.1", completedStartedAt, completedStartedAt + 90, 1200, 340, 500, 200, 40, 3);
      const activeStartedAt = Math.floor(Date.UTC(2026, 11, 15, 5, 20, 0) / 1000);
      // ended_at NULL = still running: it must be re-read on every sync and
      // tracked in cursors.hermes.unfinishedSessionIds.
      insert.run("ses-hermes-active", "hermes-4.1-mini", activeStartedAt, null, 100, 50, 0, 0, 0, 1);
    } finally {
      db.close();
    }
    ctx.hermesDbPath = dbPath;
  },
  async run(ctx) {
    return parseHermesIncremental({
      hermesPath: resolveHermesPath(process.env),
      dbPath: resolveHermesDbPath(process.env),
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
    });
  },
  assert(rows, ctx, result) {
    assert.equal(resolveHermesDbPath(process.env), ctx.hermesDbPath, "resolved DB path");
    assert.equal(result.recordsProcessed, 2);
    assert.equal(result.eventsAggregated, 2);
    assert.equal(rows.length, 2);
    const byModel = new Map(rows.map((row) => [row.model, row]));

    const completed = byModel.get("hermes-4.1");
    assert.ok(completed, "completed session row");
    assert.equal(completed.source, "hermes");
    assert.equal(completed.hour_start, HERMES_HOUR_COMPLETED);
    assert.equal(completed.input_tokens, 1200);
    assert.equal(completed.cached_input_tokens, 500);
    assert.equal(completed.cache_creation_input_tokens, 200);
    assert.equal(completed.output_tokens, 340);
    assert.equal(completed.reasoning_output_tokens, 40);
    assert.equal(completed.total_tokens, 2280);
    assert.equal(completed.conversation_count, 3);

    const active = byModel.get("hermes-4.1-mini");
    assert.ok(active, "active session row (ended_at NULL)");
    assert.equal(active.source, "hermes");
    assert.equal(active.hour_start, HERMES_HOUR_ACTIVE);
    assert.equal(active.input_tokens, 100);
    assert.equal(active.cached_input_tokens, 0);
    assert.equal(active.cache_creation_input_tokens, 0);
    assert.equal(active.output_tokens, 50);
    assert.equal(active.reasoning_output_tokens, 0);
    assert.equal(active.total_tokens, 150);

    assert.deepEqual(
      (ctx.cursors.hermes?.unfinishedSessionIds || []).slice().sort(),
      ["ses-hermes-active"],
    );
  },
};

const kiloFixture = {
  id: "kilo-cli",
  setup(ctx) {
    // sync.js reads $KILO_HOME on non-Windows platforms; set it inside the
    // throwaway tree so an ambient value cannot point the fixture at a real
    // install (Windows ignores it and uses %APPDATA%).
    process.env.KILO_HOME = path.join(ctx.xdgData, "kilo");
    const dbPath = resolveKiloCliDbPath();
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });

    const db = new DatabaseSync(dbPath);
    try {
      db.exec(OPENCODE_MESSAGE_SQL);
      const insert = db.prepare(OPENCODE_INSERT_SQL);
      const first = Date.UTC(2026, 11, 16, 9, 5, 0);
      insert.run("msg-kilo-1", "ses-kilo-1", first, first + 2000, JSON.stringify({
        role: "assistant",
        modelID: "kilo/claude-sonnet-4.5",
        providerID: "kilo",
        tokens: { total: 3075, input: 2000, output: 150, reasoning: 25, cache: { write: 100, read: 800 } },
        time: { created: first, completed: first + 2000 },
      }));
      const second = Date.UTC(2026, 11, 16, 11, 40, 0);
      insert.run("msg-kilo-2", "ses-kilo-2", second, second + 1500, JSON.stringify({
        role: "assistant",
        modelID: "kilo/kimi-k2",
        providerID: "kilo",
        tokens: { total: 560, input: 500, output: 60, reasoning: 0, cache: { write: 0, read: 0 } },
        time: { created: second, completed: second + 1500 },
      }));
      // A user row carrying tokens must be dropped by the kernel's
      // role='assistant' predicate, not counted.
      insert.run("msg-kilo-user", "ses-kilo-1", first - 1000, first - 1000, JSON.stringify({
        role: "user",
        modelID: "kilo/claude-sonnet-4.5",
        providerID: "kilo",
        tokens: { total: 999, input: 999, output: 0, reasoning: 0, cache: { write: 0, read: 0 } },
        time: { created: first - 1000, completed: first - 1000 },
      }));
    } finally {
      db.close();
    }
    ctx.kiloDbPath = dbPath;
  },
  async run(ctx) {
    const dbPath = ctx.kiloDbPath;
    const dbMessages = readOpencodeDbMessages(dbPath);
    return parseOpencodeDbIncremental({
      dbMessages,
      dbPath,
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
      source: "kilo-cli",
      cursorKey: "kiloCli",
    });
  },
  assert(rows, ctx, result) {
    assert.equal(result.messagesProcessed, 2, "only assistant rows reach the kernel");
    assert.equal(result.eventsAggregated, 2);
    assert.equal(rows.length, 2);
    const byModel = new Map(rows.map((row) => [row.model, row]));

    const first = byModel.get("kilo/claude-sonnet-4.5");
    assert.ok(first, "first assistant message row");
    assert.equal(first.source, "kilo-cli");
    assert.equal(first.hour_start, KILO_HOUR_FIRST);
    assert.equal(first.input_tokens, 2000);
    assert.equal(first.cached_input_tokens, 800);
    assert.equal(first.cache_creation_input_tokens, 100);
    assert.equal(first.output_tokens, 150);
    assert.equal(first.reasoning_output_tokens, 25);
    assert.equal(first.total_tokens, 3075);

    const second = byModel.get("kilo/kimi-k2");
    assert.ok(second, "second assistant message row");
    assert.equal(second.source, "kilo-cli");
    assert.equal(second.hour_start, KILO_HOUR_SECOND);
    assert.equal(second.input_tokens, 500);
    assert.equal(second.cached_input_tokens, 0);
    assert.equal(second.cache_creation_input_tokens, 0);
    assert.equal(second.output_tokens, 60);
    assert.equal(second.reasoning_output_tokens, 0);
    assert.equal(second.total_tokens, 560);
  },
};

module.exports = [hermesFixture, kiloFixture];