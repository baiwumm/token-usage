"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  resolveTeleAgentLogDirs,
  resolveTeleAgentLogFiles,
  resolveTeleAgentDbFiles,
  parseLogTimestampMs,
  parseCostLine,
  normalizeTeleAgentDbTokens,
  readTeleAgentDbMessages,
  readTeleAgentDbMessagesIncremental,
  collectTeleAgentEntries,
  parseTeleAgentIncremental,
} = require("../src/lib/teleagent");

let DatabaseSync;
try { ({ DatabaseSync } = require("node:sqlite")); } catch { /* Node without node:sqlite */ }

const RFC_ID_1 = "01a0c1a7-0000-4000-8000-000000000001";
const RFC_ID_2 = "01a0c1a7-0000-4000-8000-000000000002";
const RFC_ID_3 = "01a0c1a7-0000-4000-8000-000000000003";
const RFC_ID_4 = "01a0c1a7-0000-4000-8000-000000000004";

async function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-teleagent-"));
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

function nonZeroRows(queuePath) {
  return readQueue(queuePath).filter((row) => row.total_tokens > 0);
}

/** UTC half-hour bucket that contains the given LOCAL wall-clock instant. */
function halfHourStartOf(year, month, day, hours, minutes) {
  const localMs = new Date(year, month - 1, day, hours, minutes, 0, 0).getTime();
  const halfHourMs = 30 * 60 * 1000;
  return new Date(Math.floor(localMs / halfHourMs) * halfHourMs).toISOString();
}

function modelLine(timestamp, requestId, model) {
  return (
    `${timestamp} registry.go:120: [Info] [request_id:${requestId}] ` +
    `[Registry] GetModelCapabilities provider="NewApi" model="${model}" capabilities={"vision":true}`
  );
}

function costLine(timestamp, requestId, { in: inclusiveInput, out, cacheRead }) {
  return (
    `${timestamp} processor.go:806: [Info] [request_id:${requestId}] [cost] ` +
    `provider=NewApi tokens(in=${inclusiveInput} out=${out} cacheRead=${cacheRead}) cost=$0.000000`
  );
}

test("resolveTeleAgentLogDirs follows the per-platform candidates and honours the env override", () => {
  const home = path.join("tmp", "home", "user");
  const overrideDir = path.join("tmp", "override-teleagent");
  assert.deepEqual(
    resolveTeleAgentLogDirs({
      home,
      env: { TOKENUSAGE_TELEAGENT_LOGS: overrideDir },
      platform: "linux",
    }),
    [path.resolve(overrideDir)],
  );
  assert.deepEqual(resolveTeleAgentLogDirs({ home, env: {}, platform: "win32" }), [
    path.join(home, "AppData", "Local", "TeleAgent", "users"),
    path.join(home, ".local", "share", "TeleAgent", "users"),
  ]);
  assert.deepEqual(
    resolveTeleAgentLogDirs({
      home,
      env: { LOCALAPPDATA: path.join("C:", "Users", "u", "AppData", "Local") },
      platform: "win32",
    }),
    [
      path.join("C:", "Users", "u", "AppData", "Local", "TeleAgent", "users"),
      path.join(home, ".local", "share", "TeleAgent", "users"),
    ],
  );
  assert.deepEqual(resolveTeleAgentLogDirs({ home, env: {}, platform: "darwin" }), [
    path.join(home, "Library", "Application Support", "TeleAgent", "users"),
    path.join(home, "Library", "Logs", "TeleAgent", "users"),
    path.join(home, ".local", "share", "TeleAgent", "users"),
  ]);
  assert.deepEqual(resolveTeleAgentLogDirs({ home, env: {}, platform: "linux" }), [
    path.join(home, ".local", "share", "TeleAgent", "users"),
  ]);
  assert.deepEqual(
    resolveTeleAgentLogDirs({
      home,
      env: { XDG_DATA_HOME: path.join("tmp", "xdg") },
      platform: "linux",
    }),
    [path.join("tmp", "xdg", "TeleAgent", "users")],
  );
});

