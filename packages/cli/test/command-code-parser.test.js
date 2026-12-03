"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  commandCodeUsageToTotals,
  extractCommandCodeSessionUsage,
  isCommandCodeSessionLogName,
  normalizeCommandCodeModelName,
  normalizeCommandCodeState,
} = require("../src/parsers/command-code");

test("Command Code usage removes cache categories from inclusive input", () => {
  assert.deepEqual(
    commandCodeUsageToTotals({
      inputTokens: 100,
      cacheReadTokens: 20,
      cacheWriteTokens: 10,
      outputTokens: 30,
      costUsd: 999,
    }),
    {
      input_tokens: 70,
      cached_input_tokens: 20,
      cache_creation_input_tokens: 10,
      output_tokens: 30,
      reasoning_output_tokens: 0,
      total_tokens: 130,
      billable_total_tokens: 130,
      total_cost_usd: 0,
      conversation_count: 1,
    },
  );
});

test("Command Code explicit zero usage is retained as a correction", () => {
  assert.equal(
    commandCodeUsageToTotals({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }).total_tokens,
    0,
  );
  assert.equal(commandCodeUsageToTotals({ inputTokens: 0 }), null);
});

test("Command Code transcript extraction keeps metadata and ignores torn records", () => {
  const text = [
    JSON.stringify({ type: "session", id: "s1", cwd: "/work/project" }),
    JSON.stringify({
      type: "message",
      id: "m1",
      timestamp: "2026-12-02T10:05:00.000Z",
      model: "deepseek/deepseek-v4.1-flash",
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 2,
        cacheWriteTokens: 1,
      },
      message: { content: "not decoded by the parser" },
    }),
    '{"type":"message","id":"torn"',
  ].join("\n");
  const parsed = extractCommandCodeSessionUsage(text);

  assert.equal(parsed.sessionId, "s1");
  assert.equal(parsed.cwd, "/work/project");
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].model, "deepseek-v4.1-flash");
  assert.equal(parsed.records[0].totals.total_tokens, 15);
  assert.equal(parsed.headerRanges.length, 1);
});

test("Command Code discovery and state normalization stay strict", () => {
  assert.equal(isCommandCodeSessionLogName("session.jsonl"), true);
  assert.equal(isCommandCodeSessionLogName("session.prompts.jsonl"), false);
  assert.equal(isCommandCodeSessionLogName("session.checkpoints.jsonl"), false);
  assert.equal(normalizeCommandCodeModelName("vendor/model"), "model");

  const state = normalizeCommandCodeState({
    version: 3,
    fileCacheVersion: 3,
    messages: {
      good: {
        totals: { input_tokens: 1 },
        bucketStart: "2026-12-02T10:00:00.000Z",
        model: "m",
      },
      bad: { totals: null },
    },
    files: { "/tmp/session.jsonl": { size: 10, mtimeMs: 20 } },
    fileIndex: {},
  });
  assert.deepEqual(Object.keys(state.messages), ["good"]);
  assert.equal(state.files["/tmp/session.jsonl"].size, 10);
});
