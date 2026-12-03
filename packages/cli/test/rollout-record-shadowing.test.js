"use strict";

// The physical JSONL iterator and the decoded application record used to share
// the name `record` in the same loop body. The inner declaration put every
// earlier `record.*` access in the TDZ, so these parsers failed at runtime even
// though the file passed `node --check`.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, beforeEach, afterEach } = require("node:test");

const {
  parsePiIncremental,
  parsePrimeAgentIncremental,
  parseOmpIncremental,
  parseOmoIncremental,
  parseStepCodeIncremental,
  parseGrokBuildIncremental,
} = require("../src/lib/rollout");

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-record-shadow-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function piStyleSession(filePath, { cwd = tmpDir, id = "msg_1" } = {}) {
  const rows = [
    { type: "session", id: "session_1", cwd },
    {
      type: "message",
      id,
      timestamp: "2026-12-03T07:00:00.000Z",
      message: {
        role: "assistant",
        provider: "magpie",
        model: "gpt-5.2",
        timestamp: Date.parse("2026-12-03T07:00:00.000Z"),
        usage: {
          input: 10,
          output: 5,
          cacheRead: 2,
          cacheWrite: 1,
          reasoningTokens: 3,
          totalTokens: 21,
        },
      },
    },
  ];
  fs.writeFileSync(filePath, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  return filePath;
}

function readQueue(queuePath) {
  return fs.readFileSync(queuePath, "utf8").trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
}

for (const [label, parse, expectedSource] of [
  ["Pi", parsePiIncremental, "pi-magpie"],
  ["Prime Agent", parsePrimeAgentIncremental, "prime-agent-magpie"],
]) {
  test(`${label}: decoded records do not shadow physical JSONL records`, async () => {
    const file = piStyleSession(path.join(tmpDir, `${label.replace(/\s+/g, "-")}.jsonl`));
    const queuePath = path.join(tmpDir, "queue.jsonl");
    const cursors = {};

    const result = await parse({ sessionFiles: [file], cursors, queuePath });

    assert.deepEqual(result, {
      recordsProcessed: 1,
      eventsAggregated: 1,
      bucketsQueued: 1,
      projectBucketsQueued: 0,
    });
    const rows = readQueue(queuePath);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].source, expectedSource);
    assert.equal(rows[0].total_tokens, 21);

    const second = await parse({ sessionFiles: [file], cursors, queuePath });
    assert.equal(second.eventsAggregated, 0, "an unchanged session is not counted twice");
    assert.equal(readQueue(queuePath).length, 1);
  });
}

test("Pi: project attribution does not shadow physical JSONL records", async () => {
  const projectDir = path.join(tmpDir, "project");
  const gitDir = path.join(projectDir, ".git");
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(
    path.join(gitDir, "config"),
    '[remote "origin"]\n  url = https://github.com/example/project.git\n',
  );
  const file = piStyleSession(path.join(tmpDir, "project-session.jsonl"), { cwd: projectDir });
  const queuePath = path.join(tmpDir, "queue.jsonl");
  const projectQueuePath = path.join(tmpDir, "project.queue.jsonl");

  const result = await parsePiIncremental({
    sessionFiles: [file],
    cursors: {},
    queuePath,
    projectQueuePath,
  });

  assert.equal(result.eventsAggregated, 1);
  assert.equal(result.projectBucketsQueued, 1);
  const rows = readQueue(projectQueuePath);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].project_key, "example/project");
  assert.equal(rows[0].total_tokens, 21);
});

for (const [label, parse, expectedSource] of [
  ["OMP", parseOmpIncremental, "omp"],
  ["OmO", parseOmoIncremental, "omo"],
  ["StepCode", parseStepCodeIncremental, "stepcode"],
]) {
  test(`${label}: the independent OMP-family parser still collects usage`, async () => {
    const file = piStyleSession(path.join(tmpDir, `${label}.jsonl`));
    const queuePath = path.join(tmpDir, "queue.jsonl");

    const result = await parse({ sessionFiles: [file], subagentFiles: [], cursors: {}, queuePath });

    assert.equal(result.eventsAggregated, 1);
    assert.equal(result.bucketsQueued, 1);
    const rows = readQueue(queuePath);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].source, expectedSource);
    assert.equal(rows[0].total_tokens, 21);
  });
}

test("Grok: decoded updates do not shadow physical JSONL records", async () => {
  const sessionDir = path.join(tmpDir, "grok-session");
  fs.mkdirSync(sessionDir);
  const updatesPath = path.join(sessionDir, "updates.jsonl");
  fs.writeFileSync(updatesPath, JSON.stringify({
    params: {
      _meta: { eventId: "turn_1", timestampMs: Date.parse("2026-12-03T07:00:00.000Z") },
      update: {
        sessionUpdate: "turn_completed",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      },
    },
  }) + "\n");
  const queuePath = path.join(tmpDir, "queue.jsonl");

  const result = await parseGrokBuildIncremental({
    sessions: [{
      sessionId: "session_1",
      sessionDir,
      updatesPath,
      signals: { primaryModelId: "grok-4.5-build", totalTokens: 0 },
    }],
    cursors: {},
    queuePath,
  });

  assert.equal(result.eventsAggregated, 1);
  assert.equal(result.bucketsQueued, 1);
  const rows = readQueue(queuePath);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, "grok");
  assert.equal(rows[0].total_tokens, 15);
});
