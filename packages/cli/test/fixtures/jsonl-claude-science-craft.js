"use strict";

// Fixtures for claude-science + craft — the two providers in this group that do
// NOT read a rollout-shaped JSONL transcript:
//
//  - claude-science keeps everything in SQLite: `operon-cli.db`, table
//    `frames`. The DB is built at runtime with node:sqlite (no binary in the
//    repo). The fixture pins the two load-bearing semantics documented at
//    length in rollout.js §Claude Science:
//      * `input_tokens` is cache-INCLUSIVE, so the cache columns are peeled
//        back off before queueing (otherwise cost inflates ~5.6x);
//      * `aux_*` is real, disjoint billable usage (background helper calls)
//        and is added on top, with the same cache-inclusive convention.
//    A seed/demo frame with NULL token columns rides along to keep the
//    "only rows with usage are read" predicate honest.
//  - craft writes one `session.jsonl` per session; only the FIRST line is read,
//    and it is a SessionHeader whose `tokenUsage` block is already aggregated
//    (inputTokens is pure non-cached input — no peeling here).
//
// Both entries resolve through the production resolvers with
// `TOKENUSAGE_WSL_MODE=native-only`: on win32 the default is wsl-first, and
// probing a real WSL install for a fixture DB is slow and non-hermetic. The
// override is passed in an env object, never mutated on process.env.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  resolveClaudeScienceDbPaths,
  readClaudeScienceFrames,
  parseClaudeScienceIncremental,
  resolveCraftSessionFiles,
  parseCraftIncremental,
} = require("../../src/lib/rollout");

let DatabaseSync;
try {
  ({ DatabaseSync } = require("node:sqlite"));
} catch {
  // Node without node:sqlite — setup() reports it as a hard fixture failure.
}

const TOKEN_FIELDS = [
  "input_tokens",
  "cached_input_tokens",
  "cache_creation_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
];

function fixtureEnv() {
  return { ...process.env, TOKENUSAGE_WSL_MODE: "native-only" };
}

// Contract identity: total_tokens == input + cached + cache_creation + output
// (reasoning_output_tokens is a subset of output and is not in the sum).
function assertTokens(row, expected) {
  for (const field of TOKEN_FIELDS) {
    assert.equal(row[field], expected[field], `${row.source}/${row.model}: ${field}`);
  }
  assert.equal(
    row.total_tokens,
    row.input_tokens + row.cached_input_tokens + row.cache_creation_input_tokens + row.output_tokens,
    `${row.source}/${row.model}: total_tokens identity`,
  );
}

// ── Claude Science (SQLite `frames`) ────────────────────────────────────────

// 09:12Z floors to the 09:00Z bucket (toUtcHalfHourStart).
const CLAUDE_SCIENCE_TS = Date.UTC(2026, 0, 15, 9, 12, 0);
const CLAUDE_SCIENCE_HOUR = "2026-01-15T09:00:00.000Z";
const CLAUDE_SCIENCE_MODEL = "claude-sonnet-4-5";

const FRAMES_SCHEMA = `
CREATE TABLE frames (
  id TEXT PRIMARY KEY,
  parent_frame_id TEXT,
  model TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  aux_input_tokens INTEGER,
  aux_output_tokens INTEGER,
  aux_cache_read_tokens INTEGER,
  aux_cache_write_tokens INTEGER,
  created_at INTEGER,
  updated_at INTEGER,
  completed_at INTEGER
)`;

