"use strict";

// CodeArts Agent collector: temp SQLite (v1 `message` + transitional v2
// `session_message`) fed through the shared OpenCode kernel. Pins the token
// semantics (total = input + output + reasoning + cache.read + cache.write),
// the source id, the per-message dedup idempotency, and the silent zero-value
// boundary for a missing DB / missing tables.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  resolveCodeArtsAgentDbPath,
  readCodeArtsAgentMessages,
  readCodeArtsAgentMessagesIncremental,
  parseCodeArtsAgentIncremental,
} = require("../src/lib/codearts-agent");

let DatabaseSync;
try { ({ DatabaseSync } = require("node:sqlite")); } catch { /* Node without node:sqlite */ }

async function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-codearts-agent-"));
  try {
    return await run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function readQueue(queuePath) {
  if (!fs.existsSync(queuePath)) return [];
  return fs
    .readFileSync(queuePath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const ZERO_RESULT = { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };

const V1_SCHEMA =
  "CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, " +
  "time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)";
const V1_INSERT =
  "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)";

const V2_SCHEMA =
  "CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, " +
  "time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL)";
const V2_INSERT =
  "INSERT INTO session_message (id, session_id, time_created, time_updated, type, data) VALUES (?, ?, ?, ?, ?, ?)";

// Disjoint OpenCode counters: 100 + 50 + 0 + 20 + 10 = 180.
const TOKENS = { input: 100, output: 50, reasoning: 0, cache: { read: 20, write: 10 } };

function messageData({ modelID, providerID, created, completed }) {
  return JSON.stringify({
    role: "assistant",
    modelID,
    providerID,
    tokens: TOKENS,
    time: { created, completed },
  });
}

test("resolveCodeArtsAgentDbPath defaults to the home-relative opencode.db", () => {
  const home = path.join(os.tmpdir(), "tokenusage-codearts-agent-home");
  const resolved = resolveCodeArtsAgentDbPath({ home, env: {} });
  assert.equal(
    resolved,
    path.join(home, ".codeartsdoer", "codearts-data", "opencode.db"),
  );
  assert.equal(path.isAbsolute(resolved), true);
});

test("resolveCodeArtsAgentDbPath accepts a data dir, a DB file, and the DB override", async () => {
  await withTempDir(async (dir) => {
    const dataDir = path.join(dir, "codearts-data");
    fs.mkdirSync(dataDir, { recursive: true });
    assert.equal(
      resolveCodeArtsAgentDbPath({ home: dir, env: { TOKENUSAGE_CODEARTS_AGENT_HOME: dataDir } }),
      path.join(dataDir, "opencode.db"),
    );

    const dbFile = path.join(dir, "custom.db");
    fs.writeFileSync(dbFile, "");
    assert.equal(
      resolveCodeArtsAgentDbPath({ home: dir, env: { TOKENUSAGE_CODEARTS_AGENT_HOME: dbFile } }),
      dbFile,
    );

    // TOKENUSAGE_CODEARTS_AGENT_DB names the file directly and wins over HOME.
    assert.equal(
      resolveCodeArtsAgentDbPath({
        home: dir,
        env: {
          TOKENUSAGE_CODEARTS_AGENT_HOME: dataDir,
          TOKENUSAGE_CODEARTS_AGENT_DB: dbFile,
        },
      }),
      dbFile,
    );

    // A not-yet-created override that already names the DB file stays a file path.
    const missingDb = path.join(dir, "missing", "opencode.db");
    assert.equal(
      resolveCodeArtsAgentDbPath({ home: dir, env: { TOKENUSAGE_CODEARTS_AGENT_DB: missingDb } }),
      missingDb,
    );
  });
});

test("CodeArts Agent reads v1 message rows once and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dataDir = path.join(dir, ".codeartsdoer", "codearts-data");
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "opencode.db");
    const db = new DatabaseSync(dbPath);
    db.exec(V1_SCHEMA);
    const insert = db.prepare(V1_INSERT);
    const day = Date.UTC(2026, 11, 19, 2, 0, 0);

    // Two half-hour buckets so each queue row carries exactly one message.
    insert.run(
      "msg-1",
      "ses-1",
      day,
      day + 1000,
      messageData({
        modelID: "pangu-code-1",
        providerID: "huawei",
        created: day,
        completed: day + 1000,
      }),
    );
    // ISO timestamps are accepted too (normalized to epoch ms before the kernel).
    insert.run(
      "msg-2",
      "ses-1",
      day + 30 * 60 * 1000,
      day + 30 * 60 * 1000 + 1000,
      messageData({
        modelID: "pangu-code-1",
        providerID: "anthropic",
        created: "2026-12-19T02:30:00.000Z",
        completed: "2026-12-19T02:30:01.000Z",
      }),
    );
    db.close();

    assert.equal(resolveCodeArtsAgentDbPath({ home: dir, env: {} }), dbPath);
    assert.equal(readCodeArtsAgentMessages(dbPath).length, 2);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseCodeArtsAgentIncremental({ dbPath, cursors, queuePath });
    assert.equal(first.recordsProcessed, 2);
    assert.equal(first.eventsAggregated, 2);
    assert.equal(first.bucketsQueued, 2);
    assert.ok(cursors.codeartsAgent?.dbCursor, "the first read must persist a DB watermark");

    const rows = readQueue(queuePath).filter((row) => row.total_tokens > 0);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].source, "codearts-agent");
    assert.equal(rows[0].model, "pangu-code-1");
    assert.equal(rows[0].total_tokens, 180);
    assert.equal(rows[0].input_tokens, 100);
    assert.equal(rows[0].cached_input_tokens, 20);
    assert.equal(rows[0].cache_creation_input_tokens, 10);
    assert.equal(rows[0].output_tokens, 50);
    assert.equal(rows[0].reasoning_output_tokens, 0);
    assert.equal(rows[0].conversation_count, 1);
    assert.equal(rows[1].total_tokens, 180);

    // Same inputs + same cursor state: only the boundary row is re-read so
    // corrections remain visible, and no new queue lines are produced.
    const second = await parseCodeArtsAgentIncremental({ dbPath, cursors, queuePath });
    assert.equal(second.recordsProcessed, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(second.bucketsQueued, 0);
    assert.equal(readQueue(queuePath).length, rows.length);

    const idleRead = readCodeArtsAgentMessagesIncremental(
      dbPath,
      cursors.codeartsAgent.dbCursor,
    );
    assert.equal(idleRead.messages.length, 1);
    assert.deepEqual(idleRead.cursor, cursors.codeartsAgent.dbCursor);

    // A row appended after the watermark is still picked up.
    const append = new DatabaseSync(dbPath);
    append.prepare(V1_INSERT).run(
      "msg-3",
      "ses-1",
      day + 60 * 60 * 1000,
      day + 60 * 60 * 1000 + 1000,
      messageData({
        modelID: "pangu-code-1",
        providerID: "huawei",
        created: day + 60 * 60 * 1000,
        completed: day + 60 * 60 * 1000 + 1000,
      }),
    );
    append.close();
    const third = await parseCodeArtsAgentIncremental({ dbPath, cursors, queuePath });
    assert.equal(third.recordsProcessed, 2);
    assert.equal(third.eventsAggregated, 1);
    assert.equal(third.bucketsQueued, 1);
  });
});

