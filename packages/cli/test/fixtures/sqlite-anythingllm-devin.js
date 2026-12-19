"use strict";

// Fixtures for SQLite-backed long-tail sources. Filled by the backfill batch
// (docs/archive/plan-2026-12-19-source-parity.md §4 C1).
//
// anythingllm: Prisma `workspace_chats`; usage lives in the `response` JSON
//   (`$.metrics.prompt_tokens|completion_tokens|total_tokens|model`), timestamps
//   are epoch milliseconds. Incremental cursor is a chat-id high-water mark.
// devin: `message_nodes` (`chat_message` JSON: role/metadata.request_id/
//   generation_model/started_generation_at/metadata.metrics) joined to
//   `sessions` for working_directory + created_at. Request-level ledger keyed by
//   request_id, so a replay copy of a node must not add usage.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const {
  resolveAnythingllmDbPath,
  parseAnythingllmIncremental,
  resolveDevinDbPath,
  parseDevinIncremental,
} = require("../../src/lib/rollout");

function openDb(dbPath, statements, inserts) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    for (const statement of statements) db.exec(statement);
    for (const { sql, rows } of inserts) {
      const stmt = db.prepare(sql);
      for (const params of rows) stmt.run(...params);
    }
  } finally {
    db.close();
  }
}

function anythingllmEntry() {
  // Prisma writes SQLite DateTime columns as epoch milliseconds.
  const firstAt = Date.UTC(2026, 11, 19, 10, 5, 0);
  const secondAt = Date.UTC(2026, 11, 19, 10, 35, 0);

  return {
    id: "anythingllm",
    setup(ctx) {
      // No TOKENUSAGE_* override: the harness already redirected
      // HOME/APPDATA/XDG_CONFIG_HOME, so the resolver's default path lands
      // inside the throwaway tree on every platform.
      const dbPath = resolveAnythingllmDbPath(ctx.env);
      assert.ok(
        dbPath.startsWith(ctx.dir),
        `anythingllm default DB path escaped the fixture home: ${dbPath}`,
      );
      ctx.anythingllmDbPath = dbPath;

      const response = (metrics) =>
        JSON.stringify({ type: "textResponse", metrics });
      openDb(
        dbPath,
        [
          `CREATE TABLE workspace_chats (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             include INTEGER NOT NULL DEFAULT 1,
             createdAt INTEGER NOT NULL,
             lastUpdatedAt INTEGER NOT NULL,
             response TEXT NOT NULL
           )`,
        ],
        [
          {
            sql: `INSERT INTO workspace_chats
                    (id, include, createdAt, lastUpdatedAt, response)
                  VALUES (?, ?, ?, ?, ?)`,
            rows: [
              [
                1,
                1,
                firstAt,
                firstAt,
                response({
                  prompt_tokens: 1200,
                  completion_tokens: 300,
                  total_tokens: 1500,
                  model: "gpt-4o-mini",
                }),
              ],
              [
                2,
                1,
                secondAt,
                secondAt,
                response({
                  prompt_tokens: 800,
                  completion_tokens: 200,
                  total_tokens: 1050,
                  model: "claude-3-5-sonnet",
                }),
              ],
            ],
          },
        ],
      );
    },
    async run(ctx) {
      const dbPath = resolveAnythingllmDbPath(ctx.env);
      assert.equal(dbPath, ctx.anythingllmDbPath, "anythingllm DB path drifted");
      return await parseAnythingllmIncremental({
        dbPath,
        cursors: ctx.cursors,
        queuePath: ctx.queuePath,
      });
    },
    assert(rows, ctx, result) {
      assert.equal(rows.length, 2, "expected one row per half-hour bucket");
      assert.equal(result.eventsAggregated, 2);
      assert.equal(result.bucketsQueued, 2);

      const first = rows[0];
      assert.equal(first.source, "anythingllm");
      assert.equal(first.model, "gpt-4o-mini");
      assert.equal(first.hour_start, "2026-12-19T10:00:00.000Z");
      assert.equal(first.input_tokens, 1200);
      assert.equal(first.cached_input_tokens, 0);
      assert.equal(first.cache_creation_input_tokens, 0);
      assert.equal(first.output_tokens, 300);
      assert.equal(first.reasoning_output_tokens, 0);
      assert.equal(first.total_tokens, 1500);
      assert.equal(first.conversation_count, 1);

      const second = rows[1];
      assert.equal(second.source, "anythingllm");
      assert.equal(second.model, "claude-3-5-sonnet");
      assert.equal(second.hour_start, "2026-12-19T10:30:00.000Z");
      assert.equal(second.input_tokens, 800);
      assert.equal(second.cached_input_tokens, 0);
      assert.equal(second.cache_creation_input_tokens, 0);
      assert.equal(second.output_tokens, 200);
      // total_tokens (1050) exceeds prompt+completion (1000) by 50: the
      // parser books the difference as reasoning output.
      assert.equal(second.reasoning_output_tokens, 50);
      assert.equal(second.total_tokens, 1050);
      assert.equal(second.conversation_count, 1);
    },
  };
}