const FRAMES_INSERT = `
INSERT INTO frames (
  id, parent_frame_id, model,
  input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
  aux_input_tokens, aux_output_tokens, aux_cache_read_tokens, aux_cache_write_tokens,
  created_at, updated_at, completed_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function setupClaudeScience(ctx) {
  assert.ok(
    typeof DatabaseSync === "function",
    "claude-science fixture requires node:sqlite (Node 22.5+)",
  );
  const dbDir = path.join(ctx.home, ".claude-science");
  fs.mkdirSync(dbDir, { recursive: true });
  const dbPath = path.join(dbDir, "operon-cli.db");

  const db = new DatabaseSync(dbPath);
  try {
    db.exec(FRAMES_SCHEMA);
    const insert = db.prepare(FRAMES_INSERT);
    // Root conversation frame. input_tokens = 1000 already includes
    // 600 cache reads + 100 cache writes → 300 uncached.
    insert.run(
      "frame-root", null, CLAUDE_SCIENCE_MODEL,
      1000, 200, 600, 100,
      40, 5, 10, 0,
      CLAUDE_SCIENCE_TS, CLAUDE_SCIENCE_TS, null,
    );
    // Sub-agent turn of the same conversation (parent set → conversation_count 0).
    // input 200 with no cache columns → 200 uncached.
    insert.run(
      "frame-child", "frame-root", CLAUDE_SCIENCE_MODEL,
      200, 50, 0, 0,
      0, 0, 0, 0,
      CLAUDE_SCIENCE_TS, CLAUDE_SCIENCE_TS, null,
    );
    // Fresh-install demo frame: every token column NULL → filtered out by the
    // usage predicate, regardless of the numbers in its context_data blob.
    insert.run(
      "frame-demo", null, CLAUDE_SCIENCE_MODEL,
      null, null, null, null,
      null, null, null, null,
      CLAUDE_SCIENCE_TS, CLAUDE_SCIENCE_TS, null,
    );
  } finally {
    db.close();
  }
}

async function runClaudeScience(ctx) {
  const dbPaths = resolveClaudeScienceDbPaths({ home: ctx.home, env: fixtureEnv() });
  assert.ok(dbPaths.length > 0, "no claude-science DB discovered under the fixture home");
  const result = { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
  for (const dbPath of dbPaths) {
    const dbRows = await readClaudeScienceFrames(dbPath);
    const parsed = await parseClaudeScienceIncremental({
      dbRows,
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
    });
    result.recordsProcessed += parsed.recordsProcessed;
    result.eventsAggregated += parsed.eventsAggregated;
    result.bucketsQueued += parsed.bucketsQueued;
  }
  return result;
}

function assertClaudeScience(rows, ctx, result) {
  assert.equal(result.recordsProcessed, 2, "the NULL-token demo frame must be filtered out");
  assert.equal(rows.length, 1, "root + child frames share one model/hour bucket");
  const row = rows[0];
  assert.equal(row.source, "claude-science");
  assert.equal(row.model, CLAUDE_SCIENCE_MODEL);
  assert.equal(row.hour_start, CLAUDE_SCIENCE_HOUR);
  assertTokens(row, {
    // root: 300 uncached + 30 aux uncached; child: 200 uncached.
    input_tokens: 330 + 200,
    // root: 600 + 10 aux; child: 0.
    cached_input_tokens: 610,
    cache_creation_input_tokens: 100,
    // root: 200 + 5 aux; child: 50.
    output_tokens: 205 + 50,
    reasoning_output_tokens: 0,
    total_tokens: 1245 + 250,
  });
  // Only the root frame is a user-facing conversation.
  assert.equal(row.conversation_count, 1);
}

// ── Craft Agents (`session.jsonl` SessionHeader) ────────────────────────────

// 14:25Z floors to the 14:00Z bucket.
const CRAFT_LAST_MESSAGE_AT = Date.UTC(2026, 1, 3, 14, 25, 0);
const CRAFT_HOUR = "2026-02-03T14:00:00.000Z";
const CRAFT_SESSION_ID = "260430-swift-river";
const CRAFT_MODEL = "claude-sonnet-4-6";

// Pre-aggregated by Craft itself; totalTokens == input + output + cacheRead +
// cacheCreation for this session.
const CRAFT_USAGE = {
  inputTokens: 1234,
  outputTokens: 567,
  totalTokens: 8401,
  cacheReadTokens: 5500,
  cacheCreationTokens: 1100,
};

function setupCraft(ctx) {
  const sessionDir = path.join(
    ctx.home,
    ".craft-agent",
    "workspaces",
    "ws-main",
    "sessions",
    CRAFT_SESSION_ID,
  );
  fs.mkdirSync(sessionDir, { recursive: true });
  const header = {
    type: "session_header",
    id: CRAFT_SESSION_ID,
    model: CRAFT_MODEL,
    llmConnection: "anthropic-default",
    createdAt: CRAFT_LAST_MESSAGE_AT - 60_000,
    lastMessageAt: CRAFT_LAST_MESSAGE_AT,
    tokenUsage: CRAFT_USAGE,
  };
  // Line 2..N are StoredMessage records; the parser only reads the header, but
  // a realistic file needs them to stay shaped like the real thing.
  const message = {
    type: "stored_message",
    role: "assistant",
    content: [{ type: "text", text: "fixture" }],
  };
  const body = [JSON.stringify(header), JSON.stringify(message), JSON.stringify(message)].join("\n");
  fs.writeFileSync(path.join(sessionDir, "session.jsonl"), `${body}\n`);
}

async function runCraft(ctx) {
  const env = fixtureEnv();
  const sessionFiles = resolveCraftSessionFiles(env);
  assert.ok(sessionFiles.length > 0, "no craft session.jsonl discovered under the fixture home");
  return parseCraftIncremental({
    sessionFiles,
    cursors: ctx.cursors,
    queuePath: ctx.queuePath,
    env,
  });
}

function assertCraft(rows, ctx, result) {
  assert.equal(result.recordsProcessed, 1);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.source, "craft");
  assert.equal(row.model, CRAFT_MODEL);
  assert.equal(row.hour_start, CRAFT_HOUR);
  assertTokens(row, {
    input_tokens: CRAFT_USAGE.inputTokens,
    cached_input_tokens: CRAFT_USAGE.cacheReadTokens,
    cache_creation_input_tokens: CRAFT_USAGE.cacheCreationTokens,
    output_tokens: CRAFT_USAGE.outputTokens,
    reasoning_output_tokens: 0,
    total_tokens: CRAFT_USAGE.totalTokens,
  });
  // Craft counts one conversation per session, on the first sync only.
  assert.equal(row.conversation_count, 1);
}

module.exports = [
  {
    id: "claude-science",
    setup: setupClaudeScience,
    run: runClaudeScience,
    assert: assertClaudeScience,
  },
  {
    id: "craft",
    setup: setupCraft,
    run: runCraft,
    assert: assertCraft,
  },
];