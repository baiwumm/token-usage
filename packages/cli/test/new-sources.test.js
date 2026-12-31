"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const zlib = require("node:zlib");

const { resolveQwenWorkNativeDbPath, resolvePhanthyCodeNativeDbPath, resolveDevecoNativeDbPath, resolveFreecodeNativeDbPath } = require("../src/lib/install-resolver");
const { resolveLoomyNativeDbPath, readLoomyDbMessages, normalizeLoomyUsage, parseLoomyDbIncremental } = require("../src/lib/loomy-db");
const { resolveScixNativeDbPath, readScixDbMessages, normalizeScixUsage, parseScixDbIncremental } = require("../src/lib/scix-db");
const {
  resolveOfficeRaccoonSessionFiles,
  readOfficeRaccoonSessionMessages,
  parseOfficeRaccoonIncremental,
} = require("../src/lib/office-raccoon");
const {
  resolveCatPawNativeDbPaths,
  readCatPawDbMessages,
  parseCatPawIncremental,
} = require("../src/lib/catpaw-db");
const {
  readOpencodeDbMessages,
  parseOpencodeDbIncremental,
  extractQwenRecord,
  qwenUsageToTotals,
  parseQwenIncremental,
  resolveQwenSessionFiles,
  extractAmpThread,
  ampUsageToTotals,
  parseAmpIncremental,
  resolveAmpThreadFiles,
  normalizeWarpRow,
  warpUsageToTotals,
  parseWarpIncremental,
  resolveStepCodeSessionFiles,
  parseStepCodeIncremental,
  parseRolloutIncremental,
  listRolloutFiles,
  resolveFreePiSessionFiles,
  parseFreePiIncremental,
  resolveSclawSessionFiles,
  parseSclawIncremental,
  resolveQuworkHome,
  resolveQuworkSessionFiles,
  parseQuworkIncremental,
  resolveLobsteraiHome,
  resolveLobsteraiSessionFiles,
  parseLobsteraiIncremental,
  parseDshIncremental,
} = require("../src/lib/rollout");
const {
  discoverSessionFiles,
  scanStepCodeSession,
} = require("../src/lib/session-analytics");
const { mapSessionRow } = require("../src/lib/session-upload");
const { createHashedReadStream } = require("../src/lib/file-hash");

async function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-new-sources-"));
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

test("Qwen usage keeps cached input as a subset and folds thoughts into output", () => {
  const totals = qwenUsageToTotals({
    promptTokenCount: 100,
    cachedContentTokenCount: 20,
    candidatesTokenCount: 30,
    thoughtsTokenCount: 5,
  });
  assert.deepEqual(totals, {
    input_tokens: 80,
    cached_input_tokens: 20,
    cache_creation_input_tokens: 0,
    output_tokens: 35,
    reasoning_output_tokens: 5,
    total_tokens: 135,
    billable_total_tokens: 135,
    total_cost_usd: 0,
    conversation_count: 1,
  });
  assert.equal(extractQwenRecord({ usageMetadata: {} }), null);
});

test("Qwen incremental parser dedups replayed uuid records", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "session.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    const line = JSON.stringify({
      uuid: "qwen-1",
      sessionId: "s1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "qwen3-coder-plus",
      usageMetadata: {
        promptTokenCount: 100,
        cachedContentTokenCount: 20,
        candidatesTokenCount: 30,
        thoughtsTokenCount: 5,
      },
    });
    fs.writeFileSync(file, `${line}\n`);
    const cursors = {};
    const first = await parseQwenIncremental({
      files: [file],
      cursors,
      queuePath,
    });
    const second = await parseQwenIncremental({
      files: [file],
      cursors,
      queuePath,
    });
    const rows = readQueue(queuePath);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(second.cursorUnchanged, true);
    assert.ok(cursors.qwen.sourceBuckets);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].source, "qwen");
    assert.equal(rows[0].total_tokens, 135);
  });
});

test("Qwen prototype-shaped record ids survive cursor round trips", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "session.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    const record = (uuid) => JSON.stringify({
      uuid,
      sessionId: "s1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "qwen3-coder-plus",
      usageMetadata: {
        promptTokenCount: 1,
        cachedContentTokenCount: 0,
        candidatesTokenCount: 0,
        thoughtsTokenCount: 0,
      },
    });
    fs.writeFileSync(file, `${record("__proto__")}\n`);
    const cursors = {};
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 1);

    const persisted = JSON.parse(JSON.stringify(cursors));
    fs.appendFileSync(file, `${record("constructor")}\n`);
    await parseQwenIncremental({ files: [file], cursors: persisted, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 2);
    assert.equal(
      Object.hasOwn(persisted.qwen.fileOffsets[file].records, "__proto__"),
      true,
    );
    assert.equal({}.polluted, undefined);
  });
});

test("Qwen truncation and replay past the dedup cap cannot double-count", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "session.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    const lines = Array.from({ length: 10_050 }, (_, index) => JSON.stringify({
      uuid: `qwen-${index}`,
      sessionId: "s1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "qwen3-coder-plus",
      usageMetadata: {
        promptTokenCount: 1,
        cachedContentTokenCount: 0,
        candidatesTokenCount: 0,
        thoughtsTokenCount: 0,
      },
    }));
    fs.writeFileSync(file, `${lines.join("\n")}\n`);
    const cursors = {};
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 10_050);
    assert.equal(Object.keys(cursors.qwen.fileOffsets[file].records).length, 10_050);

    fs.writeFileSync(file, `${lines.join("\n")}\n`);
    const future = new Date(Date.now() + 2_000);
    fs.utimesSync(file, future, future);
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 10_050);
  });
});

test("Qwen same-size rewrites replace old usage and missing files subtract it", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "session.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    const record = (prompt, candidates) => JSON.stringify({
      uuid: "qwen-1",
      sessionId: "s1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "qwen3-coder-plus",
      usageMetadata: {
        promptTokenCount: prompt,
        cachedContentTokenCount: 0,
        candidatesTokenCount: candidates,
        thoughtsTokenCount: 0,
      },
    });
    fs.writeFileSync(file, `${record(100, 30)}\n`);
    const cursors = {};
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 130);

    fs.writeFileSync(file, `${record(101, 31)}\n`);
    const future = new Date(Date.now() + 2_000);
    fs.utimesSync(file, future, future);
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 132);

    fs.unlinkSync(file);
    await parseQwenIncremental({ files: [], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 0);
  });
});

