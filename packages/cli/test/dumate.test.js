"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  readDumateDbMessagesIncremental,
  parseDumateIncremental,
} = require("../src/lib/dumate");

let DatabaseSync;
try { ({ DatabaseSync } = require("node:sqlite")); } catch { /* Node without node:sqlite */ }

const DB_SCHEMA =
  "CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, " +
  "time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);";
const DB_INSERT_MESSAGE =
  "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)";

async function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-dumate-"));
  try {
    return await run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function dumateMessage({ created, completed, tokens, providerID = "QianfanPersonalQuota" }) {
  return JSON.stringify({
    role: "assistant",
    providerID,
    path: { cwd: "" },
    time: { created, completed },
    tokens,
  });
}

function insertMessage(db, { id, sessionID = "ses-1", created, updated, input, output = 0, reasoning = 0, providerID }) {
  db.prepare(DB_INSERT_MESSAGE).run(
    id,
    sessionID,
    created,
    updated,
    dumateMessage({
      created,
      completed: updated,
      providerID,
      tokens: { total: input + output, input, output, reasoning, cache: { read: 0, write: 0 } },
    }),
  );
}

function queueRows(queuePath) {
  if (!fs.existsSync(queuePath)) return [];
  return fs.readFileSync(queuePath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

test("readDumateDbMessagesIncremental resumes from its database watermark", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "opencode.db");
    const db = new DatabaseSync(dbPath);
    db.exec(DB_SCHEMA);
    const created = new Date(2026, 11, 28, 9, 0, 0, 0).getTime();
    insertMessage(db, { id: "msg-1", created, updated: created + 1000, input: 100 });
    insertMessage(db, { id: "msg-2", created, updated: created + 2000, input: 200 });
    insertMessage(db, { id: "msg-3", created, updated: created + 3000, input: 300 });
    insertMessage(db, {
      id: "imported-claude",
      created,
      updated: created + 4000,
      input: 999,
      providerID: "anthropic",
    });
    db.close();

    const first = readDumateDbMessagesIncremental(dbPath);
    assert.deepEqual(first.messages.map((message) => message.id), ["msg-1", "msg-2", "msg-3"]);
    assert.equal(first.cursor.v1.maxRowId, 4);

    const resumed = readDumateDbMessagesIncremental(dbPath, first.cursor);
    // The watermark includes the imported non-DuMate boundary row, so the
    // resumed query may return no native messages at all.
    assert.deepEqual(resumed.messages, []);

    const changed = new DatabaseSync(dbPath);
    const changedAt = created + 10_000;
    changed.prepare("UPDATE message SET time_updated = ?, data = ? WHERE id = 'msg-1'").run(
      changedAt,
      dumateMessage({
        created,
        completed: changedAt,
        tokens: { total: 777, input: 777, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
    );
    changed.close();
    const afterUpdate = readDumateDbMessagesIncremental(dbPath, resumed.cursor);
    assert.deepEqual(afterUpdate.messages.map((message) => message.id), ["msg-1"]);
    assert.equal(afterUpdate.messages[0].data.tokens.total, 777);

    const otherPath = path.join(dir, "reinstallation", "opencode.db");
    fs.mkdirSync(path.dirname(otherPath), { recursive: true });
    fs.copyFileSync(dbPath, otherPath);
    const replaced = readDumateDbMessagesIncremental(otherPath, afterUpdate.cursor);
    assert.deepEqual(replaced.messages.map((message) => message.id), ["msg-1", "msg-2", "msg-3"]);
  });
});

test("readDumateDbMessagesIncremental fails closed on a damaged database", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "opencode.db");
    fs.writeFileSync(dbPath, "not a sqlite database");
    assert.throws(() => readDumateDbMessagesIncremental(dbPath));
  });
});

test("parseDumateIncremental persists per-database cursors and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "opencode.db");
    const db = new DatabaseSync(dbPath);
    db.exec(DB_SCHEMA);
    const created = new Date(2026, 11, 28, 9, 0, 0, 0).getTime();
    insertMessage(db, { id: "msg-1", created, updated: created + 1000, input: 100, output: 20 });
    insertMessage(db, { id: "msg-2", created, updated: created + 2000, input: 200, output: 40 });
    db.close();

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseDumateIncremental({ dbPaths: [dbPath], cursors, queuePath });
    assert.equal(first.recordsProcessed, 2);
    assert.equal(first.eventsAggregated, 2);
    assert.equal(cursors.dumate.dbCursors[dbPath].v1.maxRowId, 2);

    const rowsBefore = queueRows(queuePath).length;
    const second = await parseDumateIncremental({ dbPaths: [dbPath], cursors, queuePath });
    assert.equal(second.recordsProcessed, 1, "only the boundary row is re-read for dedup");
    assert.equal(second.eventsAggregated, 0);
    assert.equal(queueRows(queuePath).length, rowsBefore);
  });
});

test("parseDumateIncremental counts equal-timestamp copied installations once", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const firstPath = path.join(dir, "install-a", "opencode.db");
    const secondPath = path.join(dir, "install-b", "opencode.db");
    const created = new Date(2026, 11, 28, 9, 0, 0, 0).getTime();
    const writeCopy = (dbPath, total) => {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      const db = new DatabaseSync(dbPath);
      db.exec(DB_SCHEMA);
      insertMessage(db, { id: "msg-1", created, updated: created + 3000, input: total });
      db.close();
    };
    writeCopy(firstPath, 200);
    writeCopy(secondPath, 300);

    const queuePath = path.join(dir, "queue.jsonl");
    const first = await parseDumateIncremental({ dbPaths: [firstPath, secondPath], cursors: {}, queuePath });
    assert.equal(first.recordsProcessed, 1, "equal timestamps are one copied message, not two events");
    assert.equal(first.eventsAggregated, 1);
    assert.equal(queueRows(queuePath).at(-1).total_tokens, 200, "the first equal-timestamp copy wins deterministically");
  });
});

test("parseDumateIncremental keeps the newest copy and rejects stale-copy rollback", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const stalePath = path.join(dir, "install-a", "opencode.db");
    const freshPath = path.join(dir, "install-b", "opencode.db");
    const created = new Date(2026, 11, 28, 9, 0, 0, 0).getTime();
    const writeCopy = (dbPath, updated, total) => {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      const db = new DatabaseSync(dbPath);
      db.exec(DB_SCHEMA);
      insertMessage(db, { id: "msg-1", created, updated, input: total });
      db.close();
    };
    writeCopy(stalePath, created + 3000, 200);
    writeCopy(freshPath, created + 4000, 400);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseDumateIncremental({ dbPaths: [stalePath, freshPath], cursors, queuePath });
    assert.equal(first.recordsProcessed, 1);
    assert.equal(queueRows(queuePath).at(-1).total_tokens, 400, "the newest copy supplies the selected totals");

    const staleOnlyPath = path.join(dir, "install-c", "opencode.db");
    writeCopy(staleOnlyPath, created + 3500, 350);
    const second = await parseDumateIncremental({
      dbPaths: [stalePath, freshPath, staleOnlyPath], cursors, queuePath,
    });
    assert.equal(second.eventsAggregated, 0, "an older copy cannot roll back sourceUpdatedAt");
    assert.equal(queueRows(queuePath).at(-1).total_tokens, 400);
  });
});
