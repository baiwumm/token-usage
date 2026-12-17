const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  resolveDeepaiCodeSessionFiles,
  parseDeepaiCodeIncremental,
} = require("../src/lib/rollout");
const {
  resolveWpsComateSessionFiles,
  wpsComateModelName,
  readWpsComateSessionMessages,
  parseWpsComateIncremental,
} = require("../src/lib/wps-comate");
const {
  resolvePiDesktopDbPath,
  readPiDesktopMessages,
  parsePiDesktopIncremental,
} = require("../src/lib/pi-desktop");
const {
  resolveAutoclawRoots,
  resolveAutoclawSessionFiles,
  autoclawProjectPathFromMessage,
  parseAutoclawIncremental,
} = require("../src/lib/autoclaw");

let DatabaseSync;
try {
  ({ DatabaseSync } = require("node:sqlite"));
} catch {
  /* older Node */
}

async function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-four-sources-"));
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

test("DeepAI Code reads embedded pi sessions with dedicated cursor and ignores zero cost", async () => {
  await withTempDir(async (dir) => {
    const appHome = path.join(dir, ".deepai-code");
    const sessionDir = path.join(
      appHome,
      "userdata",
      "deepai",
      "pi",
      "deepai",
      "sessions",
      "--proj--",
    );
    fs.mkdirSync(sessionDir, { recursive: true });
    const sessionFile = path.join(sessionDir, "2026-12-02T02-20-50-134Z_01a.jsonl");
    fs.writeFileSync(
      sessionFile,
      [
        JSON.stringify({
          type: "session",
          version: 3,
          id: "deepai-session-1",
          timestamp: "2026-12-02T02:20:50.134Z",
          cwd: path.join(dir, "repo"),
        }),
        JSON.stringify({
          type: "message",
          id: "deepai-msg-1",
          timestamp: "2026-12-02T02:21:30.478Z",
          message: {
            role: "assistant",
            model: "glm-5.3-flash",
            provider: "deepai",
            timestamp: Date.parse("2026-12-02T02:21:30.478Z"),
            usage: {
              input: 100,
              output: 20,
              cacheRead: 30,
              cacheWrite: 5,
              reasoning: 7,
              totalTokens: 155,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
          },
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    const env = { ...process.env, TOKENUSAGE_DEEPAI_HOME: appHome };
    assert.deepEqual(resolveDeepaiCodeSessionFiles(env), [sessionFile]);
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseDeepaiCodeIncremental({ cursors, queuePath, env });
    const second = await parseDeepaiCodeIncremental({ cursors, queuePath, env });
    const rows = readQueue(queuePath);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].source, "deepai");
    assert.equal(rows[0].model, "glm-5.3-flash");
    assert.equal(rows[0].input_tokens, 100);
    assert.equal(rows[0].cached_input_tokens, 30);
    assert.equal(rows[0].cache_creation_input_tokens, 5);
    assert.equal(rows[0].output_tokens, 20);
    assert.equal(rows[0].reasoning_output_tokens, 0);
    assert.equal(rows[0].total_tokens, 155);
  });
});

test("WPS Comate parses JSONL usage, prefers responseModel and stays incremental", async () => {
  assert.equal(
    wpsComateModelName("glm-5.3", "670468124/zhipu/glm-5.3//public"),
    "glm-5.3",
  );
  assert.equal(
    wpsComateModelName(undefined, "670468124/zhipu/glm-5.3//public"),
    "glm-5.3",
  );
  assert.equal(wpsComateModelName(undefined, undefined), "wps-comate-unknown");

  await withTempDir(async (dir) => {
    const home = path.join(dir, ".wpscomate");
    const sessionsDir = path.join(home, "agent", "task-sessions");
    fs.mkdirSync(sessionsDir, { recursive: true });
    const filePath = path.join(sessionsDir, "session-a.jsonl");
    const header = JSON.stringify({
      id: "session-1",
      type: "session",
      cwd: path.join(dir, "repo"),
    });
    const assistant = JSON.stringify({
      id: "msg-1",
      type: "message",
      timestamp: "2026-06-09T20:46:30.000Z",
      message: {
        role: "assistant",
        model: "670468124/zhipu/glm-5.3//public",
        responseModel: "glm-5.3",
        timestamp: "2026-06-09T20:46:30.000Z",
        usage: { input: 100, output: 20, cacheRead: 10, cacheWrite: 5, reasoning: 2 },
      },
    });
    fs.writeFileSync(filePath, `${header}\n${assistant}\n`, "utf8");

    const env = { ...process.env, TOKENUSAGE_WPS_COMATE_HOME: home };
    assert.deepEqual(resolveWpsComateSessionFiles({ home: dir, env }), [filePath]);
    assert.equal(readWpsComateSessionMessages(filePath).length, 1);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseWpsComateIncremental({ cursors, queuePath, home: dir, env });
    const second = await parseWpsComateIncremental({ cursors, queuePath, home: dir, env });

    fs.appendFileSync(
      filePath,
      JSON.stringify({
        id: "msg-2",
        type: "message",
        timestamp: "2026-06-09T21:10:00.000Z",
        message: {
          role: "assistant",
          responseModel: "glm-5.3",
          timestamp: "2026-06-09T21:10:00.000Z",
          usage: { input: 50, output: 10, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
        },
      }) + "\n",
      "utf8",
    );
    const third = await parseWpsComateIncremental({ cursors, queuePath, home: dir, env });
    const rows = readQueue(queuePath).filter((row) => row.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(third.eventsAggregated, 1);
    assert.equal(rows.length, 2);
    const byHour = new Map(rows.map((row) => [row.hour_start, row]));
    const firstRow = byHour.get("2026-06-09T20:30:00.000Z");
    assert.equal(firstRow.source, "wps-comate");
    assert.equal(firstRow.model, "glm-5.3");
    assert.equal(firstRow.input_tokens, 100);
    assert.equal(firstRow.cached_input_tokens, 10);
    assert.equal(firstRow.cache_creation_input_tokens, 5);
    assert.equal(firstRow.output_tokens, 20);
    assert.equal(firstRow.reasoning_output_tokens, 2);
    assert.equal(firstRow.total_tokens, 137);
    assert.equal(byHour.get("2026-06-09T21:00:00.000Z").input_tokens, 50);
  });
});

test("PI-Desktop folds operations per model and only books cumulative growth once", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const home = path.join(dir, ".pi-desktop");
    fs.mkdirSync(home, { recursive: true });
    const dbPath = path.join(home, "pi.sqlite");
    const db = new DatabaseSync(dbPath);
    db.exec(`CREATE TABLE projects (id INTEGER PRIMARY KEY, path TEXT NOT NULL, name TEXT NOT NULL);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, project_id INTEGER);
      CREATE TABLE turns (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        model_id TEXT,
        usage_json TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      );
      INSERT INTO projects VALUES (1, '${path.join(dir, "alpha").replace(/'/g, "''")}', 'alpha');
      INSERT INTO sessions VALUES ('s1', 1);`);
    const ts = Date.parse("2026-10-20T10:05:00.000Z");
    const usage = (input) =>
      JSON.stringify({
        aggregation: "aggregate",
        inputTokens: input,
        outputTokens: 20,
        cacheReadTokens: 30,
        reasoningTokens: 5,
        totalTokens: input + 50,
        operations: [
          {
            operationId: "op-1",
            modelId: "deepseek-v4.1-flash",
            inputTokens: input,
            outputTokens: 20,
            cacheReadTokens: 30,
            reasoningTokens: 5,
            totalTokens: input + 50,
          },
        ],
      });
    db.prepare(
      "INSERT INTO turns (id, session_id, model_id, usage_json, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("turn-1", "s1", "deepseek-v4.1-flash", usage(100), ts, ts + 60_000);
    db.close();

    const env = { ...process.env, TOKENUSAGE_PI_DESKTOP_HOME: home };
    assert.equal(resolvePiDesktopDbPath({ home: dir, env }), dbPath);
    assert.equal(readPiDesktopMessages(dbPath).length, 1);

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parsePiDesktopIncremental({ cursors, queuePath, home: dir, env });
    const second = await parsePiDesktopIncremental({ cursors, queuePath, home: dir, env });
    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);

    const update = new DatabaseSync(dbPath);
    update
      .prepare("UPDATE turns SET usage_json = ?, ended_at = ? WHERE id = ?")
      .run(usage(200), ts + 120_000, "turn-1");
    update.close();

    const grown = await parsePiDesktopIncremental({ cursors, queuePath, home: dir, env });
    assert.equal(grown.eventsAggregated, 1);

    // Queue rows are last-wins snapshots of each bucket, not additive deltas.
    const latestByHour = new Map(
      readQueue(queuePath)
        .filter((row) => row.total_tokens > 0)
        .map((row) => [row.hour_start, row]),
    );
    const latest = latestByHour.get("2026-10-20T10:00:00.000Z");
    assert.equal(latest.source, "pi-desktop");
    assert.equal(latest.model, "deepseek-v4.1-flash");
    assert.equal(latest.input_tokens, 200);
    assert.equal(latest.reasoning_output_tokens, 5);
    assert.equal(latest.total_tokens, 255);
    assert.equal(latest.conversation_count, 1);
  });
});

test("PI-Desktop falls back to the turn rollup when operations are absent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const home = path.join(dir, ".pi-desktop");
    fs.mkdirSync(home, { recursive: true });
    const dbPath = path.join(home, "pi.sqlite");
    const db = new DatabaseSync(dbPath);
    db.exec(`CREATE TABLE turns (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        model_id TEXT,
        usage_json TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      );`);
    const ts = Date.parse("2026-10-20T10:05:00.000Z");
    db.prepare(
      "INSERT INTO turns (id, session_id, model_id, usage_json, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(
      "turn-rollup",
      "s1",
      "qwen3.8-max",
      JSON.stringify({
        inputTokens: 10,
        outputTokens: 4,
        reasoningTokens: 1,
        totalTokens: 14,
      }),
      ts,
      ts + 1000,
    );
    db.close();

    const env = { ...process.env, TOKENUSAGE_PI_DESKTOP_HOME: home };
    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const parsed = await parsePiDesktopIncremental({ cursors, queuePath, home: dir, env });
    const rows = readQueue(queuePath).filter((row) => row.total_tokens > 0);
    assert.equal(parsed.eventsAggregated, 1);
    assert.equal(rows[0].model, "qwen3.8-max");
    assert.equal(rows[0].total_tokens, 15);
  });
});

