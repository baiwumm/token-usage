"use strict";

// SQLite fixtures for DuMate and Goose (docs/archive/plan-2026-12-19-source-parity.md §4 C1).
//
// DuMate: an install's XDG root carries `opencode.db` with the legacy v1
// `message` table. parseDumateIncremental keeps only providerID
// `qianfanpersonalquota` rows (the bundled OpenCode import is already counted
// under OpenCode/Claude) and folds the adapter's reasoning back out of
// `output`, because DuMate's OpenAI-compatible adapter stores reasoning inside
// output.
//
// Goose: `%APPDATA%\goose\sessions\sessions.db` (or the XDG/macOS twin) holds
// one cumulative counter set per session. The first sync books the whole
// session; the per-session totals cursor makes the next sync a no-op; and
// `total - input - output` is booked as reasoning (Goose lumps it into
// total_tokens and has no cache fields).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { resolveDumateDbPaths, parseDumateIncremental } = require("../../src/lib/dumate");
const { resolveGooseDbPath, parseGooseIncremental } = require("../../src/lib/rollout");

let DatabaseSync;
try {
  ({ DatabaseSync } = require("node:sqlite"));
} catch (_e) {
  DatabaseSync = null; // pre-22 Node: the setups below fail with a clear message
}

function withEnv(key, value, fn) {
  const previous = process.env[key];
  process.env[key] = value;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}

// Goose resolution only reports an install that already exists, and on win32
// it prefers a real WSL install over the native one. Pin every ambient knob so
// the fixture resolves under the synthetic home deterministically.
function withGooseEnv(fn) {
  return withEnv("TOKENUSAGE_GOOSE_DB", "", () =>
    withEnv("GOOSE_PATH_ROOT", "", () =>
      withEnv("TOKENUSAGE_WSL_MODE", "native-only", fn),
    ),
  );
}

// The platform's canonical sessions.db, mirroring resolveGooseDbPath()'s
// documented defaults (macOS Application Support / %APPDATA% / XDG data).
function gooseDefaultDbPath(ctx) {
  if (process.platform === "darwin") {
    return path.join(
      ctx.home, "Library", "Application Support", "goose", "sessions", "sessions.db",
    );
  }
  if (process.platform === "win32") {
    return path.join(ctx.appData, "goose", "sessions", "sessions.db");
  }
  return path.join(ctx.xdgData, "goose", "sessions", "sessions.db");
}

function assertTokens(row, expected, label) {
  for (const [field, value] of Object.entries(expected)) {
    assert.equal(row[field], value, `${label} ${field}`);
  }
}

// Legacy OpenCode v1 layout: buildV1Sql() selects rowid, id, session_id,
// time_updated, data ... ORDER BY time_created.
const V1_SCHEMA =
  "CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, " +
  "time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)";
const V1_INSERT =
  "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)";

// input 1200 + output 300 + reasoning 80 + cache.read 400 + cache.write 60 =
// 2040 as stored. The adapter keeps the 80 reasoning tokens INSIDE output, so
// after the subtraction the shared kernel sees output 220, reasoning 80, and
// total 1200 + 400 + 60 + 220 + 80 = 1960.
const DUMATE_MODEL = "ernie-5.0-turbo";
const DUMATE_COMPLETED = Date.UTC(2026, 11, 19, 3, 45, 0);
const DUMATE_HOUR = "2026-12-19T03:30:00.000Z";
const DUMATE_TOKENS = { input: 1200, output: 300, reasoning: 80, cache: { read: 400, write: 60 } };
const DUMATE_EXPECTED = {
  input_tokens: 1200,
  cached_input_tokens: 400,
  cache_creation_input_tokens: 60,
  output_tokens: 220,
  reasoning_output_tokens: 80,
  total_tokens: 1960,
};

function writeDumateDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(V1_SCHEMA);
    const insert = db.prepare(V1_INSERT);
    insert.run(
      "msg_dumate_1",
      "ses_dumate_1",
      DUMATE_COMPLETED - 1200,
      DUMATE_COMPLETED + 1000,
      JSON.stringify({
        id: "msg_dumate_1",
        sessionID: "ses_dumate_1",
        role: "assistant",
        providerID: "QianfanPersonalQuota",
        modelID: DUMATE_MODEL,
        tokens: DUMATE_TOKENS,
        time: { created: DUMATE_COMPLETED - 1200, completed: DUMATE_COMPLETED },
      }),
    );
    // Decoy: the bundled OpenCode import replays Claude history under the
    // anthropic provider. Counting it here would double-count source=claude.
    insert.run(
      "msg_dumate_import",
      "ses_dumate_import",
      DUMATE_COMPLETED + 60_000,
      DUMATE_COMPLETED + 61_000,
      JSON.stringify({
        id: "msg_dumate_import",
        sessionID: "ses_dumate_import",
        role: "assistant",
        providerID: "anthropic",
        modelID: "claude-sonnet-4-5",
        tokens: DUMATE_TOKENS,
        time: { created: DUMATE_COMPLETED + 60_000, completed: DUMATE_COMPLETED + 61_000 },
      }),
    );
  } finally {
    db.close();
  }
}

// Goose accumulates whole-session counters; the first sync emits everything.
// total 1000 - input 600 - output 300 leaves 100 reasoning tokens.
const GOOSE_MODEL = "claude-sonnet-4-5";
const GOOSE_CREATED_AT = "2026-12-19 02:45:00"; // naive UTC, the format older Goose builds write
const GOOSE_HOUR = "2026-12-19T02:30:00.000Z";
const GOOSE_EXPECTED = {
  input_tokens: 600,
  cached_input_tokens: 0,
  cache_creation_input_tokens: 0,
  output_tokens: 300,
  reasoning_output_tokens: 100,
  total_tokens: 1000,
};