test("Qwen malformed records and discovery errors abort without advancing cursors", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "session.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    fs.writeFileSync(file, `${JSON.stringify({
      uuid: "qwen-1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "qwen3-coder-plus",
      usageMetadata: { promptTokenCount: 10 },
    })}\n`);
    const cursors = {};
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    const before = structuredClone(cursors);
    const queueBefore = fs.readFileSync(queuePath, "utf8");
    fs.appendFileSync(file, "{not-json}\n");
    await assert.rejects(parseQwenIncremental({ files: [file], cursors, queuePath }));
    assert.deepEqual(cursors, before);
    assert.equal(fs.readFileSync(queuePath, "utf8"), queueBefore);

    const blockedRoot = path.join(dir, "blocked");
    fs.mkdirSync(blockedRoot);
    fs.writeFileSync(path.join(blockedRoot, "projects"), "not-a-directory");
    await assert.rejects(resolveQwenSessionFiles({ TOKENUSAGE_QWEN_HOME: blockedRoot }));
  });
});

test("Qwen partial final records wait for completion without double-counting", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "session.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    const first = JSON.stringify({
      uuid: "qwen-1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "qwen3-coder-plus",
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 30 },
    });
    const second = JSON.stringify({
      uuid: "qwen-2",
      timestamp: "2026-12-02T10:06:00.000Z",
      model: "qwen3-coder-plus",
      usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10 },
    });
    fs.writeFileSync(file, `${first}\n${second.slice(0, 20)}`);
    const cursors = {};
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 130);

    fs.appendFileSync(file, `${second.slice(20)}\n`);
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 190);
  });
});

test("Qwen larger same-inode rewrites rebuild from the file start", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "session.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    const record = (id, prompt, padding) => JSON.stringify({
      uuid: id,
      sessionId: "s1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "qwen3-coder-plus",
      padding: "x".repeat(padding),
      usageMetadata: {
        promptTokenCount: prompt,
        cachedContentTokenCount: 0,
        candidatesTokenCount: 0,
        thoughtsTokenCount: 0,
      },
    });
    fs.writeFileSync(file, `${record("qwen-1", 100, 200)}\n`);
    const cursors = {};
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 100);

    fs.writeFileSync(file, `${record("qwen-1", 200, 400)}\n${record("qwen-2", 50, 0)}\n`);
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 250);
  });
});

test("Qwen deduplicates the same uuid across files and retracts removed copies", async () => {
  await withTempDir(async (dir) => {
    const first = path.join(dir, "a.jsonl");
    const second = path.join(dir, "b.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    const record = (id, prompt) => JSON.stringify({
      uuid: id,
      sessionId: "s1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "qwen3-coder-plus",
      usageMetadata: {
        promptTokenCount: prompt,
        cachedContentTokenCount: 0,
        candidatesTokenCount: 0,
        thoughtsTokenCount: 0,
      },
    });
    fs.writeFileSync(first, `${record("shared", 100)}\n`);
    fs.writeFileSync(second, `${record("shared", 100)}\n${record("unique", 50)}\n`);
    const cursors = {};
    await parseQwenIncremental({ files: [first, second], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 150);

    await parseQwenIncremental({ files: [second], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 150);
  });
});

test("hashed file reads reject source errors instead of crashing", async () => {
  await assert.rejects(
    async () => {
      for await (const _chunk of createHashedReadStream(path.join(os.tmpdir(), `missing-tokenusage-${process.pid}.jsonl`)).stream) {
        // Consume the stream so the source error must reject this iterator.
      }
    },
    { code: "ENOENT" },
  );
});

test("Qwen legacy cursors rebuild only their own source buckets", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "session.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    fs.writeFileSync(file, `${JSON.stringify({
      uuid: "qwen-1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "qwen3-coder-plus",
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 30 },
    })}\n`);
    const cursors = {};
    await parseQwenIncremental({ files: [file], cursors, queuePath });
    const qwenKey = Object.keys(cursors.hourly.buckets).find((key) => key.startsWith("qwen|"));
    const otherKey = "codex|gpt-5|2026-12-02T10:00:00.000Z";
    cursors.hourly.buckets[otherKey] = structuredClone(cursors.hourly.buckets[qwenKey]);
    const otherBefore = structuredClone(cursors.hourly.buckets[otherKey]);
    cursors.qwen.version = 1;
    cursors.qwen.seenIds = ["qwen-1"];
    delete cursors.qwen.fileOffsets[file].records;

    await parseQwenIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 130);
    assert.deepEqual(cursors.hourly.buckets[otherKey], otherBefore);
    assert.equal(cursors.qwen.version, 3);
    assert.equal(cursors.qwen.seenIds, undefined);
  });
});

let DatabaseSync;
try { ({ DatabaseSync } = require("node:sqlite")); } catch { /* older Node */ }

test("Qwen Work CN reads its OpenCode-fork SQLite DB once and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const qwenWorkDir = path.join(dir, "qwenwork");
    fs.mkdirSync(qwenWorkDir, { recursive: true });
    const dbPath = path.join(qwenWorkDir, "qwenwork.db");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)");
    const ts = Date.UTC(2026, 11, 15, 2, 0, 0);
    insert.run("msg-1", "ses-1", ts, ts + 1000, JSON.stringify({
      role: "assistant",
      modelID: "glm-5.4",
      providerID: "zai",
      tokens: { total: 36281, input: 36095, output: 36, reasoning: 22, cache: { write: 0, read: 128 } },
      time: { created: ts, completed: ts + 1000 },
    }));
    db.close();

    const env = { TOKENUSAGE_QWENWORK_HOME: qwenWorkDir };
    assert.equal(resolveQwenWorkNativeDbPath({ home: dir, env }), dbPath);
    const dbMessages = readOpencodeDbMessages(dbPath);
    assert.equal(dbMessages.length, 1);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseOpencodeDbIncremental({
      dbMessages, dbPath, source: "qwenwork", cursorKey: "qwenwork", cursors, queuePath,
    });
    const second = await parseOpencodeDbIncremental({
      dbMessages, dbPath, source: "qwenwork", cursorKey: "qwenwork", cursors, queuePath,
    });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].source, "qwenwork");
    assert.equal(rows[0].model, "glm-5.4");
    assert.equal(rows[0].input_tokens, 36095);
    assert.equal(rows[0].cached_input_tokens, 128);
    assert.equal(rows[0].output_tokens, 36);
    assert.equal(rows[0].reasoning_output_tokens, 22);
    assert.equal(rows[0].total_tokens, 36281);
  });
});

test("Phanthy Code reads its OpenCode-fork SQLite DB once and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dataDir = path.join(dir, "phanthy-codeo");
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "opencode.db");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)");
    const ts = Date.UTC(2026, 11, 15, 10, 0, 0);
    insert.run("msg-1", "ses-1", ts, ts + 1000, JSON.stringify({
      role: "assistant",
      modelID: "deepseek-v4.1-flash-1214",
      providerID: "phanthy",
      tokens: { total: 32915, input: 31029, output: 161, reasoning: 61, cache: { write: 0, read: 1664 } },
      time: { created: ts, completed: ts + 1000 },
    }));
    db.close();

    const env = { TOKENUSAGE_PHANTHY_CODE_HOME: dataDir };
    assert.equal(resolvePhanthyCodeNativeDbPath({ home: dir, env }), dbPath);
    const dbMessages = readOpencodeDbMessages(dbPath);
    assert.equal(dbMessages.length, 1);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseOpencodeDbIncremental({
      dbMessages, dbPath, source: "phanthy-code", cursorKey: "phanthycode", cursors, queuePath,
    });
    const second = await parseOpencodeDbIncremental({
      dbMessages, dbPath, source: "phanthy-code", cursorKey: "phanthycode", cursors, queuePath,
    });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].source, "phanthy-code");
    assert.equal(rows[0].model, "deepseek-v4.1-flash-1214");
    assert.equal(rows[0].input_tokens, 31029);
    assert.equal(rows[0].cached_input_tokens, 1664);
    assert.equal(rows[0].output_tokens, 161);
    assert.equal(rows[0].reasoning_output_tokens, 61);
    assert.equal(rows[0].total_tokens, 32915);
  });
});

test("DevEco Code reads its OpenCode-fork SQLite DB once and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dataDir = path.join(dir, "deveco");
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "deveco-stable.db");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)");
    const ts = Date.UTC(2026, 11, 14, 11, 39, 0);
    insert.run("msg-1", "ses-1", ts, ts + 1000, JSON.stringify({
      role: "assistant",
      modelID: "DeepSeek-V4.1-Flash-1017",
      providerID: "deveco",
      path: { cwd: "E:\\\\company-project\\\\partner-manager-antd-v3" },
      tokens: { total: 26324, input: 1, output: 9, reasoning: 0, cache: { write: 0, read: 26314 } },
      time: { created: ts, completed: ts + 1000 },
    }));
    db.close();

    assert.equal(
      resolveDevecoNativeDbPath({ home: dir, env: {} }),
      path.join(dir, ".local", "share", "deveco", "deveco-stable.db"),
    );
    const env = { TOKENUSAGE_DEVECO_HOME: dataDir };
    assert.equal(resolveDevecoNativeDbPath({ home: dir, env }), dbPath);
    const dbMessages = readOpencodeDbMessages(dbPath);
    assert.equal(dbMessages.length, 1);
    assert.equal(dbMessages[0].data.path.cwd, "E:\\\\company-project\\\\partner-manager-antd-v3");

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseOpencodeDbIncremental({
      dbMessages, dbPath, source: "deveco", cursorKey: "deveco", cursors, queuePath,
    });
    const second = await parseOpencodeDbIncremental({
      dbMessages, dbPath, source: "deveco", cursorKey: "deveco", cursors, queuePath,
    });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].source, "deveco");
    assert.equal(rows[0].model, "DeepSeek-V4.1-Flash-1017");
    assert.equal(rows[0].input_tokens, 1);
    assert.equal(rows[0].cached_input_tokens, 26314);
    assert.equal(rows[0].output_tokens, 9);
    assert.equal(rows[0].total_tokens, 26324);
  });
});

test("Freecode reads its OpenCode v2 SQLite DB once and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dataDir = path.join(dir, ".freecode", "native", "data", "opencode");
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "opencode.db");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT, time_created INTEGER, time_updated INTEGER);
      CREATE TABLE session_message (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL,
        time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL
      );
    `);
    const ts = Date.UTC(2026, 11, 25, 16, 47, 19);
    db.prepare("INSERT INTO session_v2 (id, directory, time_created, time_updated) VALUES (?, ?, ?, ?)")
      .run("ses-freecode-1", "F:/projects/okr-tree", ts, ts + 1000);
    db.prepare("INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("msg-1", "ses-freecode-1", "assistant", 1, ts, ts + 1000, JSON.stringify({
        model: { id: "free", providerID: "freecode", variant: "default" },
        tokens: { input: 20610, output: 212, reasoning: 0, cache: { read: 0, write: 0 } },
        cost: 0,
        time: { created: ts, completed: ts + 1000 },
      }));
    db.close();

    assert.equal(
      resolveFreecodeNativeDbPath({ home: dir, env: {} }),
      dbPath,
    );
    assert.equal(
      resolveFreecodeNativeDbPath({ home: dir, env: { TOKENUSAGE_FREECODE_HOME: dataDir } }),
      dbPath,
    );
    const dbMessages = readOpencodeDbMessages(dbPath);
    assert.equal(dbMessages.length, 1);
    assert.equal(dbMessages[0].data.path.cwd, "F:/projects/okr-tree");

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseOpencodeDbIncremental({
      dbMessages, dbPath, source: "freecode", cursorKey: "freecode", cursors, queuePath,
    });
    const second = await parseOpencodeDbIncremental({
      dbMessages, dbPath, source: "freecode", cursorKey: "freecode", cursors, queuePath,
    });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].source, "freecode");
    assert.equal(rows[0].model, "free");
    assert.equal(rows[0].input_tokens, 20610);
    assert.equal(rows[0].output_tokens, 212);
    assert.equal(rows[0].total_tokens, 20822);
  });
});