test("AutoClaw reads OpenClaw-family sessions and resolves project roots from tool paths", async () => {
  await withTempDir(async (dir) => {
    const root = path.join(dir, ".openclaw-autoclaw");
    const sessionsDir = path.join(root, "agents", "main", "sessions");
    const repo = path.join(dir, "repo");
    fs.mkdirSync(sessionsDir, { recursive: true });
    fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
    const filePath = path.join(sessionsDir, "s-win.jsonl");
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        type: "message",
        timestamp: "2026-06-09T20:46:30.000Z",
        message: {
          role: "assistant",
          model: "glm-5.3-flash",
          usage: { input: 42, output: 8, cacheRead: 2, cacheWrite: 1 },
          content: [
            {
              type: "toolCall",
              name: "read",
              arguments: { path: path.join(repo, "src", "App.ts") },
            },
          ],
        },
      }) + "\n",
      "utf8",
    );

    const env = { ...process.env, TOKENUSAGE_AUTOCLAW_HOME: root };
    assert.deepEqual(resolveAutoclawRoots({ home: dir, env }), [root]);
    assert.deepEqual(resolveAutoclawSessionFiles({ home: dir, env }), [filePath]);
    assert.equal(
      autoclawProjectPathFromMessage(
        {
          content: [
            {
              type: "toolCall",
              name: "read",
              arguments: { path: path.join(repo, "src", "App.ts") },
            },
          ],
        },
        [root],
      ),
      repo,
    );

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseAutoclawIncremental({ cursors, queuePath, home: dir, env });
    const second = await parseAutoclawIncremental({ cursors, queuePath, home: dir, env });
    const rows = readQueue(queuePath).filter((row) => row.total_tokens > 0);

    assert.equal(first.eventsAggregated, 1);
    assert.equal(second.eventsAggregated, 0);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].source, "autoclaw");
    assert.equal(rows[0].model, "glm-5.3-flash");
    // OpenClaw-style input includes cached reads; input_tokens is stored disjoint.
    assert.equal(rows[0].input_tokens, 40);
    assert.equal(rows[0].output_tokens, 8);
    assert.equal(rows[0].cached_input_tokens, 2);
    assert.equal(rows[0].cache_creation_input_tokens, 1);
    assert.equal(rows[0].total_tokens, 51);
  });
});
