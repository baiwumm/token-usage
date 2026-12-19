"use strict";

// Regression fixtures for the Cline-derived / file-only sources that had no
// test before 2026-12-19 (docs/archive/plan-2026-12-19-source-parity.md §3–4).
//
// Every entry writes the smallest sample the production resolver finds on its
// own (env override -> default layout), calls the real parser, and asserts the
// queued contract row: source, model, half-hour `hour_start`, and the token
// tuple. Buckets are UTC half-hour starts, so all samples sit exactly on a
// half-hour boundary and no timestamp arithmetic is involved.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  resolveClineSessionFiles,
  parseClineIncremental,
  resolveKilocodeTaskFiles,
  parseKilocodeIncremental,
  resolveRoocodeTaskFiles,
  parseRoocodeIncremental,
  listDroidSettingsFiles,
  parseDroidIncremental,
} = require("../../src/lib/rollout");

// 2026-01-15T12:00:00.000Z — already a half-hour boundary.
const FIXED_TS = Date.UTC(2026, 0, 15, 12, 0, 0);
const FIXED_HOUR_START = new Date(FIXED_TS).toISOString();

// Per-fixture env copy: the harness only restores HOME-ish variables, so
// TOKENUSAGE_* overrides are passed as a copy instead of being written into
// process.env (that would leak into the next fixture).
function withEnv(overrides) {
  return { ...process.env, ...overrides };
}

function writeFile(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents, "utf8");
}

function assertContractRow(rows, expected) {
  assert.ok(rows.length > 0, "parser queued no rows");
  assert.equal(rows.length, 1, `expected exactly one queued row, got ${rows.length}`);
  const [row] = rows;
  assert.equal(row.source, expected.source);
  assert.equal(row.model, expected.model);
  assert.equal(row.hour_start, FIXED_HOUR_START);
  assert.deepEqual(
    {
      input_tokens: row.input_tokens,
      cached_input_tokens: row.cached_input_tokens,
      cache_creation_input_tokens: row.cache_creation_input_tokens,
      output_tokens: row.output_tokens,
      reasoning_output_tokens: row.reasoning_output_tokens,
      total_tokens: row.total_tokens,
    },
    expected.tokens,
  );
}

const cline = {
  id: "cline",
  setup(ctx) {
    // <TOKENUSAGE_CLINE_HOME>/data/sessions/<session>/<session>.messages.json
    const home = path.join(ctx.dir, "cline-home");
    const sessionId = "session-cline-1";
    const sessionDir = path.join(home, "data", "sessions", sessionId);
    writeFile(
      path.join(sessionDir, `${sessionId}.json`),
      JSON.stringify({ version: 1, sessionId, model: "claude-sonnet-4-5" }),
    );
    writeFile(
      path.join(sessionDir, `${sessionId}.messages.json`),
      JSON.stringify({
        version: 1,
        sessionId,
        messages: [
          {
            id: "msg-cline-1",
            role: "assistant",
            ts: FIXED_TS,
            modelInfo: { id: "claude-sonnet-4-5", provider: "anthropic" },
            // inputTokens is INCLUSIVE of both cache buckets; the parser must
            // subtract them so the cached prefix is not billed twice.
            metrics: {
              inputTokens: 1000,
              outputTokens: 200,
              cacheReadTokens: 300,
              cacheWriteTokens: 100,
              reasoningTokenCount: 50,
              cost: 0.01,
            },
          },
        ],
      }),
    );
    ctx.clineEnv = withEnv({ TOKENUSAGE_CLINE_HOME: home });
  },
  async run(ctx) {
    return parseClineIncremental({
      sessionFiles: resolveClineSessionFiles(ctx.clineEnv),
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
    });
  },
  assert(rows, ctx, result) {
    assert.ok(result.eventsAggregated > 0, "no cline message was aggregated");
    assertContractRow(rows, {
      source: "cline",
      model: "claude-sonnet-4-5",
      tokens: {
        input_tokens: 600, // 1000 - 300 cacheRead - 100 cacheWrite
        cached_input_tokens: 300,
        cache_creation_input_tokens: 100,
        output_tokens: 200,
        reasoning_output_tokens: 50, // subset of output, not re-added to total
        total_tokens: 1200,
      },
    });
  },
};