const GOOSE_SCHEMA =
  "CREATE TABLE sessions (" +
  "id TEXT PRIMARY KEY, model_config_json TEXT, provider_name TEXT, created_at TEXT, " +
  "total_tokens INTEGER, input_tokens INTEGER, output_tokens INTEGER, " +
  "accumulated_total_tokens INTEGER, accumulated_input_tokens INTEGER, accumulated_output_tokens INTEGER)";
const GOOSE_INSERT =
  "INSERT INTO sessions (id, model_config_json, provider_name, created_at, total_tokens, " +
  "input_tokens, output_tokens, accumulated_total_tokens, accumulated_input_tokens, " +
  "accumulated_output_tokens) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

function writeGooseDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(GOOSE_SCHEMA);
    const insert = db.prepare(GOOSE_INSERT);
    insert.run(
      "2026-12-19-session-1",
      JSON.stringify({ model_name: GOOSE_MODEL }),
      "anthropic",
      GOOSE_CREATED_AT,
      1000, 600, 300,
      1000, 600, 300,
    );
    // Decoy: readGooseSessionsFromSqlite filters blank model_config_json, so a
    // session that predates model recording must not produce a queue row.
    insert.run(
      "2026-12-18-legacy",
      "",
      "anthropic",
      "2026-12-18 09:00:00",
      50, 40, 10,
      50, 40, 10,
    );
  } finally {
    db.close();
  }
}

module.exports = [
  {
    id: "dumate",
    async setup(ctx) {
      assert.ok(DatabaseSync, "fixture: dumate requires node:sqlite (Node >= 22)");
      const root = path.join(ctx.home, "qianfan-desktop-app", "qianfan_desk_xdg");
      fs.mkdirSync(root, { recursive: true });
      const dbPath = path.join(root, "opencode.db");
      writeDumateDb(dbPath);
      // The resolver honors TOKENUSAGE_DUMATE_HOME as either an install's XDG
      // root or its data/opencode directory; non-win32 needs the override at
      // all because the native default is Windows-only.
      const resolved = withEnv("TOKENUSAGE_DUMATE_HOME", root, () =>
        resolveDumateDbPaths({ home: ctx.home }),
      );
      assert.deepEqual(resolved, [dbPath], "TOKENUSAGE_DUMATE_HOME must resolve the fixture DB");
      ctx.dumateRoot = root;
    },
    async run(ctx) {
      const dbPaths = withEnv("TOKENUSAGE_DUMATE_HOME", ctx.dumateRoot, () =>
        resolveDumateDbPaths({ home: ctx.home }),
      );
      assert.deepEqual(dbPaths, [path.join(ctx.dumateRoot, "opencode.db")]);
      return parseDumateIncremental({
        dbPaths,
        cursors: ctx.cursors,
        queuePath: ctx.queuePath,
        projectQueuePath: ctx.projectQueuePath,
      });
    },
    assert(rows, ctx, result) {
      assert.equal(rows.length, 1, "only the qianfanpersonalquota row is queued");
      const row = rows[0];
      assert.equal(row.source, "dumate");
      assert.equal(row.model, DUMATE_MODEL);
      assert.equal(row.hour_start, DUMATE_HOUR);
      assert.equal(row.conversation_count, 1);
      assertTokens(row, DUMATE_EXPECTED, "dumate");
      assert.equal(result.recordsProcessed, 1);
      assert.equal(result.eventsAggregated, 1);
      assert.equal(result.bucketsQueued, 1);
    },
  },
  {
    id: "goose",
    async setup(ctx) {
      assert.ok(DatabaseSync, "fixture: goose requires node:sqlite (Node >= 22)");
      const dbPath = gooseDefaultDbPath(ctx);
      // Never write outside the throwaway home, even if a path knob is broken.
      const relative = path.relative(ctx.dir, dbPath);
      assert.ok(
        relative && !relative.startsWith("..") && !path.isAbsolute(relative),
        `goose DB must stay inside the fixture home, got ${dbPath}`,
      );
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      writeGooseDb(dbPath);
      assert.equal(
        withGooseEnv(() => resolveGooseDbPath(process.env)),
        dbPath,
        "resolveGooseDbPath() must find the fixture DB",
      );
      ctx.gooseDbPath = dbPath;
    },
    async run(ctx) {
      const dbPath = withGooseEnv(() => resolveGooseDbPath(process.env));
      assert.equal(dbPath, ctx.gooseDbPath, "goose path resolution must be stable");
      return parseGooseIncremental({
        dbPath,
        cursors: ctx.cursors,
        queuePath: ctx.queuePath,
      });
    },
    assert(rows, ctx, result) {
      assert.equal(rows.length, 1, "the blank model_config_json session is filtered out");
      const row = rows[0];
      assert.equal(row.source, "goose");
      assert.equal(row.model, GOOSE_MODEL);
      assert.equal(row.hour_start, GOOSE_HOUR);
      assert.equal(row.conversation_count, 1);
      assertTokens(row, GOOSE_EXPECTED, "goose");
      // The blank-model session is dropped by readGooseSessionsFromSqlite's
      // WHERE clause, so it never even reaches recordsProcessed.
      assert.equal(result.recordsProcessed, 1);
      assert.equal(result.eventsAggregated, 1);
      assert.equal(result.bucketsQueued, 1);
    },
  },
];