test("QuWork reads its bundled DSH v4 zstd session logs once and stays idempotent", async () => {
  await withTempDir(async (dir) => {
    const sessionDir = path.join(dir, "sessions", "--F-projects-demo--", "session-quwork-1");
    fs.mkdirSync(sessionDir, { recursive: true });
    const filePath = path.join(sessionDir, "session.v4.jsonl.zstd");
    const header = JSON.stringify({
      type: "session", version: 4, id: "session-quwork-1", createdAt: 1798254577604, cwd: "F:\\projects\\demo",
    });
    const headerEvent = JSON.stringify({
      type: "request/header", seq: 1, time: 1798254577608,
      data: { header: { config: { provider: "deepseek-official", model: "deepseek-flash" } } },
    });
    const assistant = JSON.stringify({
      type: "assistant/message", seq: 18, time: 1798254501114,
      data: {
        message: { role: "assistant", source: { kind: "model", provider: "deepseek-official", model: "deepseek-flash" } },
        usage: { inputTokens: 2171, outputTokens: 396, cacheReadTokens: 20608, cacheWriteTokens: 0, totalTokens: 23175 },
      },
    });
    // Harness appends one independent zstd frame per batch; the kernel must
    // decode every concatenated frame, not just the first.
    fs.writeFileSync(filePath, Buffer.concat([
      zlib.zstdCompressSync(Buffer.from(`${header}\n${headerEvent}\n`)),
      zlib.zstdCompressSync(Buffer.from(`${assistant}\n`)),
    ]));

    const env = { TOKENUSAGE_QUWORK_HOME: dir };
    assert.equal(resolveQuworkHome(env), dir);
    const sessionFiles = await resolveQuworkSessionFiles(env);
    assert.deepEqual(sessionFiles, [filePath]);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseQuworkIncremental({ sessionFiles, cursors, queuePath });
    const second = await parseQuworkIncremental({ sessionFiles, cursors, queuePath });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].source, "quwork");
    assert.equal(rows[0].model, "deepseek-flash");
    assert.equal(rows[0].input_tokens, 2171);
    assert.equal(rows[0].cached_input_tokens, 20608);
    assert.equal(rows[0].output_tokens, 396);
    assert.equal(rows[0].total_tokens, 23175);
    assert.ok(cursors.quwork, "QuWork owns its own cursor namespace");
    assert.equal(cursors.dsh, undefined, "QuWork must not write the standalone dsh cursor");

    // The standalone DeepSeek Harness path keeps its default source + cursor.
    const dshQueuePath = path.join(dir, "dsh-queue.jsonl");
    const dshCursors = {};
    const dshResult = await parseDshIncremental({
      sessionFiles, cursors: dshCursors, queuePath: dshQueuePath,
    });
    const dshRows = readQueue(dshQueuePath).filter((r) => r.total_tokens > 0);
    assert.equal(dshResult.eventsAggregated, 1);
    assert.ok(dshCursors.dsh, "default dsh parser still uses cursors.dsh");
    assert.equal(dshRows[0].source, "dsh");
    assert.equal(dshRows[0].total_tokens, 23175);
  });
});

test("LobsterAI reads its bundled DSH v4 zstd session logs once and stays idempotent", async () => {
  await withTempDir(async (dir) => {
    const sessionDir = path.join(dir, "sessions", "--E-projects-demo--", "session-lobsterai-1");
    fs.mkdirSync(sessionDir, { recursive: true });
    const filePath = path.join(sessionDir, "session.v4.jsonl.zstd");
    const header = JSON.stringify({
      type: "session", version: 4, id: "session-lobsterai-1", createdAt: 1798429086524, cwd: "E:\\projects\\demo",
    });
    const headerEvent = JSON.stringify({
      type: "request/header", seq: 1, time: 1798429087098,
      data: { header: { config: { provider: "lobsterai-server", model: "kimi-k3.2-flash" } } },
    });
    const assistant = JSON.stringify({
      type: "assistant/message", seq: 22, time: 1798429094642,
      data: {
        message: { role: "assistant", source: { kind: "model", provider: "lobsterai-server", model: "kimi-k3.2-flash" } },
        usage: { inputTokens: 166, outputTokens: 735, cacheReadTokens: 5632, cacheWriteTokens: 7168, totalTokens: 13701 },
      },
    });
    fs.writeFileSync(filePath, Buffer.concat([
      zlib.zstdCompressSync(Buffer.from(`${header}\n${headerEvent}\n`)),
      zlib.zstdCompressSync(Buffer.from(`${assistant}\n`)),
    ]));

    // Default home: Electron userData directory + dsh-profile per platform.
    assert.equal(
      resolveLobsteraiHome(
        { APPDATA: "C:\\Users\\demo\\AppData\\Roaming" },
        { platform: "win32", home: "C:\\Users\\demo" },
      ),
      path.join("C:\\Users\\demo\\AppData\\Roaming", "LobsterAI", "dsh-profile"),
    );
    assert.equal(
      resolveLobsteraiHome({}, { platform: "darwin", home: "/Users/demo" }),
      path.join("/Users/demo", "Library", "Application Support", "LobsterAI", "dsh-profile"),
    );
    assert.equal(
      resolveLobsteraiHome({}, { platform: "linux", home: "/home/demo" }),
      path.join("/home/demo", ".config", "LobsterAI", "dsh-profile"),
    );

    const env = { TOKENUSAGE_LOBSTERAI_HOME: dir };
    assert.equal(resolveLobsteraiHome(env), dir);
    const sessionFiles = await resolveLobsteraiSessionFiles(env);
    assert.deepEqual(sessionFiles, [filePath]);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseLobsteraiIncremental({ sessionFiles, cursors, queuePath });
    const second = await parseLobsteraiIncremental({ sessionFiles, cursors, queuePath });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].source, "lobsterai");
    assert.equal(rows[0].model, "kimi-k3.2-flash");
    assert.equal(rows[0].input_tokens, 166);
    assert.equal(rows[0].cached_input_tokens, 5632);
    assert.equal(rows[0].cache_creation_input_tokens, 7168);
    assert.equal(rows[0].output_tokens, 735);
    assert.equal(rows[0].total_tokens, 13701);
    assert.ok(cursors.lobsterai, "LobsterAI owns its own cursor namespace");
    assert.equal(cursors.quwork, undefined, "LobsterAI must not write the QuWork cursor");
    assert.equal(cursors.dsh, undefined, "LobsterAI must not write the standalone dsh cursor");
  });
});