const kilocode = {
  id: "kilocode",
  setup(ctx) {
    // <root>/User/globalStorage/kilocode.kilo-code/tasks/<uuid>/ui_messages.json
    const root = path.join(ctx.dir, "vscode");
    const taskUuid = "task-kilocode-1";
    const filePath = path.join(
      root,
      "User",
      "globalStorage",
      "kilocode.kilo-code",
      "tasks",
      taskUuid,
      "ui_messages.json",
    );
    writeFile(
      filePath,
      JSON.stringify([
        {
          type: "say",
          say: "api_req_started",
          ts: FIXED_TS,
          text: JSON.stringify({
            tokensIn: 1200,
            tokensOut: 300,
            cacheReads: 400,
            cacheWrites: 0,
            inferenceProvider: "Moonshot AI",
          }),
        },
        {
          // Written at request start with zero tokens; left unseen so the
          // in-place back-fill can be counted later.
          type: "say",
          say: "api_req_started",
          ts: FIXED_TS + 60_000,
          text: JSON.stringify({
            tokensIn: 0,
            tokensOut: 0,
            cacheReads: 0,
            cacheWrites: 0,
            inferenceProvider: "Moonshot AI",
          }),
        },
      ]),
    );
    ctx.kilocodeEnv = withEnv({ TOKENUSAGE_KILOCODE_ROOTS: root });
  },
  async run(ctx) {
    return parseKilocodeIncremental({
      taskFiles: resolveKilocodeTaskFiles(ctx.kilocodeEnv),
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
    });
  },
  assert(rows, ctx, result) {
    assert.ok(result.eventsAggregated > 0, "no Kilo Code request was aggregated");
    // The queue row keeps the collector's historical bucket label `kilo-code`;
    // AUTO_SYNC_SOURCE_ALIASES maps the CLI source id `kilocode` onto it.
    assertContractRow(rows, {
      source: "kilo-code",
      model: "provider:moonshot-ai",
      tokens: {
        input_tokens: 1200,
        cached_input_tokens: 400,
        cache_creation_input_tokens: 0,
        output_tokens: 300,
        reasoning_output_tokens: 0,
        total_tokens: 1900,
      },
    });
  },
};

const roocode = {
  id: "roocode",
  setup(ctx) {
    // Same VS Code globalStorage layout, Roo Code's extension id.
    const root = path.join(ctx.dir, "vscode");
    const taskUuid = "task-roocode-1";
    const taskDir = path.join(
      root,
      "User",
      "globalStorage",
      "rooveterinaryinc.roo-cline",
      "tasks",
      taskUuid,
    );
    writeFile(
      path.join(taskDir, "ui_messages.json"),
      JSON.stringify([
        {
          type: "say",
          say: "api_req_started",
          ts: FIXED_TS,
          text: JSON.stringify({
            apiProtocol: "anthropic",
            tokensIn: 900,
            tokensOut: 100,
            cacheReads: 200,
            cacheWrites: 50,
          }),
        },
      ]),
    );
    // Roo Code does not put the model in the turn payload; it only exists in
    // the environment_details block of the sibling conversation history.
    writeFile(
      path.join(taskDir, "api_conversation_history.json"),
      JSON.stringify([
        {
          role: "user",
          content:
            "The user's OS version is win32.\n<environment_details>\n<model>claude-3-7-sonnet-20250219</model>\n</environment_details>",
        },
      ]),
    );
    ctx.roocodeEnv = withEnv({ TOKENUSAGE_KILOCODE_ROOTS: root });
  },
  async run(ctx) {
    return parseRoocodeIncremental({
      taskFiles: resolveRoocodeTaskFiles(ctx.roocodeEnv),
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
    });
  },
  assert(rows, ctx, result) {
    assert.ok(result.eventsAggregated > 0, "no Roo Code request was aggregated");
    assertContractRow(rows, {
      source: "roocode",
      model: "claude-3-7-sonnet-20250219",
      tokens: {
        input_tokens: 900,
        cached_input_tokens: 200,
        cache_creation_input_tokens: 50,
        output_tokens: 100,
        reasoning_output_tokens: 0,
        total_tokens: 1250,
      },
    });
  },
};

const droid = {
  id: "droid",
  setup(ctx) {
    // <sessions>/<workspace-slug>/<session-id>.settings.json (mtime is the
    // bucket timestamp), so pin mtime to the fixed half-hour boundary.
    const sessionsDir = path.join(ctx.dir, "factory", "sessions");
    const sessionId = "droid-session-1";
    const filePath = path.join(sessionsDir, "workspace-alpha", `${sessionId}.settings.json`);
    writeFile(
      filePath,
      JSON.stringify({
        model: "custom:GLM-5.1-[Proxy]-0",
        providerLock: "anthropic",
        tokenUsage: {
          inputTokens: 1500, // already excludes cache reads
          outputTokens: 250,
          cacheCreationTokens: 100,
          cacheReadTokens: 350,
          thinkingTokens: 80,
        },
      }),
    );
    const stamp = new Date(FIXED_TS);
    fs.utimesSync(filePath, stamp, stamp);
    ctx.droidEnv = withEnv({ DROID_SESSIONS_DIR: sessionsDir });
  },
  async run(ctx) {
    return parseDroidIncremental({
      settingsFiles: listDroidSettingsFiles(ctx.droidEnv),
      cursors: ctx.cursors,
      queuePath: ctx.queuePath,
    });
  },
  assert(rows, ctx, result) {
    assert.ok(result.eventsAggregated > 0, "no Droid session delta was emitted");
    assertContractRow(rows, {
      source: "droid",
      model: "glm-5-1-0", // custom: / [Proxy] stripped, dots -> dashes
      tokens: {
        input_tokens: 1500,
        cached_input_tokens: 350,
        cache_creation_input_tokens: 100,
        output_tokens: 250,
        reasoning_output_tokens: 80,
        total_tokens: 2280,
      },
    });
  },
};

module.exports = [cline, kilocode, roocode, droid];