test("resolveTeleAgentLogFiles collects super-agent-server logs recursively, sorted by path", async () => {
  await withTempDir(async (dir) => {
    const usersDir = path.join(dir, "TeleAgent", "users");
    const nestedDir = path.join(usersDir, "account-a", "logs");
    fs.mkdirSync(nestedDir, { recursive: true });
    const fileOne = path.join(usersDir, "super-agent-server-2026-09-21.log");
    const fileTwo = path.join(usersDir, "super-agent-server-2026-09-22.log");
    const nested = path.join(nestedDir, "super-agent-server-2026-09-20.log");
    fs.writeFileSync(fileOne, "one\n", "utf8");
    fs.writeFileSync(nested, "nested\n", "utf8");
    // Same directory as fileTwo, deliberately not matching the pattern.
    fs.writeFileSync(path.join(usersDir, "renderer.log"), "ignored\n", "utf8");
    fs.writeFileSync(path.join(usersDir, "super-agent-server-notes.txt"), "ignored\n", "utf8");
    fs.writeFileSync(fileTwo, "two\n", "utf8");

    const env = { TOKENUSAGE_TELEAGENT_LOGS: usersDir };
    const files = resolveTeleAgentLogFiles({ home: dir, env });
    assert.deepEqual(
      files.map((entry) => entry.filePath),
      [nested, fileOne, fileTwo],
    );
    for (const entry of files) {
      const stat = fs.statSync(entry.filePath);
      assert.equal(entry.size, stat.size);
      assert.equal(entry.mtimeMs, stat.mtimeMs);
      assert.equal(entry.ino, stat.ino);
    }

    assert.deepEqual(resolveTeleAgentLogFiles({ home: dir, env: { TOKENUSAGE_TELEAGENT_LOGS: path.join(dir, "missing") } }), []);
  });
});

test("parseLogTimestampMs reads the local wall clock and parseCostLine splits inclusive input", () => {
  assert.equal(
    parseLogTimestampMs("2026/09/21 09:49:46.820855 processor.go:806: [Info]"),
    new Date(2026, 8, 21, 9, 49, 46, 820).getTime(),
  );
  assert.equal(parseLogTimestampMs("  [cost] provider=NewApi tokens(in=1 out=1 cacheRead=0)"), null);

  assert.deepEqual(
    parseCostLine("[cost] provider=NewApi tokens(in=100 out=5 cacheRead=20) cost=$0.000000"),
    { input: 80, output: 5, cacheRead: 20 },
  );
  // cacheRead above `in` clamps the uncached input at zero instead of going negative.
  assert.deepEqual(
    parseCostLine("[cost] provider=NewApi tokens(in=5 out=0 cacheRead=20) cost=$0.000000"),
    { input: 0, output: 0, cacheRead: 20 },
  );
  assert.equal(parseCostLine("[cost] provider=NewApi tokens(in=0 out=0 cacheRead=0) cost=$0"), null);
  assert.equal(parseCostLine("no cost here"), null);
});

