"use strict";

// Fixtures for the long-tail passive sources that had no parser test before
// 2026-12-19 (docs/archive/plan-2026-12-19-source-parity.md §4):
// MiniMax Code, Muse Code, Reasonix and Unsloth Studio.
//
// Each setup() writes the smallest on-disk sample the production resolver
// discovers in a real install; run() resolves files exactly like sync.js does
// and calls the production parser. Unsloth is the odd one out: its usage lives
// in `studio.db` (SQLite, JSON columns), not in JSONL logs.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const {
  resolveMinimaxCodeSessionsDir,
  resolveMinimaxCodeSessionFiles,
  parseMinimaxCodeIncremental,
  resolveMuseHome,
  resolveMuseSessionFiles,
  parseMuseIncremental,
  resolveReasonixHome,
  resolveReasonixTelemetryFiles,
  parseReasonixIncremental,
  resolveUnslothDbPath,
  parseUnslothIncremental,
} = require("../../src/lib/rollout");

const TUPLE_FIELDS = [
  "input_tokens",
  "cached_input_tokens",
  "cache_creation_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
];

// A leaked provider override in the ambient environment would move the sample
// outside the isolated HOME; fail loudly instead of quietly testing something
// else (and writing into the real user profile).
function assertInside(ctx, target) {
  assert.ok(
    target && target.startsWith(ctx.dir),
    `fixture path is outside the temp home: ${target}`,
  );
}

function assertQueuedRows(rows, source) {
  assert.ok(rows.length > 0, `${source}: parser queued no rows`);
  for (const row of rows) {
    assert.equal(row.source, source, `${source}: unexpected row source`);
    assert.ok(row.model && row.model !== "unknown", `${source}: row has no model`);
    assert.ok(
      typeof row.hour_start === "string" && row.hour_start.endsWith("Z"),
      `${source}: row has no UTC hour_start`,
    );
  }
}

function rowFor(rows, model) {
  const row = rows.find((candidate) => candidate.model === model);
  assert.ok(row, `missing queue row for model ${model}`);
  return row;
}

function rowAt(rows, model, hourStart) {
  const row = rows.find(
    (candidate) => candidate.model === model && candidate.hour_start === hourStart,
  );
  assert.ok(row, `missing queue row for ${model} at ${hourStart}`);
  return row;
}

function assertTuple(row, expected) {
  for (const field of TUPLE_FIELDS) {
    assert.equal(row[field], expected[field], `${row.model}: ${field}`);
  }
}

function writeJsonl(filePath, records) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(
    filePath,
    records.map((record) => JSON.stringify(record)).join("\n") + "\n",
  );
}

// ── MiniMax Code ────────────────────────────────────────────────────────────
// ~/.minimax/v2/sessions/YYYY/MM/DD/<session>/messages.jsonl
// pi-shaped records (`message.usage`), deduped by the top-level `message_id`,
// timestamped by the ms-epoch `message.timestamp`.

const MINIMAX_EARLY_AT = "2026-12-18T10:07:00.000Z";
const MINIMAX_LATE_AT = "2026-12-18T10:37:00.000Z";