test("Loomy reads usage_json rows, splits inclusive input, and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "loomy.sqlite");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT, status TEXT, created_at INTEGER, usage_json TEXT);
      CREATE TABLE conversations (id TEXT PRIMARY KEY, created_at INTEGER, project_id TEXT, model_selection_json TEXT);
      CREATE TABLE projects (id TEXT PRIMARY KEY, directory TEXT);
      CREATE TABLE runs (id TEXT PRIMARY KEY, conversation_id TEXT, harness TEXT, config_json TEXT, workspace_dir TEXT, created_at INTEGER);
    `);
    const hour = Date.UTC(2026, 11, 16, 2, 0, 0);
    db.prepare("INSERT INTO projects (id, directory) VALUES (?, ?)")
      .run("proj-1", "E:\\personal-project\\token-usage");
    db.prepare("INSERT INTO conversations (id, created_at, project_id, model_selection_json) VALUES (?, ?, ?, ?)")
      .run("conv-1", hour, "proj-1", JSON.stringify({ providerId: "official", modelId: "deepseek-v4.1-flash-1017" }));
    // Second conversation: no project row, model selection left on "auto" — the
    // run snapshot has to supply both the working directory and the model.
    db.prepare("INSERT INTO conversations (id, created_at, project_id, model_selection_json) VALUES (?, ?, ?, ?)")
      .run("conv-2", hour + 3_600_000, null, JSON.stringify({ providerId: "official", modelId: "auto" }));
    db.prepare("INSERT INTO runs (id, conversation_id, harness, config_json, workspace_dir, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run("run-1", "conv-1", "sparkharness", JSON.stringify({ defaults: { harnessProfileId: "sparkharness" }, harnessProfiles: { sparkharness: { modelId: "deepseek-v4.1-flash-1017", providerId: "official" } } }), "C:\\Users\\x\\.loomy\\workspaces\\default", hour);
    db.prepare("INSERT INTO runs (id, conversation_id, harness, config_json, workspace_dir, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run("run-2", "conv-2", "sparkharness", JSON.stringify({ defaults: { harnessProfileId: "sparkharness" }, harnessProfiles: { sparkharness: { modelId: "deepseek-v4.2-pro", providerId: "official" } } }), "E:\\personal-project\\margin", hour + 3_600_000);
    const insertMessage = db.prepare("INSERT INTO messages (id, conversation_id, role, status, created_at, usage_json) VALUES (?, ?, ?, ?, ?, ?)");
    // Inclusive prompt counters: 12,335 total prompt of which 12,032 is cache read.
    insertMessage.run("msg-1", "conv-1", "assistant", "streaming", hour, JSON.stringify({
      inputTokens: 12335, outputTokens: 78, totalTokens: 12413, cacheReadTokens: 12032, cacheWriteTokens: 0, firstTokenMs: 1264, generationMs: 402,
    }));
    insertMessage.run("msg-2", "conv-2", "assistant", "completed", hour + 3_600_000, JSON.stringify({
      inputTokens: 2048, outputTokens: 32, totalTokens: 2080, cacheReadTokens: 0, cacheWriteTokens: 0, firstTokenMs: 700, generationMs: 900,
    }));
    // User rows and empty usage payloads are never usage.
    insertMessage.run("msg-3", "conv-1", "user", "completed", hour, null);
    insertMessage.run("msg-4", "conv-1", "assistant", "completed", hour, "{}");
    db.close();

    const env = { TOKENUSAGE_LOOMY_HOME: dataDir };
    assert.equal(resolveLoomyNativeDbPath({ home: dir, env }), dbPath);
    assert.deepEqual(
      normalizeLoomyUsage(JSON.stringify({ inputTokens: 100, outputTokens: 5, cacheReadTokens: 90, cacheWriteTokens: 5, totalTokens: 105 })),
      { input: 5, output: 5, reasoning: 0, cache: { read: 90, write: 5 } },
    );
    // A harness that reports cache writes separately gives
    // totalTokens = inputTokens + outputTokens + cacheWriteTokens: do not
    // subtract cacheWrite from input in that shape.
    assert.deepEqual(
      normalizeLoomyUsage(JSON.stringify({ inputTokens: 100, outputTokens: 5, cacheReadTokens: 90, cacheWriteTokens: 5, totalTokens: 110 })),
      { input: 10, output: 5, reasoning: 0, cache: { read: 90, write: 5 } },
    );
    assert.deepEqual(
      normalizeLoomyUsage(JSON.stringify({ totalTokens: 500 })),
      { input: 500, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    );
    assert.equal(normalizeLoomyUsage("{}"), null);

    const dbMessages = readLoomyDbMessages(dbPath);
    assert.equal(dbMessages.length, 2);
    const [first, second] = dbMessages;
    assert.equal(first.id, "msg-1");
    assert.equal(first.sessionID, "conv-1");
    assert.deepEqual(first.data.tokens, { input: 303, output: 78, reasoning: 0, cache: { read: 12032, write: 0 } });
    assert.equal(first.data.modelID, "deepseek-v4.1-flash-1017");
    assert.equal(first.data.providerID, "official");
    assert.equal(first.data.path.cwd, "E:\\personal-project\\token-usage");
    // conv-2 has no project row and an "auto" selection: run fallbacks apply.
    assert.equal(second.data.modelID, "deepseek-v4.2-pro");
    assert.equal(second.data.path.cwd, "E:\\personal-project\\margin");

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const firstPass = await parseLoomyDbIncremental({ dbMessages, dbPath, cursors, queuePath });
    const secondPass = await parseLoomyDbIncremental({ dbMessages, dbPath, cursors, queuePath });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(firstPass.eventsAggregated, 2);
    assert.equal(secondPass.eventsAggregated, 0);
    const primary = rows.find((r) => r.model === "deepseek-v4.1-flash-1017");
    assert.ok(primary);
    assert.equal(primary.source, "loomy");
    assert.equal(primary.input_tokens, 303);
    assert.equal(primary.cached_input_tokens, 12032);
    assert.equal(primary.output_tokens, 78);
    assert.equal(primary.total_tokens, 12413);
  });
});

test("Amp usage ledger wins over message fallback and stays idempotent", async () => {
  const thread = {
    id: "T-1",
    messages: [
      {
        id: "m1",
        role: "assistant",
        usage: { inputTokens: 999, outputTokens: 999 },
      },
    ],
    usageLedger: {
      events: [
        {
          id: "e1",
          timestamp: "2026-12-02T11:05:00.000Z",
          model: "claude-sonnet-4",
          tokens: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1 },
        },
      ],
    },
  };
  assert.deepEqual(
    ampUsageToTotals({
      inputTokens: 10,
      outputTokens: 5,
      cacheReadInputTokens: 2,
    }),
    {
      input_tokens: 10,
      cached_input_tokens: 2,
      cache_creation_input_tokens: 0,
      output_tokens: 5,
      reasoning_output_tokens: 0,
      total_tokens: 17,
      billable_total_tokens: 17,
      total_cost_usd: 0,
      conversation_count: 1,
    },
  );
  assert.equal(extractAmpThread(thread).length, 1);
  assert.equal(extractAmpThread(thread)[0].id, "e1");

  await withTempDir(async (dir) => {
    const file = path.join(dir, "T-1.json");
    const queuePath = path.join(dir, "queue.jsonl");
    fs.writeFileSync(file, JSON.stringify(thread));
    const cursors = {};
    const first = await parseAmpIncremental({
      files: [file],
      cursors,
      queuePath,
    });
    const second = await parseAmpIncremental({
      files: [file],
      cursors,
      queuePath,
    });
    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(second.cursorUnchanged, true);
    assert.ok(cursors.amp.sourceBuckets);
    assert.equal(readQueue(queuePath)[0].source, "amp");
  });
});

test("Amp prototype-shaped event ids survive cursor round trips", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "T-1.json");
    const queuePath = path.join(dir, "queue.jsonl");
    const thread = {
      id: "T-1",
      usageLedger: {
        events: [{
          id: "__proto__",
          timestamp: "2026-12-02T11:05:00.000Z",
          model: "claude-sonnet-4",
          tokens: { input: 1, output: 0 },
        }],
      },
    };
    fs.writeFileSync(file, JSON.stringify(thread));
    const cursors = {};
    await parseAmpIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 1);

    const persisted = JSON.parse(JSON.stringify(cursors));
    thread.usageLedger.events.push({
      id: "constructor",
      timestamp: "2026-12-02T11:05:00.000Z",
      model: "claude-sonnet-4",
      tokens: { input: 1, output: 0 },
    });
    fs.writeFileSync(file, JSON.stringify(thread));
    await parseAmpIncremental({ files: [file], cursors: persisted, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 2);
    assert.equal(
      Object.hasOwn(persisted.amp.fileOffsets[file].records, "__proto__"),
      true,
    );
    assert.equal({}.polluted, undefined);
  });
});

test("Amp deduplicates event ids across thread files", async () => {
  await withTempDir(async (dir) => {
    const first = path.join(dir, "a.json");
    const second = path.join(dir, "b.json");
    const queuePath = path.join(dir, "queue.jsonl");
    const thread = (id, input) => ({
      id,
      usageLedger: {
        events: [{
          id: "__proto__",
          timestamp: "2026-12-02T11:05:00.000Z",
          model: "claude-sonnet-4",
          tokens: { input, output: 0 },
        }],
      },
    });
    fs.writeFileSync(first, JSON.stringify(thread("T-1", 100)));
    fs.writeFileSync(second, JSON.stringify(thread("T-2", 100)));
    const cursors = {};
    await parseAmpIncremental({ files: [first, second], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 100);

    await parseAmpIncremental({ files: [second], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 100);
  });
});

test("Amp larger same-inode rewrites replace prior usage", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "T-1.json");
    const queuePath = path.join(dir, "queue.jsonl");
    const thread = (input, padding) => ({
      id: "T-1",
      padding: "x".repeat(padding),
      usageLedger: {
        events: [{
          id: "e1",
          timestamp: "2026-12-02T11:05:00.000Z",
          model: "claude-sonnet-4",
          tokens: { input, output: 0 },
        }],
      },
    });
    fs.writeFileSync(file, JSON.stringify(thread(100, 200)));
    const cursors = {};
    await parseAmpIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 100);

    fs.writeFileSync(file, JSON.stringify(thread(200, 400)));
    await parseAmpIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 200);
  });
});

test("Amp malformed threads and discovery errors abort without advancing cursors", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "T-1.json");
    const queuePath = path.join(dir, "queue.jsonl");
    fs.writeFileSync(file, JSON.stringify({
      id: "T-1",
      usageLedger: {
        events: [{
          id: "e1",
          timestamp: "2026-12-02T11:05:00.000Z",
          model: "claude-sonnet-4",
          tokens: { input: 10, output: 5 },
        }],
      },
    }));
    const cursors = {};
    await parseAmpIncremental({ files: [file], cursors, queuePath });
    const before = structuredClone(cursors);
    const queueBefore = fs.readFileSync(queuePath, "utf8");
    fs.writeFileSync(file, "{not-json}");
    await assert.rejects(parseAmpIncremental({ files: [file], cursors, queuePath }));
    assert.deepEqual(cursors, before);
    assert.equal(fs.readFileSync(queuePath, "utf8"), queueBefore);

    const blockedRoot = path.join(dir, "blocked");
    fs.mkdirSync(blockedRoot);
    fs.writeFileSync(path.join(blockedRoot, "threads"), "not-a-directory");
    await assert.rejects(resolveAmpThreadFiles({ TOKENUSAGE_AMP_HOME: blockedRoot }));
  });
});

test("Amp replay past the dedup cap and missing threads cannot double-count", async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, "T-1.json");
    const queuePath = path.join(dir, "queue.jsonl");
    const thread = {
      id: "T-1",
      usageLedger: {
        events: Array.from({ length: 10_050 }, (_, index) => ({
          id: `e-${index}`,
          timestamp: "2026-12-02T11:05:00.000Z",
          model: "claude-sonnet-4",
          tokens: { input: 1, output: 0 },
        })),
      },
    };
    fs.writeFileSync(file, JSON.stringify(thread));
    const cursors = {};
    await parseAmpIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 10_050);

    fs.writeFileSync(file, JSON.stringify(thread));
    const future = new Date(Date.now() + 2_000);
    fs.utimesSync(file, future, future);
    await parseAmpIncremental({ files: [file], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 10_050);

    fs.unlinkSync(file);
    await parseAmpIncremental({ files: [], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 0);
  });
});

test("Warp normalizes direct and JSON encoded usage without inventing zero rows", () => {
  assert.equal(warpUsageToTotals({ input_tokens: 0, output_tokens: 0 }), null);
  const row = normalizeWarpRow({
    id: "conversation-1",
    updated_at: "2026-12-02T12:00:00.000Z",
    model: "gpt-5",
    total_charged_usage: JSON.stringify({
      inputTokens: 10,
      outputTokens: 5,
      cacheReadInputTokens: 2,
    }),
  });
  assert.equal(row.id, "conversation-1");
  assert.equal(row.totals.total_tokens, 17);
});

test("Warp falls back to ai_queries when conversation usage is absent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "warp.sqlite");
    const queuePath = path.join(dir, "queue.jsonl");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE agent_conversations (id TEXT PRIMARY KEY, updated_at INTEGER, model TEXT, usage TEXT)");
    db.exec("CREATE TABLE ai_queries (id TEXT PRIMARY KEY, updated_at INTEGER, model TEXT, usage TEXT)");
    db.prepare("INSERT INTO ai_queries (id, updated_at, model, usage) VALUES (?, ?, ?, ?)")
      .run("q1", Date.parse("2026-12-02T10:05:00.000Z"), "auto", JSON.stringify({ input_tokens: 20, output_tokens: 5 }));
    db.close();

    const cursors = {};
    await parseWarpIncremental({ dbPaths: [dbPath], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 25);
  });
});

test("Warp accepts an empty agent table without an ai_queries fallback table", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "warp.sqlite");
    const queuePath = path.join(dir, "queue.jsonl");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE agent_conversations (id TEXT PRIMARY KEY, updated_at INTEGER, model TEXT, usage TEXT)");
    db.close();

    const cursors = {};
    await parseWarpIncremental({ dbPaths: [dbPath], cursors, queuePath });
    assert.deepEqual(cursors.warp.buckets, {});
    assert.equal(fs.existsSync(queuePath), false);
  });
});

test("Warp disappeared databases subtract usage past the observation cap", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "warp.sqlite");
    const queuePath = path.join(dir, "queue.jsonl");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE agent_conversations (id TEXT PRIMARY KEY, updated_at INTEGER, model TEXT, usage TEXT)");
    const insert = db.prepare("INSERT INTO agent_conversations (id, updated_at, model, usage) VALUES (?, ?, ?, ?)");
    const timestamp = Date.UTC(2026, 11, 2, 11, 5);
    db.exec("BEGIN");
    for (let index = 0; index < 10_050; index += 1) {
      insert.run(`w-${index}`, timestamp, "warp-model", JSON.stringify({ input_tokens: 1, output_tokens: 0 }));
    }
    db.exec("COMMIT");
    db.close();

    const cursors = {};
    await parseWarpIncremental({ dbPaths: [dbPath], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 10_050);
    fs.unlinkSync(dbPath);
    await parseWarpIncremental({ dbPaths: [], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 0);
    assert.deepEqual(cursors.warp.buckets, {});
  });
});

test("Warp updated rows replace old usage and read failures preserve cursors", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "warp.sqlite");
    const queuePath = path.join(dir, "queue.jsonl");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE agent_conversations (id TEXT PRIMARY KEY, updated_at INTEGER, model TEXT, usage TEXT)");
    const insert = db.prepare("INSERT INTO agent_conversations (id, updated_at, model, usage) VALUES (?, ?, ?, ?)");
    const timestamp = Date.UTC(2026, 11, 2, 11, 5);
    insert.run("w-1", timestamp, "warp-model", JSON.stringify({ input_tokens: 10, output_tokens: 0 }));
    db.close();

    const cursors = {};
    await parseWarpIncremental({ dbPaths: [dbPath], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 10);
    const before = structuredClone(cursors);
    const queueBefore = fs.readFileSync(queuePath, "utf8");
    await assert.rejects(parseWarpIncremental({ dbPaths: [dir], cursors, queuePath }));
    assert.deepEqual(cursors, before);
    assert.equal(fs.readFileSync(queuePath, "utf8"), queueBefore);

    const invalidDb = path.join(dir, "invalid.sqlite");
    fs.writeFileSync(invalidDb, "not-a-sqlite-database");
    await assert.rejects(parseWarpIncremental({ dbPaths: [invalidDb], cursors, queuePath }));
    assert.deepEqual(cursors, before);
    assert.equal(fs.readFileSync(queuePath, "utf8"), queueBefore);

    const updateDb = new DatabaseSync(dbPath);
    updateDb.prepare("UPDATE agent_conversations SET usage = ? WHERE id = ?")
      .run(JSON.stringify({ input_tokens: 20, output_tokens: 0 }), "w-1");
    updateDb.close();
    await parseWarpIncremental({ dbPaths: [dbPath], cursors, queuePath });
    assert.equal(readQueue(queuePath).at(-1).total_tokens, 20);
  });
});

test("StepCode parses sessions incrementally, skips compaction, attributes project, and stays idempotent", async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, "my-app");
    fs.mkdirSync(path.join(projectDir, ".git"), { recursive: true });
    fs.writeFileSync(path.join(projectDir, ".git", "HEAD"), "ref: refs/heads/main\n");
    fs.writeFileSync(
      path.join(projectDir, ".git", "config"),
      '[remote "origin"]\n\turl = https://github.com/example/my-app.git\n',
    );
    const stepcodeHome = path.join(dir, ".stepcode");
    const sessionsDir = path.join(stepcodeHome, "agent", "sessions", "--my-app--");
    fs.mkdirSync(sessionsDir, { recursive: true });
    const sessionFile = path.join(sessionsDir, "2026-12-02T01-02-14-836Z_sess-1.jsonl");
    const queuePath = path.join(dir, "queue.jsonl");
    const projectQueuePath = path.join(dir, "project.queue.jsonl");

    const lines = [
      JSON.stringify({
        type: "session",
        version: 3,
        id: "01a23446-0934-7c4b-9eea-f52c72a5bccc",
        timestamp: "2026-12-02T01:02:14.836Z",
        cwd: projectDir,
      }),
      JSON.stringify({
        type: "session_info",
        id: "info-1",
        timestamp: "2026-12-02T01:02:15.000Z",
        name: "Add StepCode collector",
      }),
      JSON.stringify({
        type: "message",
        id: "user-1",
        timestamp: "2026-12-02T01:02:15.100Z",
        message: { role: "user", content: [{ type: "text", text: "implement stepcode" }] },
      }),
      JSON.stringify({
        type: "message",
        id: "asst-1",
        timestamp: "2026-12-02T01:02:17.598Z",
        message: {
          role: "assistant",
          provider: "step",
          model: "step-5",
          content: [{ type: "toolCall", name: "edit_file", arguments: {} }],
          usage: {
            input: 22571,
            output: 677,
            cacheRead: 1000,
            cacheWrite: 0,
            reasoning: 521,
            totalTokens: 24248,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        },
      }),
      // Top-level compaction carries no model and must be ignored by both bucket & session scans.
      JSON.stringify({
        type: "compaction",
        id: "comp-1",
        timestamp: "2026-12-02T01:05:00.000Z",
        usage: {
          input: 100000,
          output: 5000,
          cacheRead: 0,
          cacheWrite: 0,
          reasoning: 3000,
          totalTokens: 105000,
        },
      }),
    ];
    fs.writeFileSync(sessionFile, `${lines.join("\n")}\n`);

    const env = { TOKENUSAGE_STEPCODE_HOME: stepcodeHome };
    assert.deepEqual(resolveStepCodeSessionFiles(env), [sessionFile]);

    const cursors = {};
    const first = await parseStepCodeIncremental({
      cursors,
      queuePath,
      projectQueuePath,
      env,
    });
    const second = await parseStepCodeIncremental({
      cursors,
      queuePath,
      projectQueuePath,
      env,
    });

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);

    const rows = readQueue(queuePath);
    const active = rows.find((r) => r.total_tokens > 0);
    assert.ok(active, "expected a non-zero stepcode bucket");
    assert.equal(active.source, "stepcode");
    assert.equal(active.model, "step-5");
    assert.equal(active.input_tokens, 22571);
    assert.equal(active.cached_input_tokens, 1000);
    assert.equal(active.output_tokens, 677);
    assert.equal(active.reasoning_output_tokens, 521);
    assert.equal(active.total_tokens, 24248);
    assert.equal(active.project_key, "my-app");

    // Session analytics + cloud upload mapping (/sessions)
    const discovered = await discoverSessionFiles(dir, {});
    assert.deepEqual(discovered.stepcode, [sessionFile]);

    const session = await scanStepCodeSession(sessionFile);
    assert.ok(session, "expected scanned stepcode session");
    assert.equal(session.source, "stepcode");
    assert.equal(session.session_id, "01a23446-0934-7c4b-9eea-f52c72a5bccc");
    assert.equal(session.title, "Add StepCode collector");
    assert.equal(session.project_key, "my-app");
    assert.equal(session.model, "step-5");
    assert.equal(session.turns, 1);
    assert.equal(session.edit_turns, 1);
    assert.equal(session.retry_turns, 0);
    assert.equal(session.total_tokens, 24248);
    assert.equal(session.tokens.output_tokens, 677);
    assert.equal(session.tokens.reasoning_output_tokens, 521);
    // Pricing uses step-5 rates without double-billing reasoning:
    // (22571 * 1 + 677 * 2.7 + 1000 * 0.1) / 1_000_000 = 0.0244989
    assert.ok(Math.abs(session.cost_usd - 0.0244989) < 1e-9, `unexpected cost ${session.cost_usd}`);

    const uploaded = mapSessionRow(session);
    assert.ok(uploaded, "stepcode session must satisfy §2.4 upload contract");
    assert.equal(uploaded.source, "stepcode");
    assert.equal(uploaded.session_id, "01a23446-0934-7c4b-9eea-f52c72a5bccc");
    assert.equal(uploaded.total_tokens, 24248);
    assert.equal("title" in uploaded, false, "title must stay local-only");
    assert.equal("project_ref" in uploaded, false, "project_ref must stay local-only");
    assert.equal(uploaded.models.length, 1);
    assert.equal(uploaded.models[0].model, "step-5");
  });
});

test("Scix reads brain.db call events, keeps disjoint input as-is, and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "brain.db");
    const db = new DatabaseSync(dbPath);
    // brain.db stores the FULL event envelope JSON in `data`; `seq` restarts
    // per session and there is no timestamp column.
    db.exec(`
      CREATE TABLE events (session_id TEXT, seq INTEGER, run_id TEXT, type TEXT, data TEXT);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, kind TEXT, agent_id TEXT, workspace_path TEXT);
    `);
    const hour = Date.UTC(2026, 11, 16, 2, 0, 0);
    const startEvent = (sessionId, seq, callId) => JSON.stringify({
      type: "model/call-start", seq, time: hour + seq, data: { callId, provider: "scix", model: "dsflash-high", purpose: "agent" },
    });
    const endEvent = (sessionId, seq, callId, time, usage) => JSON.stringify({
      type: "model/call-end", seq, time, data: { callId, status: "completed", finishReason: "tool-calls", usage },
    });
    const insertEvent = db.prepare("INSERT INTO events (session_id, seq, run_id, type, data) VALUES (?, ?, ?, ?, ?)");
    db.prepare("INSERT INTO sessions (id, kind, agent_id, workspace_path) VALUES (?, ?, ?, ?)")
      .run("ses-main", "user", "default", "E:\\personal-project\\better-admin");
    db.prepare("INSERT INTO sessions (id, kind, agent_id, workspace_path) VALUES (?, ?, ?, ?)")
      .run("ses-sub", "user", "default", "E:\\personal-project\\better-admin");
    db.prepare("INSERT INTO sessions (id, kind, agent_id, workspace_path) VALUES (?, ?, ?, ?)")
      .run("ses-home", "user", "default", "C:\\Users\\x\\.bohrium\\desktop\\prod\\sessions\\f39170ce");

    // Disjoint counters: totalTokens = input + output + cacheRead (no split).
    insertEvent.run("ses-main", 14, null, "model/call-start", startEvent("ses-main", 14, "call-1"));
    insertEvent.run("ses-main", 15, null, "model/call-end", endEvent("ses-main", 15, "call-1", hour + 900, { inputTokens: 163, outputTokens: 86, totalTokens: 249 }));
    insertEvent.run("ses-main", 20, null, "model/call-start", startEvent("ses-main", 20, "call-2"));
    insertEvent.run("ses-main", 21, null, "model/call-end", endEvent("ses-main", 21, "call-2", hour + 1900, { inputTokens: 11617, outputTokens: 527, totalTokens: 16880, cacheReadTokens: 4736 }));
    // Subagent run: its own session id, same workspace, same hour bucket.
    insertEvent.run("ses-sub", 3, null, "model/call-start", startEvent("ses-sub", 3, "call-3"));
    insertEvent.run("ses-sub", 4, null, "model/call-end", endEvent("ses-sub", 4, "call-3", hour + 2500, { inputTokens: 100, outputTokens: 50, totalTokens: 150 }));
    // Desktop home conversation: synthetic workspace, next hour bucket.
    insertEvent.run("ses-home", 1, null, "model/call-start", startEvent("ses-home", 1, "call-4"));
    insertEvent.run("ses-home", 2, null, "model/call-end", endEvent("ses-home", 2, "call-4", hour + 3_600_000, { inputTokens: 2048, outputTokens: 32, totalTokens: 2080 }));
    // In-flight call-start (no call-end yet) and an all-zero call-end are not usage.
    insertEvent.run("ses-main", 30, null, "model/call-start", startEvent("ses-main", 30, "call-5"));
    insertEvent.run("ses-main", 31, null, "model/call-end", endEvent("ses-main", 31, "call-6", hour + 3000, { inputTokens: 0, outputTokens: 0, totalTokens: 0 }));
    db.close();

    const env = { TOKENUSAGE_SCIX_HOME: dataDir };
    assert.equal(resolveScixNativeDbPath({ home: dir, env }), dbPath);
    // Disjoint mapping: input stays input (the inverse of the Loomy split).
    assert.deepEqual(
      normalizeScixUsage({ input_tokens: 100, output_tokens: 5, cache_read_tokens: 90, cache_write_tokens: 5 }),
      { input: 100, output: 5, reasoning: 0, cache: { read: 90, write: 5 } },
    );
    assert.deepEqual(
      normalizeScixUsage({ input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, total_tokens: 321 }),
      { input: 321, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    );
    assert.equal(normalizeScixUsage({ input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 }), null);

    const dbMessages = readScixDbMessages(dbPath);
    assert.equal(dbMessages.length, 4);
    const [first, second, sub, home] = dbMessages;
    assert.equal(first.id, "call-1");
    assert.equal(first.sessionID, "ses-main");
    assert.deepEqual(first.data.tokens, { input: 163, output: 86, reasoning: 0, cache: { read: 0, write: 0 } });
    assert.equal(first.data.modelID, "dsflash-high");
    assert.equal(first.data.providerID, "scix");
    assert.equal(first.data.path.cwd, "E:\\personal-project\\better-admin");
    assert.deepEqual(second.data.tokens, { input: 11617, output: 527, reasoning: 0, cache: { read: 4736, write: 0 } });
    assert.equal(sub.sessionID, "ses-sub");
    assert.equal(sub.data.path.cwd, "E:\\personal-project\\better-admin");
    assert.equal(home.sessionID, "ses-home");
    assert.equal(home.data.path.cwd, "C:\\Users\\x\\.bohrium\\desktop\\prod\\sessions\\f39170ce");

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const firstPass = await parseScixDbIncremental({ dbMessages, dbPath, cursors, queuePath });
    const secondPass = await parseScixDbIncremental({ dbMessages, dbPath, cursors, queuePath });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(firstPass.eventsAggregated, 4);
    assert.equal(secondPass.eventsAggregated, 0);
    assert.ok(rows.length >= 2);
    const primary = rows.find((r) => r.total_tokens === 17279);
    assert.ok(primary, "first-hour bucket must aggregate calls 1-3");
    assert.equal(primary.source, "scix");
    assert.equal(primary.model, "dsflash-high");
    assert.equal(primary.input_tokens, 11880);
    assert.equal(primary.cached_input_tokens, 4736);
    assert.equal(primary.output_tokens, 663);
    const desktop = rows.find((r) => r.total_tokens === 2080);
    assert.ok(desktop, "second-hour desktop bucket must stand alone");
    assert.equal(desktop.source, "scix");
    assert.equal(desktop.input_tokens, 2048);
    assert.equal(desktop.output_tokens, 32);
  });
});

test("new source resolvers never treat a directory as the database file", async () => {
  await withTempDir(async (dir) => {
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    assert.equal(
      resolveQwenWorkNativeDbPath({ home: dir, env: { TOKENUSAGE_QWENWORK_HOME: dataDir } }),
      path.join(dataDir, "qwenwork.db"),
    );
    assert.equal(
      resolvePhanthyCodeNativeDbPath({ home: dir, env: { TOKENUSAGE_PHANTHY_CODE_HOME: dataDir } }),
      path.join(dataDir, "opencode.db"),
    );
    assert.equal(
      resolveFreecodeNativeDbPath({ home: dir, env: { TOKENUSAGE_FREECODE_HOME: dataDir } }),
      path.join(dataDir, "opencode.db"),
    );
    assert.equal(
      resolveLoomyNativeDbPath({ home: dir, env: { TOKENUSAGE_LOOMY_HOME: dataDir } }),
      path.join(dataDir, "loomy.sqlite"),
    );
    assert.equal(
      resolveScixNativeDbPath({ home: dir, env: { TOKENUSAGE_SCIX_HOME: dataDir } }),
      path.join(dataDir, "brain.db"),
    );
    // Default paths are DB file paths even when the app directory is missing.
    assert.equal(
      resolveScixNativeDbPath({ home: dir, env: {} }),
      path.join(dir, ".bohrium", "brain.db"),
    );
    // An override pointing directly at an existing DB file still wins.
    const direct = path.join(dir, "custom.sqlite");
    fs.writeFileSync(direct, "");
    assert.equal(
      resolveLoomyNativeDbPath({ home: dir, env: { TOKENUSAGE_LOOMY_HOME: direct } }),
      direct,
    );
  });
});

test("JoyCode reads Codex-compatible rollouts, splits cached input, and stays idempotent", async () => {
  await withTempDir(async (dir) => {
    const sessionsDir = path.join(dir, ".joycode", "sessions");
    const dayDir = path.join(sessionsDir, "2026", "12", "16");
    fs.mkdirSync(dayDir, { recursive: true });
    const filePath = path.join(
      dayDir,
      "rollout-2026-12-16T11-09-20-01a27cd3-6e40-7d73-b1d5-01ab21bf5ed4.jsonl",
    );
    const ts1 = "2026-12-16T03:09:24.674Z";
    const ts2 = "2026-12-16T03:10:24.674Z";
    const usage1 = {
      input_tokens: 1000,
      cached_input_tokens: 200,
      cache_write_input_tokens: 0,
      output_tokens: 50,
      reasoning_output_tokens: 20,
      total_tokens: 1050,
    };
    const usage2 = {
      input_tokens: 1500,
      cached_input_tokens: 1200,
      cache_write_input_tokens: 0,
      output_tokens: 80,
      reasoning_output_tokens: 30,
      total_tokens: 1580,
    };
    const total2 = {
      input_tokens: 2500,
      cached_input_tokens: 1400,
      cache_write_input_tokens: 0,
      output_tokens: 130,
      reasoning_output_tokens: 50,
      total_tokens: 2630,
    };
    const lines = [
      {
        timestamp: "2026-12-16T03:09:21.221Z",
        type: "session_meta",
        payload: {
          session_id: "01a27cd3-6e40-7d73-b1d5-01ab21bf5ed4",
          id: "01a27cd3-6e40-7d73-b1d5-01ab21bf5ed4",
          cwd: "E:\\personal-project\\token-usage",
          originator: "joycode-desktop",
          cli_version: "0.162.1",
          model_provider: "jdcloud",
        },
      },
      {
        timestamp: "2026-12-16T03:09:21.297Z",
        type: "turn_context",
        payload: {
          turn_id: "turn-1",
          cwd: "E:\\personal-project\\token-usage",
          model: "DeepSeek-V4.1-Flash-1017-agent",
        },
      },
      {
        timestamp: ts1,
        type: "token_usage_record",
        payload: { response_id: "resp-1", usage: usage1 },
      },
      {
        timestamp: "2026-12-16T03:09:25.302Z",
        type: "event_msg",
        payload: { type: "token_count", info: { total_token_usage: usage1, last_token_usage: usage1 } },
      },
      {
        timestamp: ts2,
        type: "token_usage_record",
        payload: { response_id: "resp-2", usage: usage2 },
      },
      {
        timestamp: "2026-12-16T03:10:25.302Z",
        type: "event_msg",
        payload: { type: "token_count", info: { total_token_usage: total2, last_token_usage: usage2 } },
      },
    ];
    fs.writeFileSync(filePath, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);

    const discovered = await listRolloutFiles(sessionsDir);
    assert.deepEqual(discovered, [filePath]);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const firstPass = await parseRolloutIncremental({
      rolloutFiles: [{ path: filePath, source: "joycode" }],
      cursors,
      queuePath,
      source: "joycode",
    });
    const secondPass = await parseRolloutIncremental({
      rolloutFiles: [{ path: filePath, source: "joycode" }],
      cursors,
      queuePath,
      source: "joycode",
    });
    const rows = readQueue(queuePath).filter((row) => row.total_tokens > 0);

    assert.equal(firstPass.eventsAggregated, 2);
    assert.equal(secondPass.eventsAggregated, 0);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row.source, "joycode");
    assert.equal(row.model, "DeepSeek-V4.1-Flash-1017-agent");
    assert.equal(row.hour_start, "2026-12-16T03:00:00.000Z");
    assert.equal(row.input_tokens, 1100);
    assert.equal(row.cached_input_tokens, 1400);
    assert.equal(row.output_tokens, 130);
    assert.equal(row.reasoning_output_tokens, 50);
    assert.equal(row.total_tokens, 2630);
    assert.equal(row.conversation_count, 2);
  });
});

test("Scix keeps totalTokens-only usage rows as input", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dbPath = path.join(dir, "brain.db");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE events (session_id TEXT, seq INTEGER, run_id TEXT, type TEXT, data TEXT);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, workspace_path TEXT);
    `);
    const ts = Date.UTC(2026, 11, 16, 2, 0, 0);
    db.prepare("INSERT INTO sessions (id, workspace_path) VALUES (?, ?)").run("ses-t", "E:\\proj");
    const insertEvent = db.prepare("INSERT INTO events (session_id, seq, run_id, type, data) VALUES (?, ?, ?, ?, ?)");
    insertEvent.run("ses-t", 1, null, "model/call-start", JSON.stringify({
      type: "model/call-start", seq: 1, time: ts,
      data: { callId: "call-total", provider: "scix", model: "dsflash-high", purpose: "agent" },
    }));
    insertEvent.run("ses-t", 2, null, "model/call-end", JSON.stringify({
      type: "model/call-end", seq: 2, time: ts + 100,
      data: { callId: "call-total", status: "completed", usage: { totalTokens: 321 } },
    }));
    db.close();

    const entries = readScixDbMessages(dbPath);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].id, "call-total");
    assert.deepEqual(entries[0].data.tokens, { input: 321, output: 0, reasoning: 0, cache: { read: 0, write: 0 } });
  });
});