test("parseTeleAgentIncremental books cost lines into teleagent buckets with model attribution", async () => {
  await withTempDir(async (dir) => {
    const logsDir = path.join(dir, "TeleAgent", "users");
    fs.mkdirSync(logsDir, { recursive: true });
    const fileOne = path.join(logsDir, "super-agent-server-2026-09-21.log");
    const fileTwo = path.join(logsDir, "super-agent-server-2026-09-22.log");

    fs.writeFileSync(
      fileOne,
      [
        // Model line arrives well before the [cost] line of the same request.
        modelLine("2026/09/21 09:49:40.100000", RFC_ID_1, "chat-pro"),
        costLine("2026/09/21 09:49:46.820855", RFC_ID_1, { in: 33651, out: 113, cacheRead: 2048 }),
        // Wrapped layout: `[Info]` on its own line, payload on the next one.
        modelLine("2026/09/21 11:05:10.000000", RFC_ID_2, "chat-pro-lite"),
        "2026/09/21 11:05:12.250000 processor.go:806: [Info]",
        "  [request_id:" + RFC_ID_2 + "] [cost] provider=NewApi tokens(in=1000 out=200 cacheRead=0) cost=$0.000000",
        // No model line at all for this request → `unknown`. Kept in its own
        // half-hour so the queue writer cannot fold it into a named model.
        costLine("2026/09/21 13:20:00.000000", RFC_ID_3, { in: 500, out: 50, cacheRead: 100 }),
      ].join("\n") + "\n",
      "utf8",
    );
    fs.writeFileSync(
      fileTwo,
      [
        modelLine("2026/09/22 08:10:01.000000", RFC_ID_4, "chat-pro-max"),
        costLine("2026/09/22 08:10:02.000000", RFC_ID_4, { in: 10, out: 5, cacheRead: 0 }),
      ].join("\n") + "\n",
      "utf8",
    );

    const env = { TOKENUSAGE_TELEAGENT_LOGS: logsDir };
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseTeleAgentIncremental({ cursors, queuePath, env });

    assert.equal(first.recordsProcessed, 4);
    assert.equal(first.eventsAggregated, 4);
    assert.equal(first.bucketsQueued, 4);

    const rows = nonZeroRows(queuePath);
    assert.equal(rows.length, 4);
    const byModel = new Map(rows.map((row) => [row.model, row]));

    const chatPro = byModel.get("chat-pro");
    assert.ok(chatPro, "chat-pro row must exist");
    assert.equal(chatPro.source, "teleagent");
    assert.equal(chatPro.hour_start, halfHourStartOf(2026, 9, 21, 9, 49));
    // `in` is inclusive of cacheRead, so the bucket input is the uncached part.
    assert.equal(chatPro.input_tokens, 31603);
    assert.equal(chatPro.cached_input_tokens, 2048);
    assert.equal(chatPro.cache_creation_input_tokens, 0);
    assert.equal(chatPro.output_tokens, 113);
    assert.equal(chatPro.reasoning_output_tokens, 0);
    assert.equal(chatPro.total_tokens, 33764);
    assert.equal(chatPro.conversation_count, 1);

    const wrapped = byModel.get("chat-pro-lite");
    assert.ok(wrapped, "wrapped [cost] payload must keep the carried timestamp");
    assert.equal(wrapped.hour_start, halfHourStartOf(2026, 9, 21, 11, 5));
    assert.equal(wrapped.input_tokens, 1000);
    assert.equal(wrapped.cached_input_tokens, 0);
    assert.equal(wrapped.output_tokens, 200);
    assert.equal(wrapped.total_tokens, 1200);

    const unknown = byModel.get("unknown");
    assert.ok(unknown, "a request without a model line is booked as unknown");
    assert.equal(unknown.hour_start, halfHourStartOf(2026, 9, 21, 13, 20));
    assert.equal(unknown.input_tokens, 400);
    assert.equal(unknown.cached_input_tokens, 100);
    assert.equal(unknown.output_tokens, 50);
    assert.equal(unknown.total_tokens, 550);

    const secondFile = byModel.get("chat-pro-max");
    assert.ok(secondFile, "second log file must be scanned too");
    assert.equal(secondFile.hour_start, halfHourStartOf(2026, 9, 22, 8, 10));
    assert.equal(secondFile.input_tokens, 10);
    assert.equal(secondFile.output_tokens, 5);
    assert.equal(secondFile.total_tokens, 15);

    // Cursors keep both the byte offsets and the kernel's per-request index.
    const fileCursor = cursors.teleagent.files[fileOne];
    assert.equal(fileCursor.offset, fs.statSync(fileOne).size);
    assert.equal(fileCursor.size, fs.statSync(fileOne).size);
    assert.equal(fileCursor.inode, fs.statSync(fileOne).ino);
    assert.ok(cursors.teleagent.seenHashes.includes(RFC_ID_1));
    assert.equal(Object.keys(cursors.teleagent.messages).length, 4);

    // Idempotent re-run: nothing is re-read and no row is appended.
    const rowsBefore = readQueue(queuePath).length;
    const second = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.deepEqual(second, { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 });
    assert.equal(readQueue(queuePath).length, rowsBefore);

    // Re-running with cursors discarded re-reads the files, but request_id
    // dedup plus the queue's last-wins buckets keep the rollup unchanged.
    const fresh = await parseTeleAgentIncremental({ cursors: {}, queuePath, env });
    assert.equal(fresh.eventsAggregated, 4);
    assert.deepEqual(pickTotals(nonZeroRows(queuePath)), pickTotals(rows));
  });
});

function pickTotals(rows) {
  const unique = new Set(
    rows.map((row) =>
      [
        row.source,
        row.model,
        row.hour_start,
        row.input_tokens,
        row.cached_input_tokens,
        row.output_tokens,
        row.total_tokens,
        row.conversation_count,
      ].join("|"),
    ),
  );
  return [...unique].sort();
}

