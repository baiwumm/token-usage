"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  extractQwenRecord,
  qwenUsageToTotals,
  parseQwenIncremental,
  extractAmpThread,
  ampUsageToTotals,
  parseAmpIncremental,
  normalizeWarpRow,
  warpUsageToTotals,
} = require("../src/lib/rollout");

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