const minimax = {
  id: "minimax-code",
  setup(ctx) {
    // The documented layout, not the resolver: on win32 the resolver only
    // qualifies an install whose directory already exists, so the sample has to
    // be written first and discovery is asserted afterwards.
    const sessionsDir = path.join(ctx.home, ".minimax", "v2", "sessions");
    assertInside(ctx, sessionsDir);
    const sessionDir = path.join(sessionsDir, "2026", "12", "18", "10-07-00-000-session_a1");
    writeJsonl(path.join(sessionDir, "messages.jsonl"), [
      // Non-assistant turns carry no usage and must not reach the queue.
      {
        message_id: "minimax-user-1",
        message: { role: "user", timestamp: Date.parse("2026-12-18T10:06:00.000Z") },
      },
      {
        message_id: "minimax-msg-1",
        message: {
          role: "assistant",
          model: "MiniMax-M2",
          timestamp: Date.parse(MINIMAX_EARLY_AT),
          // pi semantics: `input` excludes cacheRead; totalTokens absent, so the
          // parser sums the components itself (800+300+40+200+20).
          usage: { input: 800, output: 200, cacheRead: 300, cacheWrite: 40, reasoningTokens: 20 },
        },
      },
      {
        message_id: "minimax-msg-2",
        message: {
          role: "assistant",
          model: "MiniMax-M1",
          timestamp: Date.parse(MINIMAX_LATE_AT),
          usage: {
            input: 500,
            output: 100,
            cacheRead: 0,
            cacheWrite: 0,
            reasoningTokens: 0,
            totalTokens: 600,
          },
        },
      },
    ]);
    assert.equal(
      resolveMinimaxCodeSessionsDir(ctx.env),
      sessionsDir,
      "minimax resolver did not discover the sample tree",
    );
    assert.equal(
      resolveMinimaxCodeSessionFiles(ctx.env).length,
      1,
      "minimax scan missed messages.jsonl",
    );
  },
  async run(ctx) {
    return parseMinimaxCodeIncremental({
      sessionFiles: resolveMinimaxCodeSessionFiles(ctx.env),
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
      env: ctx.env,
    });
  },
  assert(rows, _ctx, result) {
    assertQueuedRows(rows, "minimax-code");
    assert.equal(rows.length, 2, "one row per (model, half hour)");
    assert.ok(result.eventsAggregated > 0, "parser aggregated no events");

    const early = rowFor(rows, "MiniMax-M2");
    assert.equal(early.hour_start, "2026-12-18T10:00:00.000Z");
    assertTuple(early, {
      input_tokens: 800,
      cached_input_tokens: 300,
      cache_creation_input_tokens: 40,
      output_tokens: 200,
      reasoning_output_tokens: 20,
      total_tokens: 1360,
    });
    assert.equal(early.conversation_count, 1);

    const late = rowFor(rows, "MiniMax-M1");
    assert.equal(late.hour_start, "2026-12-18T10:30:00.000Z");
    assertTuple(late, {
      input_tokens: 500,
      cached_input_tokens: 0,
      cache_creation_input_tokens: 0,
      output_tokens: 100,
      reasoning_output_tokens: 0,
      total_tokens: 600,
    });
  },
};

// ── Muse Code (Meta) ────────────────────────────────────────────────────────
// ~/.local/share/muse/sessions/YYYY/MM/DD/<session>/session.jsonl
// `run.model.configured` names the model per run; `runtime.session` rows with
// `goal_usage_attribution` carry usage (input INCLUDES cache, reasoning is a
// subset of output). Only one conversation is charged per session file.

const MUSE_EARLY_AT = "2026-12-18T10:07:00.000Z";
const MUSE_LATE_AT = "2026-12-18T10:37:00.000Z";

function museUsageRecord(id, atIso, usageId, quantity) {
  return {
    id,
    stream: "sess-muse-1",
    sequence: 1,
    // recorded_at is epoch microseconds.
    recorded_at: Date.parse(atIso) * 1000,
    payload_type: "runtime.session",
    payload: {
      run_id: "run-1",
      event: {
        kind: "goal_usage_attribution",
        record: {
          usage_id: usageId,
          usage_family: "provider",
          quantity: { unit: "tokens", reported: true, main_llm_steps: 1, ...quantity },
        },
      },
    },
  };
}