test("incomplete trailing line is held back, then counted exactly once", async () => {
  await withTempDir(async (dir) => {
    const logsDir = path.join(dir, "logs");
    fs.mkdirSync(logsDir, { recursive: true });
    const logFile = path.join(logsDir, "super-agent-server-2026-09-23.log");
    const model = modelLine("2026/09/23 15:00:01.000000", RFC_ID_1, "chat-pro");
    const cost = costLine("2026/09/23 15:00:02.000000", RFC_ID_1, {
      in: 300,
      out: 40,
      cacheRead: 100,
    });
    // First pass: a complete model line plus half of the [cost] line, with no
    // terminating newline yet (the Go logger is mid-write).
    const half = cost.slice(0, Math.floor(cost.length / 2));
    fs.writeFileSync(logFile, `${model}\n${half}`, "utf8");

    const env = { TOKENUSAGE_TELEAGENT_LOGS: logsDir };
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};

    const partial = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.deepEqual(partial, { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 });
    assert.equal(nonZeroRows(queuePath).length, 0);
    // The cursor stops at the start of the unterminated line.
    assert.equal(cursors.teleagent.files[logFile].offset, Buffer.byteLength(`${model}\n`));

    // Second pass: the rest of the line lands with its newline.
    fs.appendFileSync(logFile, `${cost.slice(Math.floor(cost.length / 2))}\n`, "utf8");
    const completed = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.equal(completed.recordsProcessed, 1);
    assert.equal(completed.eventsAggregated, 1);
    assert.equal(cursors.teleagent.files[logFile].offset, fs.statSync(logFile).size);

    const afterComplete = nonZeroRows(queuePath);
    assert.equal(afterComplete.length, 1);
    assert.equal(afterComplete[0].source, "teleagent");
    assert.equal(afterComplete[0].model, "chat-pro");
    assert.equal(afterComplete[0].input_tokens, 200);
    assert.equal(afterComplete[0].cached_input_tokens, 100);
    assert.equal(afterComplete[0].output_tokens, 40);
    assert.equal(afterComplete[0].total_tokens, 340);
    assert.equal(afterComplete[0].hour_start, halfHourStartOf(2026, 9, 23, 15, 0));

    const again = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.deepEqual(again, { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 });
    assert.equal(nonZeroRows(queuePath).length, 1);
    assert.equal(cursors.teleagent.files[logFile].offset, fs.statSync(logFile).size);
  });
});

test("truncated / rotated log is re-read from the start without double counting", async () => {
  await withTempDir(async (dir) => {
    const logFile = path.join(dir, "super-agent-server-2026-09-24.log");
    const model = modelLine("2026/09/24 07:00:01.000000", RFC_ID_1, "chat-pro");
    const cost = costLine("2026/09/24 07:00:02.000000", RFC_ID_1, {
      in: 120,
      out: 30,
      cacheRead: 20,
    });
    fs.writeFileSync(logFile, `${model}\n${cost}\n`, "utf8");

    const env = { TOKENUSAGE_TELEAGENT_LOGS: dir };
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.equal(first.eventsAggregated, 1);

    // Rotate: the file shrinks below the recorded offset, so the next pass must
    // restart at byte 0. The already-seen request_id is not booked twice.
    fs.writeFileSync(logFile, `${model}\n`, "utf8");
    const shrunk = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.deepEqual(shrunk, { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 });
    assert.equal(cursors.teleagent.files[logFile].offset, fs.statSync(logFile).size);

    // The same request reappearing in a rewritten file is still deduped by id.
    fs.writeFileSync(logFile, `${model}\n${cost}\n`, "utf8");
    const rewritten = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.deepEqual(rewritten, { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 });
    assert.equal(nonZeroRows(queuePath).length, 1);
  });
});

