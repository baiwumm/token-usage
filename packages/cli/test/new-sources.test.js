"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { resolveQwenWorkNativeDbPath, resolvePhanthyCodeNativeDbPath } = require("../src/lib/install-resolver");
const { resolveLoomyNativeDbPath, readLoomyDbMessages, normalizeLoomyUsage, parseLoomyDbIncremental } = require("../src/lib/loomy-db");
const {
  readOpencodeDbMessages,
  parseOpencodeDbIncremental,
  extractQwenRecord,
  qwenUsageToTotals,
  parseQwenIncremental,
  extractAmpThread,
  ampUsageToTotals,
  parseAmpIncremental,
  normalizeWarpRow,
  warpUsageToTotals,
  resolveStepCodeSessionFiles,
  parseStepCodeIncremental,
} = require("../src/lib/rollout");
const {
  discoverSessionFiles,
  scanStepCodeSession,
} = require("../src/lib/session-analytics");
const { mapSessionRow } = require("../src/lib/session-upload");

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
    assert.equal(rows.length, 1);
    assert.equal(rows[0].source, "qwen");
    assert.equal(rows[0].total_tokens, 135);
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
    assert.equal(readQueue(queuePath)[0].source, "amp");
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