test("Free Pi reads its independent Pi-format sessions once and stays idempotent", async () => {
  await withTempDir(async (dir) => {
    const freePiHome = path.join(dir, ".free-pi");
    const sessionsDir = path.join(freePiHome, "agent", "sessions", "--proj--");
    fs.mkdirSync(sessionsDir, { recursive: true });
    const ts = "2026-12-08T07:55:26.484Z";
    const filePath = path.join(sessionsDir, "session-1.jsonl");
    const lines = [
      { type: "session", version: 3, id: "sess-1", timestamp: ts, cwd: path.join(dir, "proj") },
      {
        type: "message",
        id: "msg-1",
        timestamp: ts,
        message: {
          role: "assistant",
          provider: "free-pi",
          model: "deepseek-v4.1-flash",
          timestamp: Date.parse(ts),
          usage: {
            input: 1000,
            output: 100,
            cacheRead: 50,
            cacheWrite: 0,
            reasoning: 20,
            totalTokens: 1150,
            cost: { total: 0 },
          },
        },
      },
    ];
    fs.writeFileSync(filePath, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);

    const env = { TOKENUSAGE_FREE_PI_HOME: freePiHome };
    assert.deepEqual(resolveFreePiSessionFiles(env), [filePath]);
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseFreePiIncremental({ sessionFiles: [filePath], cursors, queuePath, env });
    const second = await parseFreePiIncremental({ sessionFiles: [filePath], cursors, queuePath, env });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].source, "free-pi");
    assert.equal(rows[0].model, "deepseek-v4.1-flash");
    assert.equal(rows[0].input_tokens, 1000);
    assert.equal(rows[0].cached_input_tokens, 50);
    assert.equal(rows[0].output_tokens, 100);
    assert.equal(rows[0].total_tokens, 1150);
    assert.equal(rows[0].reasoning_output_tokens, 0);
  });
});