test("collectTeleAgentEntries carries timestamp and request id across wrapped lines", () => {
  const path_ = path.join(os.tmpdir(), "teleagent-unit-2026-09-25.log");
  fs.writeFileSync(
    path_,
    [
      modelLine("2026/09/25 10:00:01.000000", RFC_ID_1, "chat-pro"),
      "2026/09/25 10:00:02.000000 processor.go:806: [Info]",
      "  [request_id:" + RFC_ID_1 + "] [cost] provider=NewApi tokens(in=50 out=5 cacheRead=10) cost=$0.000000",
    ].join("\n") + "\n",
    "utf8",
  );
  try {
    const seenHashes = new Set();
    const lastModels = new Map();
    const { entries, nextOffset } = collectTeleAgentEntries({
      filePath: path_,
      startOffset: 0,
      seenHashes,
      lastModels,
    });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].id, RFC_ID_1);
    assert.equal(entries[0].sessionID, "teleagent");
    assert.equal(entries[0].data.modelID, "chat-pro");
    assert.equal(entries[0].data.tokens.input, 40);
    assert.equal(entries[0].data.tokens.cache.read, 10);
    assert.equal(entries[0].data.tokens.output, 5);
    assert.equal(entries[0].data.tokens.reasoning, 0);
    assert.equal(
      entries[0].data.time.created,
      new Date(2026, 8, 25, 10, 0, 2, 0).getTime(),
    );
    assert.equal(nextOffset, fs.statSync(path_).size);

    // Reading the same byte range again is fully deduped.
    const again = collectTeleAgentEntries({
      filePath: path_,
      startOffset: 0,
      seenHashes,
      lastModels,
    });
    assert.equal(again.entries.length, 0);
  } finally {
    fs.rmSync(path_, { force: true });
  }
});

test("a [cost] line that opens a new record does not inherit the previous request id", () => {
  const filePath = path.join(os.tmpdir(), "teleagent-unit-2026-09-26.log");
  fs.writeFileSync(
    filePath,
    [
      modelLine("2026/09/26 09:00:01.000000", RFC_ID_1, "chat-pro"),
      costLine("2026/09/26 09:00:02.000000", RFC_ID_1, { in: 100, out: 10, cacheRead: 20 }),
      // Own timestamp (so a new `[Info]` record) but no request_id: it must be
      // hashed instead of deduping against the previous request.
      "2026/09/26 09:00:03.000000 processor.go:806: [Info] [cost] provider=NewApi tokens(in=7 out=3 cacheRead=0) cost=$0.000000",
    ].join("\r\n") + "\r\n",
    "utf8",
  );
  try {
    const seenHashes = new Set();
    const lastModels = new Map();
    const { entries } = collectTeleAgentEntries({
      filePath,
      startOffset: 0,
      seenHashes,
      lastModels,
    });
    assert.equal(entries.length, 2);
    assert.equal(entries[0].id, RFC_ID_1);
    assert.equal(entries[0].data.modelID, "chat-pro");
    assert.match(entries[1].id, /^sha1:[0-9a-f]{40}$/);
    assert.equal(entries[1].data.modelID, "unknown");
    assert.equal(entries[1].data.tokens.input, 7);
    assert.equal(entries[1].data.tokens.output, 3);
    assert.equal(seenHashes.size, 2);
  } finally {
    fs.rmSync(filePath, { force: true });
  }
});

test("parseTeleAgentIncremental returns zero totals for a missing or empty log directory", async () => {
  await withTempDir(async (dir) => {
    const emptyDir = path.join(dir, "empty");
    fs.mkdirSync(emptyDir, { recursive: true });
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};

    const empty = await parseTeleAgentIncremental({
      cursors,
      queuePath,
      env: { TOKENUSAGE_TELEAGENT_LOGS: emptyDir },
    });
    assert.deepEqual(empty, { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 });
    assert.deepEqual(cursors.teleagent.files, {});
    assert.deepEqual(cursors.teleagent.seenHashes, []);
    assert.equal(readQueue(queuePath).length, 0);

    const missing = await parseTeleAgentIncremental({
      cursors,
      queuePath,
      env: { TOKENUSAGE_TELEAGENT_LOGS: path.join(dir, "does-not-exist") },
    });
    assert.deepEqual(missing, { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 });
    assert.equal(readQueue(queuePath).length, 0);
  });
});

test("resolveTeleAgentDbFiles discovers users/*/teleagent.db and honours the env override", async () => {
  await withTempDir(async (dir) => {
    const usersDir = path.join(dir, "TeleAgent", "users");
    const ownerA = path.join(usersDir, "v1_public_a", "teleagent.db");
    const ownerB = path.join(usersDir, "v1_public_b", "teleagent.db");
    fs.mkdirSync(path.dirname(ownerA), { recursive: true });
    fs.mkdirSync(path.dirname(ownerB), { recursive: true });
    fs.writeFileSync(ownerA, "", "utf8");
    fs.writeFileSync(ownerB, "", "utf8");
    fs.writeFileSync(path.join(usersDir, "v1_public_a", "other.db"), "", "utf8");
    fs.writeFileSync(path.join(usersDir, "v1_public_a", "teleagent.db-wal"), "", "utf8");

    const env = { TOKENUSAGE_TELEAGENT_LOGS: usersDir };
    const files = resolveTeleAgentDbFiles({ home: dir, env });
    assert.deepEqual(
      files.map((entry) => entry.filePath),
      [ownerA, ownerB],
    );
    assert.deepEqual(resolveTeleAgentDbFiles({ home: dir, env: { TOKENUSAGE_TELEAGENT_LOGS: path.join(dir, "missing") } }), []);
  });
});