test("transitional v1 + v2 rows count once and v2-only rows are read", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "opencode.db");
    const db = new DatabaseSync(dbPath);
    db.exec(V1_SCHEMA);
    db.exec(V2_SCHEMA);
    const insertV1 = db.prepare(V1_INSERT);
    const insertV2 = db.prepare(V2_INSERT);
    const day = Date.UTC(2026, 11, 18, 10, 0, 0);

    // Same message present in both tables while v2 backfills.
    const dupData = messageData({
      modelID: "pangu-code-1",
      providerID: "huawei",
      created: day,
      completed: day + 1000,
    });
    insertV1.run("msg-dup", "ses-1", day, day + 1000, dupData);
    insertV2.run("msg-dup", "ses-1", day, day + 1000, "assistant", dupData);

    // A row that only the v2 projection carries.
    insertV2.run(
      "msg-v2",
      "ses-1",
      day + 30 * 60 * 1000,
      day + 30 * 60 * 1000 + 1000,
      "assistant",
      JSON.stringify({
        role: "assistant",
        model: { id: "pangu-code-1", providerID: "huawei" },
        tokens: { input: 40, output: 20, reasoning: 5, cache: { read: 10, write: 5 } },
        time: { created: day + 30 * 60 * 1000, completed: day + 30 * 60 * 1000 + 1000 },
      }),
    );
    db.close();

    const dbMessages = readCodeArtsAgentMessages(dbPath);
    assert.equal(dbMessages.length, 3);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseCodeArtsAgentIncremental({
      dbMessages,
      dbPath,
      cursors,
      queuePath,
    });
    assert.equal(first.recordsProcessed, 3);
    assert.equal(first.eventsAggregated, 2);
    assert.equal(first.bucketsQueued, 2);

    const rows = readQueue(queuePath).filter((row) => row.total_tokens > 0);
    assert.equal(rows.length, 2);
    const duplicatedHour = rows.find((row) => row.hour_start === "2026-12-18T10:00:00.000Z");
    const v2OnlyHour = rows.find((row) => row.hour_start === "2026-12-18T10:30:00.000Z");
    assert.ok(duplicatedHour, "the transitional duplicate must be counted in its bucket");
    assert.ok(v2OnlyHour, "the v2-only row must be counted in its bucket");
    // 180, not 360: the v1 row and its v2 projection are the same message.
    assert.equal(duplicatedHour.total_tokens, 180);
    assert.equal(v2OnlyHour.total_tokens, 80);
    assert.equal(v2OnlyHour.input_tokens, 40);
    assert.equal(v2OnlyHour.cached_input_tokens, 10);
    assert.equal(v2OnlyHour.cache_creation_input_tokens, 5);
    assert.equal(v2OnlyHour.reasoning_output_tokens, 5);

    const second = await parseCodeArtsAgentIncremental({ dbPath, cursors, queuePath });
    assert.equal(second.eventsAggregated, 0);
    assert.equal(readQueue(queuePath).length, rows.length);
  });
});

test("missing database returns zeros without throwing or creating the queue", async () => {
  await withTempDir(async (dir) => {
    const queuePath = path.join(dir, "queue.jsonl");
    const result = await parseCodeArtsAgentIncremental({
      dbPath: path.join(dir, "missing", "opencode.db"),
      cursors: {},
      queuePath,
    });
    assert.deepEqual(result, ZERO_RESULT);
    assert.equal(fs.existsSync(queuePath), false);
  });
});

test("database without message tables returns zeros", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "empty.db");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE unrelated (id TEXT)");
    db.close();

    const queuePath = path.join(dir, "queue.jsonl");
    const result = await parseCodeArtsAgentIncremental({ dbPath, cursors: {}, queuePath });
    assert.deepEqual(result, ZERO_RESULT);
    assert.equal(fs.existsSync(queuePath), false);
  });
});