const muse = {
  id: "muse",
  setup(ctx) {
    const sessionsDir = path.join(resolveMuseHome(ctx.env), "sessions");
    assertInside(ctx, sessionsDir);
    const filePath = path.join(sessionsDir, "2026", "12", "18", "sess-muse-1", "session.jsonl");
    writeJsonl(filePath, [
      {
        id: "rec-model-1",
        stream: "sess-muse-1",
        sequence: 0,
        recorded_at: Date.parse("2026-12-18T10:06:00.000Z") * 1000,
        payload_type: "run.model.configured",
        payload: {
          record: { model_id: "muse-spark-1", run_stream: { id: "run-1" } },
        },
      },
      museUsageRecord("rec-usage-1", MUSE_EARLY_AT, "usage-1", {
        input_tokens: 1000,
        output_tokens: 300,
        cached_tokens: 400,
        reasoning_tokens: 50,
      }),
      museUsageRecord("rec-usage-2", MUSE_LATE_AT, "usage-2", {
        input_tokens: 500,
        output_tokens: 100,
        cached_tokens: 0,
        reasoning_tokens: 0,
      }),
    ]);
    // The files are discovered by scanning, so assert the scan agrees.
    assert.equal(resolveMuseSessionFiles(ctx.env).length, 1, "muse scan missed the session log");
  },
  async run(ctx) {
    return parseMuseIncremental({
      sessionFiles: resolveMuseSessionFiles(ctx.env),
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
      env: ctx.env,
    });
  },
  assert(rows, _ctx, result) {
    assertQueuedRows(rows, "muse");
    assert.equal(rows.length, 2, "one row per half hour");
    assert.ok(result.eventsAggregated > 0, "parser aggregated no events");

    const early = rowAt(rows, "muse-spark-1", "2026-12-18T10:00:00.000Z");
    assertTuple(early, {
      // input_tokens is the provider's total prompt; cache is split out of it.
      input_tokens: 600,
      cached_input_tokens: 400,
      cache_creation_input_tokens: 0,
      output_tokens: 300,
      reasoning_output_tokens: 50,
      total_tokens: 1300,
    });
    assert.equal(early.conversation_count, 1, "one conversation per root session");

    const late = rowAt(rows, "muse-spark-1", "2026-12-18T10:30:00.000Z");
    assertTuple(late, {
      input_tokens: 500,
      cached_input_tokens: 0,
      cache_creation_input_tokens: 0,
      output_tokens: 100,
      reasoning_output_tokens: 0,
      total_tokens: 600,
    });
    assert.equal(late.conversation_count, 0, "later rows reuse the session's conversation");
  },
};

// ── Reasonix ────────────────────────────────────────────────────────────────
// ~/.reasonix/projects/<p>/sessions/<sid>.jsonl.telemetry.json (+ .meta)
// Content-free CUMULATIVE totals; only the delta between syncs is queued.
// promptTokens includes cache, cacheMissTokens splits it, completionTokens
// includes reasoning, and `requestCount` is the conversation count.

const REASONIX_AT = "2026-12-18T10:07:00.000Z";

const reasonix = {
  id: "reasonix",
  setup(ctx) {
    const home = resolveReasonixHome(ctx.env);
    assertInside(ctx, home);
    const sessionDir = path.join(home, "projects", "demo", "sessions");
    fs.mkdirSync(sessionDir, { recursive: true });
    const stem = path.join(sessionDir, "20261218-demo.jsonl");
    fs.writeFileSync(
      `${stem}.telemetry.json`,
      JSON.stringify({
        usage: {
          promptTokens: 1200,
          cacheMissTokens: 1000,
          cacheHitTokens: 200,
          cacheWriteTokens: 400,
          completionTokens: 300,
          reasoningTokens: 100,
          requestCount: 2,
        },
      }),
    );
    fs.writeFileSync(
      `${stem}.meta`,
      JSON.stringify({
        model: "deepseek/deepseek-chat",
        created_at: "2026-12-18T10:00:00.000Z",
        updated_at: REASONIX_AT,
      }),
    );
    assert.equal(resolveReasonixTelemetryFiles(ctx.env).length, 1, "reasonix scan missed the sidecar");
  },
  async run(ctx) {
    return parseReasonixIncremental({
      telemetryFiles: resolveReasonixTelemetryFiles(ctx.env),
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
      env: ctx.env,
    });
  },
  assert(rows, _ctx, result) {
    assertQueuedRows(rows, "reasonix");
    assert.equal(rows.length, 1, "one cumulative snapshot, one bucket");
    assert.ok(result.eventsAggregated > 0, "parser aggregated no events");

    const row = rowFor(rows, "deepseek-chat");
    assert.equal(row.hour_start, "2026-12-18T10:00:00.000Z");
    assertTuple(row, {
      // uncachedPrompt = cacheMiss, minus cacheWrite for the non-cached input.
      input_tokens: 600,
      cached_input_tokens: 200,
      cache_creation_input_tokens: 400,
      output_tokens: 200,
      reasoning_output_tokens: 100,
      total_tokens: 1500,
    });
    assert.equal(row.conversation_count, 2, "requestCount is the conversation count");
  },
};