test("SClaw scans both global and project sessions and stays idempotent", async () => {
  await withTempDir(async (dir) => {
    const sclawHome = path.join(dir, ".sclaw");
    const globalDir = path.join(sclawHome, "agent", "sessions");
    const projectDir = path.join(sclawHome, "agent", "projects", "p1", "sessions");
    fs.mkdirSync(globalDir, { recursive: true });
    fs.mkdirSync(projectDir, { recursive: true });
    const ts = "2026-12-08T02:41:45.664Z";
    const makeFile = (filePath, id, model, input, output) => {
      const lines = [
        { type: "session", version: 3, id, timestamp: ts, cwd: path.join(dir, "proj") },
        {
          type: "message",
          id: `${id}-msg`,
          timestamp: ts,
          message: {
            role: "assistant",
            provider: "scnet",
            model,
            timestamp: Date.parse(ts),
            usage: { input, output, cacheRead: 0, cacheWrite: 0, reasoning: 5, totalTokens: input + output },
          },
        },
      ];
      fs.writeFileSync(filePath, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
      return filePath;
    };
    const globalFile = makeFile(path.join(globalDir, "global.jsonl"), "ses-global", "SCNet-Max", 2658, 70);
    const projectFile = makeFile(path.join(projectDir, "project.jsonl"), "ses-project", "GLM-5.3-Flash", 15060, 32);

    const env = { TOKENUSAGE_SCLAW_HOME: sclawHome };
    assert.deepEqual(resolveSclawSessionFiles(env).sort(), [globalFile, projectFile].sort());
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseSclawIncremental({ sessionFiles: resolveSclawSessionFiles(env), cursors, queuePath, env });
    const second = await parseSclawIncremental({ sessionFiles: resolveSclawSessionFiles(env), cursors, queuePath, env });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 2);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(rows.reduce((sum, r) => sum + r.total_tokens, 0), 2658 + 70 + 15060 + 32);
    assert.ok(rows.every((r) => r.source === "sclaw"));
    assert.deepEqual(rows.map((r) => r.model).sort(), ["GLM-5.3-Flash", "SCNet-Max"]);
  });
});