test("normalizeTeleAgentDbTokens splits inclusive input/cacheRead and output/reasoning", () => {
  assert.deepEqual(
    normalizeTeleAgentDbTokens({
      total: 40570,
      input: 40361,
      output: 209,
      reasoning: 63,
      cache: { read: 6400, write: 0 },
    }),
    {
      total: 40570,
      input: 33961,
      output: 146,
      reasoning: 63,
      cache: { read: 6400, write: 0 },
    },
  );
  // cacheRead above `input` clamps the uncached prompt at zero.
  assert.deepEqual(
    normalizeTeleAgentDbTokens({
      input: 5,
      output: 2,
      reasoning: 0,
      cache: { read: 20, write: 0 },
    }),
    {
      input: 0,
      output: 2,
      reasoning: 0,
      cache: { read: 20, write: 0 },
    },
  );
});

const DB_SCHEMA =
  "CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, " +
  "time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);" +
  "CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT NOT NULL);";
const DB_INSERT_MESSAGE =
  "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)";
const DB_INSERT_SESSION = "INSERT INTO session (id, directory) VALUES (?, ?)";

function teleAgentDbMessage({ role = "assistant", modelID, providerID, created, completed, tokens, cwd = "" }) {
  return JSON.stringify({
    role,
    modelID,
    providerID,
    path: { cwd, root: "" },
    time: { created, completed },
    tokens,
  });
}

test("readTeleAgentDbMessages splits counters, restores session directory and skips zero rows", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "teleagent.db");
    const db = new DatabaseSync(dbPath);
    db.exec(DB_SCHEMA);
    db.prepare(DB_INSERT_SESSION).run("ses-1", "E:\\projects\\vibe-kit");
    const insert = db.prepare(DB_INSERT_MESSAGE);
    const created = new Date(2026, 11, 28, 9, 7, 46, 0).getTime();

    insert.run(
      "msg-1",
      "ses-1",
      created,
      created + 1000,
      teleAgentDbMessage({
        modelID: "deepseek-v4.1-flash-1214-53zmyk",
        providerID: "NewApi",
        created,
        completed: created + 1000,
        tokens: { total: 40570, input: 40361, output: 209, reasoning: 63, cache: { read: 6400, write: 0 } },
      }),
    );
    // Zero-token assistant row (aborted / example task) is skipped.
    insert.run(
      "msg-zero",
      "ses-1",
      created + 1000,
      created + 1000,
      teleAgentDbMessage({
        modelID: "chat-flash",
        providerID: "NewApi",
        created: created + 1000,
        completed: created + 1000,
        tokens: { total: 0, input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
    );
    // Non-assistant rows never enter the reader.
    insert.run(
      "msg-user",
      "ses-1",
      created + 2000,
      created + 2000,
      teleAgentDbMessage({
        role: "user",
        modelID: "deepseek-v4.1-flash-1214-53zmyk",
        providerID: "NewApi",
        created: created + 2000,
        completed: created + 2000,
        tokens: { total: 10, input: 10, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
    );
    db.close();

    const messages = readTeleAgentDbMessages(dbPath);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].id, "msg-1");
    assert.equal(messages[0].sessionID, "ses-1");
    assert.equal(messages[0].data.modelID, "deepseek-v4.1-flash-1214-53zmyk");
    assert.equal(messages[0].data.providerID, "NewApi");
    assert.deepEqual(messages[0].data.tokens, {
      total: 40570,
      input: 33961,
      output: 146,
      reasoning: 63,
      cache: { read: 6400, write: 0 },
    });
    assert.equal(messages[0].data.path.cwd, "E:\\projects\\vibe-kit");
  });
});

