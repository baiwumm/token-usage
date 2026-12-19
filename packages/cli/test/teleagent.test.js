"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  resolveTeleAgentLogDirs,
  resolveTeleAgentLogFiles,
  parseLogTimestampMs,
  parseCostLine,
  collectTeleAgentEntries,
  parseTeleAgentIncremental,
} = require("../src/lib/teleagent");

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
  ]);
  assert.deepEqual(
    resolveTeleAgentLogDirs({
      home,
      env: { LOCALAPPDATA: path.join("C:", "Users", "u", "AppData", "Local") },
      platform: "win32",
    }),
    [path.join("C:", "Users", "u", "AppData", "Local", "TeleAgent", "users")],
  );
  assert.deepEqual(resolveTeleAgentLogDirs({ home, env: {}, platform: "darwin" }), [
    path.join(home, "Library", "Application Support", "TeleAgent", "users"),
    path.join(home, "Library", "Logs", "TeleAgent", "users"),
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