function devinEntry() {
  const sessionOneCreatedAt = Math.floor(Date.UTC(2026, 11, 19, 9, 0, 0) / 1000);
  const sessionTwoCreatedAt = sessionOneCreatedAt + 3600;

  const assistantMessage = ({
    requestId,
    model,
    startedAt,
    createdAt,
    input,
    output,
    cacheRead,
    cacheCreation,
  }) =>
    JSON.stringify({
      role: "assistant",
      content: "ok",
      metadata: {
        request_id: requestId,
        generation_model: model,
        started_generation_at: startedAt,
        created_at: createdAt,
        metrics: {
          input_tokens: input,
          output_tokens: output,
          cache_read_tokens: cacheRead,
          cache_creation_tokens: cacheCreation,
        },
      },
    });

  return {
    id: "devin",
    setup(ctx) {
      const dbPath = path.join(ctx.dir, "devin", "cli", "sessions.db");
      // Native Windows has no evidenced Devin data dir (the resolver probes
      // \\wsl$ instead), so both the DB location and the parser are driven
      // through the documented override. Kept on a private env copy so the
      // process-wide environment is not mutated for the other fixtures.
      ctx.devinDbPath = dbPath;
      ctx.devinEnv = { ...ctx.env, TOKENUSAGE_DEVIN_DB: dbPath };

      openDb(
        dbPath,
        [
          `CREATE TABLE sessions (
             id TEXT PRIMARY KEY,
             working_directory TEXT,
             created_at INTEGER NOT NULL
           )`,
          `CREATE TABLE message_nodes (
             row_id INTEGER PRIMARY KEY AUTOINCREMENT,
             session_id TEXT NOT NULL,
             chat_message TEXT NOT NULL
           )`,
        ],
        [
          {
            sql: `INSERT INTO sessions (id, working_directory, created_at)
                  VALUES (?, ?, ?)`,
            rows: [
              ["sess-alpha", "/home/dev/alpha", sessionOneCreatedAt],
              ["sess-beta", "/home/dev/beta", sessionTwoCreatedAt],
            ],
          },
          {
            sql: `INSERT INTO message_nodes (row_id, session_id, chat_message)
                  VALUES (?, ?, ?)`,
            rows: [
              [
                1,
                "sess-alpha",
                assistantMessage({
                  requestId: "req-alpha-1",
                  model: "claude-4-5-sonnet",
                  startedAt: "2026-12-19T10:10:00.000Z",
                  createdAt: "2026-12-19T10:10:04.000Z",
                  input: 1000,
                  output: 250,
                  cacheRead: 120,
                  cacheCreation: 30,
                }),
              ],
              // Replay/fork copy: same request_id and same original generation
              // instant (RFC3339 `+00:00` spelling), different node + session.
              // It must not add usage a second time.
              [
                2,
                "sess-beta",
                assistantMessage({
                  requestId: "req-alpha-1",
                  model: "claude-4-5-sonnet",
                  startedAt: "2026-12-19T10:10:00+00:00",
                  createdAt: "2026-12-19T11:20:00.000Z",
                  input: 1000,
                  output: 250,
                  cacheRead: 120,
                  cacheCreation: 30,
                }),
              ],
              [
                3,
                "sess-beta",
                assistantMessage({
                  requestId: "req-beta-1",
                  model: "gpt-5",
                  startedAt: "2026-12-19T10:42:00.000Z",
                  createdAt: "2026-12-19T10:42:03.000Z",
                  input: 500,
                  output: 100,
                  cacheRead: 0,
                  cacheCreation: 0,
                }),
              ],
            ],
          },
        ],
      );
    },
    async run(ctx) {
      const dbPath = resolveDevinDbPath(ctx.devinEnv);
      assert.equal(dbPath, ctx.devinDbPath, "devin override DB path drifted");
      return await parseDevinIncremental({
        dbPath,
        cursors: ctx.cursors,
        queuePath: ctx.queuePath,
      });
    },
    assert(rows, ctx, result) {
      assert.equal(rows.length, 2, "expected one row per request half-hour bucket");
      assert.equal(result.recordsProcessed, 3, "all three nodes must be read");
      // Two distinct request_ids: the replay copy is reconciled away, not queued.
      assert.equal(result.eventsAggregated, 2);
      assert.equal(result.bucketsQueued, 2);

      const first = rows[0];
      assert.equal(first.source, "devin");
      assert.equal(first.model, "claude-4-5-sonnet");
      assert.equal(first.hour_start, "2026-12-19T10:00:00.000Z");
      assert.equal(first.input_tokens, 1000);
      assert.equal(first.cached_input_tokens, 120);
      assert.equal(first.cache_creation_input_tokens, 30);
      assert.equal(first.output_tokens, 250);
      assert.equal(first.reasoning_output_tokens, 0);
      assert.equal(first.total_tokens, 1400);
      assert.equal(first.conversation_count, 1);

      const second = rows[1];
      assert.equal(second.source, "devin");
      assert.equal(second.model, "gpt-5");
      assert.equal(second.hour_start, "2026-12-19T10:30:00.000Z");
      assert.equal(second.input_tokens, 500);
      assert.equal(second.cached_input_tokens, 0);
      assert.equal(second.cache_creation_input_tokens, 0);
      assert.equal(second.output_tokens, 100);
      assert.equal(second.total_tokens, 600);
      assert.equal(second.conversation_count, 1);
    },
  };
}

module.exports = [anythingllmEntry(), devinEntry()];