test("readTeleAgentDbMessagesIncremental resumes from its database watermark", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "teleagent.db");
    const db = new DatabaseSync(dbPath);
    db.exec(DB_SCHEMA);
    db.prepare(DB_INSERT_SESSION).run("ses-1", "E:\\projects\\vibe-kit");
    const insert = db.prepare(DB_INSERT_MESSAGE);
    const created = new Date(2026, 11, 28, 9, 0, 0, 0).getTime();
    for (let index = 1; index <= 3; index += 1) {
      const timestamp = created + index * 1000;
      insert.run(
        `msg-${index}`,
        "ses-1",
        timestamp,
        timestamp,
        teleAgentDbMessage({
          modelID: "deepseek-v4.1-flash-1214-53zmyk",
          providerID: "NewApi",
          created: timestamp,
          completed: timestamp,
          tokens: { total: index * 100, input: index * 80, output: index * 20, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
      );
    }
    db.close();

    const first = readTeleAgentDbMessagesIncremental(dbPath);
    assert.deepEqual(first.messages.map((message) => message.id), ["msg-1", "msg-2", "msg-3"]);
    assert.equal(first.cursor.v1.maxRowId, 3);

    // The shared reader deliberately re-reads the boundary timestamp so an
    // in-place update at the watermark cannot fall through a strict `>`.
    const resumed = readTeleAgentDbMessagesIncremental(dbPath, first.cursor);
    assert.deepEqual(resumed.messages.map((message) => message.id), ["msg-3"]);

    const changed = new DatabaseSync(dbPath);
    const changedAt = created + 10_000;
    changed.prepare("UPDATE message SET time_updated = ?, data = ? WHERE id = 'msg-1'").run(
      changedAt,
      teleAgentDbMessage({
        modelID: "deepseek-v4.1-flash-1214-53zmyk",
        providerID: "NewApi",
        created,
        completed: changedAt,
        tokens: { total: 999, input: 799, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
    );
    changed.close();
    const afterUpdate = readTeleAgentDbMessagesIncremental(dbPath, resumed.cursor);
    assert.deepEqual(afterUpdate.messages.map((message) => message.id), ["msg-1", "msg-3"]);
    assert.equal(afterUpdate.messages[0].data.tokens.total, 999);

    const otherPath = path.join(dir, "replacement.db");
    fs.copyFileSync(dbPath, otherPath);
    const replaced = readTeleAgentDbMessagesIncremental(otherPath, afterUpdate.cursor);
    assert.deepEqual(replaced.messages.map((message) => message.id), ["msg-1", "msg-2", "msg-3"]);
  });
});

test("readTeleAgentDbMessagesIncremental fails closed on a damaged database", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "teleagent.db");
    fs.writeFileSync(dbPath, "not a sqlite database");
    assert.throws(() => readTeleAgentDbMessagesIncremental(dbPath));
  });
});