// ── Unsloth Studio ──────────────────────────────────────────────────────────
// ~/.unsloth/studio/studio.db — assistant chat messages (usage parked in
// metadata_json.contextUsage) plus api_usage_events for OpenAI-compatible calls.
// Model ids are qualified with the provider type so pricing can find them.

const UNSLOTH_EARLY_AT = "2026-12-18T10:07:00.000Z";
const UNSLOTH_LATE_AT = "2026-12-18T10:37:00.000Z";

function writeUnslothDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE chat_threads (id TEXT PRIMARY KEY, model_id TEXT);
      CREATE TABLE chat_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT,
        role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        metadata_json TEXT
      );
      CREATE TABLE api_usage_events (
        id TEXT PRIMARY KEY,
        model TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL,
        completion_tokens INTEGER NOT NULL,
        total_tokens INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    db.prepare("INSERT INTO chat_threads (id, model_id) VALUES (?, ?)")
      .run("thread-1", "claude-sonnet-4-5-20250929");
    db.prepare(
      "INSERT INTO chat_messages (id, thread_id, role, created_at, metadata_json) VALUES (?, ?, ?, ?, ?)",
    ).run(
      "chat-msg-1",
      "thread-1",
      "assistant",
      UNSLOTH_EARLY_AT,
      JSON.stringify({
        responseDetails: {
          responseModelId: "claude-sonnet-4-5-20250929",
          providerType: "anthropic",
        },
        contextUsage: {
          modelId: "claude-sonnet-4-5-20250929",
          promptTokens: 1200,
          completionTokens: 300,
          totalTokens: 1800,
          cachedTokens: 200,
          cacheWriteTokens: 100,
          reasoningTokens: 40,
        },
      }),
    );
    // A user turn and an assistant turn whose metadata carries no usage are
    // projected by SQL but must not queue rows.
    db.prepare(
      "INSERT INTO chat_messages (id, thread_id, role, created_at, metadata_json) VALUES (?, ?, ?, ?, ?)",
    ).run("chat-msg-0", "thread-1", "user", UNSLOTH_EARLY_AT, null);
    db.prepare(
      "INSERT INTO chat_messages (id, thread_id, role, created_at, metadata_json) VALUES (?, ?, ?, ?, ?)",
    ).run(
      "chat-msg-2",
      "thread-1",
      "assistant",
      "2026-12-18T10:20:00.000Z",
      JSON.stringify({ responseDetails: { responseModelId: "claude-sonnet-4-5-20250929" } }),
    );
    db.prepare(
      "INSERT INTO api_usage_events (id, model, prompt_tokens, completion_tokens, total_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("api-1", "qwen3-coder", 500, 100, 600, UNSLOTH_LATE_AT);
  } finally {
    db.close();
  }
}

const unsloth = {
  id: "unsloth",
  setup(ctx) {
    const dbPath = resolveUnslothDbPath(ctx.env);
    assertInside(ctx, dbPath);
    writeUnslothDb(dbPath);
  },
  async run(ctx) {
    return parseUnslothIncremental({
      dbPath: resolveUnslothDbPath(ctx.env),
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
    });
  },
  assert(rows, _ctx, result) {
    assertQueuedRows(rows, "unsloth");
    assert.equal(rows.length, 2, "one chat row and one api row");
    assert.ok(result.eventsAggregated > 0, "parser aggregated no events");

    const chat = rowFor(rows, "anthropic/claude-sonnet-4-5-20250929");
    assert.equal(chat.hour_start, "2026-12-18T10:00:00.000Z");
    assertTuple(chat, {
      // normalizeLocalStudioTokens rebuilds input from total - completion - cache.
      input_tokens: 1200,
      cached_input_tokens: 200,
      cache_creation_input_tokens: 100,
      output_tokens: 260,
      reasoning_output_tokens: 40,
      total_tokens: 1800,
    });
    assert.equal(chat.conversation_count, 1);

    const api = rowFor(rows, "local/qwen3-coder");
    assert.equal(api.hour_start, "2026-12-18T10:30:00.000Z");
    assertTuple(api, {
      input_tokens: 500,
      cached_input_tokens: 0,
      cache_creation_input_tokens: 0,
      output_tokens: 100,
      reasoning_output_tokens: 0,
      total_tokens: 600,
    });
  },
};

module.exports = [minimax, muse, reasonix, unsloth];