test("Office Raccoon reads event-stream usage once and stays idempotent", async () => {
  await withTempDir(async (dir) => {
    const officeHome = path.join(dir, ".office-raccoon");
    const sessionDir = path.join(officeHome, "agent", "sessions", "abc");
    fs.mkdirSync(sessionDir, { recursive: true });
    const sessionFile = path.join(sessionDir, "session.jsonl");
    const ts = 1797486284087;
    const lines = [
      { type: "session", version: 1, id: "or-session-1", createdAt: ts, cwd: "E:\\company-project\\demo" },
      { type: "request/context", seq: 1, time: ts + 100, data: { provider: "openai", model: "sn-deepseek-v4-1-flash-1017" } },
      {
        type: "assistant/message",
        seq: 2,
        time: ts + 1000,
        data: { turn: 1, step: 1, message: { role: "assistant", usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } } },
      },
      // Same-conversation log copy must not be scanned as a second source.
    ];
    fs.writeFileSync(sessionFile, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    const logCopyDir = path.join(officeHome, "agent", "log", "sessions");
    fs.mkdirSync(logCopyDir, { recursive: true });
    fs.writeFileSync(path.join(logCopyDir, "or-session-1.jsonl"), `${JSON.stringify(lines[2])}\n`);

    const env = { TOKENUSAGE_OFFICE_RACCOON_HOME: officeHome };
    assert.deepEqual(resolveOfficeRaccoonSessionFiles({ env }), [sessionFile]);
    const entries = readOfficeRaccoonSessionMessages(sessionFile);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].data.modelID, "sn-deepseek-v4-1-flash-1017");
    assert.equal(entries[0].data.path.cwd, "E:\\company-project\\demo");

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseOfficeRaccoonIncremental({ sessionFiles: [sessionFile], cursors, queuePath, env });
    const second = await parseOfficeRaccoonIncremental({ sessionFiles: [sessionFile], cursors, queuePath, env });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].source, "office-raccoon");
    assert.equal(rows[0].model, "sn-deepseek-v4-1-flash-1017");
    assert.equal(rows[0].input_tokens, 100);
    assert.equal(rows[0].output_tokens, 20);
    assert.equal(rows[0].total_tokens, 120);
  });
});