test("parseTeleAgentIncremental reads teleagent.db into teleagent buckets and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const usersDir = path.join(dir, "TeleAgent", "users");
    const ownerDir = path.join(usersDir, "v1_public_2137352260865998848");
    fs.mkdirSync(ownerDir, { recursive: true });
    const dbPath = path.join(ownerDir, "teleagent.db");
    const db = new DatabaseSync(dbPath);
    db.exec(DB_SCHEMA);
    db.prepare(DB_INSERT_SESSION).run("ses-1", "E:\\personal-project\\vibe-kit");
    const insert = db.prepare(DB_INSERT_MESSAGE);
    const first = new Date(2026, 11, 28, 9, 7, 46, 0).getTime();
    const second = new Date(2026, 11, 28, 9, 45, 0, 0).getTime();

    insert.run(
      "msg-1",
      "ses-1",
      first,
      first + 1000,
      teleAgentDbMessage({
        modelID: "deepseek-v4.1-flash-1214-53zmyk",
        providerID: "NewApi",
        created: first,
        completed: first + 1000,
        tokens: { total: 40570, input: 40361, output: 209, reasoning: 63, cache: { read: 6400, write: 0 } },
      }),
    );
    insert.run(
      "msg-2",
      "ses-1",
      second,
      second + 1000,
      teleAgentDbMessage({
        modelID: "deepseek-v4.1-flash-1214-53zmyk",
        providerID: "NewApi",
        created: second,
        completed: second + 1000,
        tokens: { total: 1200, input: 1000, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
    );
    db.close();

    const env = { TOKENUSAGE_TELEAGENT_LOGS: usersDir };
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const firstRun = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.equal(firstRun.recordsProcessed, 2);
    assert.equal(firstRun.eventsAggregated, 2);
    assert.equal(firstRun.bucketsQueued, 2);

    const rows = nonZeroRows(queuePath);
    assert.equal(rows.length, 2);
    const firstRow = rows.find((row) => row.hour_start === halfHourStartOf(2026, 12, 28, 9, 7));
    const secondRow = rows.find((row) => row.hour_start === halfHourStartOf(2026, 12, 28, 9, 45));
    assert.ok(firstRow, "first half-hour bucket must exist");
    assert.ok(secondRow, "second half-hour bucket must exist");
    assert.equal(firstRow.source, "teleagent");
    assert.equal(firstRow.model, "deepseek-v4.1-flash-1214-53zmyk");
    assert.equal(firstRow.input_tokens, 33961);
    assert.equal(firstRow.cached_input_tokens, 6400);
    assert.equal(firstRow.output_tokens, 146);
    assert.equal(firstRow.reasoning_output_tokens, 63);
    assert.equal(firstRow.total_tokens, 40570);
    assert.equal(firstRow.conversation_count, 1);
    assert.equal(secondRow.input_tokens, 1000);
    assert.equal(secondRow.output_tokens, 200);
    assert.equal(secondRow.total_tokens, 1200);

    // Kernel cursor index keeps the DB messages; log-surface fields stay intact.
    assert.equal(Object.keys(cursors.teleagent.messages).length, 2);
    assert.deepEqual(cursors.teleagent.files, {});
    assert.deepEqual(cursors.teleagent.seenHashes, []);
    assert.equal(cursors.teleagent.dbCursors[dbPath].v1.maxRowId, 2);

    const rowsBefore = readQueue(queuePath).length;
    const secondRun = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.deepEqual(secondRun, { recordsProcessed: 1, eventsAggregated: 0, bucketsQueued: 0 });
    assert.equal(readQueue(queuePath).length, rowsBefore);
  });
});

test("log surface and teleagent.db coexist without clobbering each other's cursor state", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const usersDir = path.join(dir, "TeleAgent", "users");
    const ownerDir = path.join(usersDir, "owner");
    const logDir = path.join(ownerDir, "log");
    fs.mkdirSync(logDir, { recursive: true });
    const logFile = path.join(logDir, "super-agent-server-2026-12-28.log");
    fs.writeFileSync(
      logFile,
      [
        modelLine("2026/12/28 08:00:01.000000", RFC_ID_1, "chat-pro"),
        costLine("2026/12/28 08:00:02.000000", RFC_ID_1, { in: 100, out: 10, cacheRead: 20 }),
      ].join("\n") + "\n",
      "utf8",
    );
    const dbPath = path.join(ownerDir, "teleagent.db");
    const db = new DatabaseSync(dbPath);
    db.exec(DB_SCHEMA);
    db.prepare(DB_INSERT_SESSION).run("ses-1", "E:\\projects\\vibe-kit");
    const created = new Date(2026, 11, 28, 9, 0, 0, 0).getTime();
    db.prepare(DB_INSERT_MESSAGE).run(
      "msg-1",
      "ses-1",
      created,
      created + 1000,
      teleAgentDbMessage({
        modelID: "deepseek-v4.1-flash-1214-53zmyk",
        providerID: "NewApi",
        created,
        completed: created + 1000,
        tokens: { total: 1000, input: 800, output: 200, reasoning: 50, cache: { read: 300, write: 0 } },
      }),
    );
    db.close();

    const env = { TOKENUSAGE_TELEAGENT_LOGS: usersDir };
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.equal(first.eventsAggregated, 2);
    assert.equal(Object.keys(cursors.teleagent.messages).length, 2);
    assert.equal(cursors.teleagent.files[logFile].offset, fs.statSync(logFile).size);
    assert.ok(cursors.teleagent.seenHashes.includes(RFC_ID_1));
    assert.ok(cursors.teleagent.dbCursors[dbPath]);

    const again = await parseTeleAgentIncremental({ cursors, queuePath, env });
    assert.equal(again.eventsAggregated, 0);
    assert.equal(cursors.teleagent.files[logFile].offset, fs.statSync(logFile).size);
    assert.equal(Object.keys(cursors.teleagent.messages).length, 2);
    assert.equal(nonZeroRows(queuePath).length, 2);
  });
});