test("CatPaw reads memory DBs, resolves new model labels, ignores credits, and stays idempotent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const dataDir = path.join(dir, "catpaw-moon");
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "catpaw-memory-20803722.db");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE ui_sdk_messages (
        conversation_id TEXT, seq INTEGER, message_id TEXT, role TEXT,
        payload TEXT, created_at_ms INTEGER, updated_at_ms INTEGER, schema_version INTEGER
      );
    `);
    const insert = db.prepare("INSERT INTO ui_sdk_messages (conversation_id, seq, message_id, role, payload, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const oldPayload = {
      id: "old-1",
      role: "assistant",
      meta: { createdAt: "2026-11-06T08:20:35.772Z" },
      extra: { contextInfo: { usage: { promptTokens: 100, completionTokens: 10, totalTokens: 160, cacheReadTokens: 50, cacheWriteTokens: 0 } } },
    };
    insert.run("conv-old", 2, "assistant:old-1", "assistant", JSON.stringify(oldPayload), Date.UTC(2026, 10, 6, 8, 20), Date.UTC(2026, 10, 6, 8, 20));
    const userPayload = { id: "u-1", role: "user", meta: { createdAt: "2026-12-17T06:16:43.210Z", modelLabel: "DeepSeek-V4.1-Flash" } };
    insert.run("conv-new", 1, "user:u-1", "user", JSON.stringify(userPayload), Date.UTC(2026, 11, 17, 6, 16, 43), null);
    const newPayload = {
      id: "new-1",
      role: "assistant",
      modelDisplayName: "DeepSeek-V4.1-Flash",
      meta: { createdAt: "2026-12-17T06:16:47.767Z", creditCost: "1.63" },
      extra: { contextInfo: { usage: { promptTokens: 19240, completionTokens: 239, totalTokens: 23191, cacheReadTokens: 3712, cacheWriteTokens: 0, creditCost: "1.63" } } },
    };
    insert.run("conv-new", 2, "assistant:new-1", "assistant", JSON.stringify(newPayload), Date.UTC(2026, 11, 17, 6, 16, 47), null);
    db.close();

    const env = { TOKENUSAGE_CATPAW_HOME: dataDir };
    assert.deepEqual(resolveCatPawNativeDbPaths({ env }), [dbPath]);
    const entries = readCatPawDbMessages(dbPath);
    assert.equal(entries.length, 2);
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseCatPawIncremental({ dbPaths: [dbPath], cursors, queuePath });
    const second = await parseCatPawIncremental({ dbPaths: [dbPath], cursors, queuePath });
    const rows = readQueue(queuePath).filter((r) => r.total_tokens > 0);

    assert.equal(first.eventsAggregated, 2);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => r.source === "catpaw"));
    assert.ok(rows.every((r) => !r.credits));
    assert.ok(rows.every((r) => !r.project_key));
    const oldRow = rows.find((r) => r.total_tokens === 160);
    const newRow = rows.find((r) => r.total_tokens === 23191);
    assert.ok(oldRow && newRow);
    assert.equal(oldRow.model, "unknown");
    assert.equal(oldRow.input_tokens, 100);
    assert.equal(oldRow.cached_input_tokens, 50);
    assert.equal(oldRow.output_tokens, 10);
    assert.equal(newRow.model, "DeepSeek-V4.1-Flash");
    assert.equal(newRow.input_tokens, 19240);
    assert.equal(newRow.cached_input_tokens, 3712);
    assert.equal(newRow.output_tokens, 239);
  });
});
