const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  kinetaiosDbPath,
  readKinetaiosUsageRows,
  parseKinetaiosIncremental,
} = require("../src/lib/kinetaios");

let DatabaseSync;
try {
  ({ DatabaseSync } = require("node:sqlite"));
} catch {
  /* older Node */
}

const AT_TEN = Date.parse("2026-12-01T10:00:05.000Z");
const AT_ELEVEN = Date.parse("2026-12-01T11:00:05.000Z");
const AT_TWELVE = Date.parse("2026-12-01T12:00:05.000Z");

async function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-kinetaios-"));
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

function createKinetaiosDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE conversations (id TEXT PRIMARY KEY, model TEXT, cwd TEXT);
    CREATE TABLE cost_log (
      id TEXT PRIMARY KEY,
      conv_id TEXT,
      engine TEXT,
      amount REAL,
      tokens_in INTEGER,
      tokens_out INTEGER,
      ts INTEGER
    );
  `);
  const insertConversation = db.prepare(
    "INSERT INTO conversations (id, model, cwd) VALUES (?, ?, ?)",
  );
  const insertCostRow = db.prepare(
    "INSERT INTO cost_log (id, conv_id, engine, amount, tokens_in, tokens_out, ts) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  return {
    db,
    addConversation: (id, model, cwd) => insertConversation.run(id, model, cwd),
    addCostRow: (row) =>
      insertCostRow.run(
        row.id,
        row.convId,
        row.engine || "direct",
        row.amount,
        row.tokensIn,
        row.tokensOut,
        row.ts,
      ),
    close: () => db.close(),
  };
}

test("kinetaiosDbPath prefers DB/HOME overrides, then the platform default", () => {
  const home = path.join(os.tmpdir(), "kinetaios-home");

  const explicitDb = path.join(home, "custom", "history.db");
  assert.equal(
    kinetaiosDbPath({ home, env: { TOKENUSAGE_KINETAIOS_DB: explicitDb }, platform: "win32" }),
    path.resolve(explicitDb),
  );

  // `~` is expanded against the supplied home, not the process home.
  assert.equal(
    kinetaiosDbPath({
      home,
      env: { TOKENUSAGE_KINETAIOS_DB: path.join("~", "kinetaios", "history.db") },
      platform: "linux",
    }),
    path.resolve(path.join(home, "kinetaios", "history.db")),
  );

  // A data-directory override points at the folder, so `history.db` is appended.
  assert.equal(
    kinetaiosDbPath({
      home,
      env: { TOKENUSAGE_KINETAIOS_HOME: path.join(home, "app-data") },
      platform: "linux",
    }),
    path.resolve(path.join(home, "app-data", "history.db")),
  );

  // The DB override wins over the HOME override.
  assert.equal(
    kinetaiosDbPath({
      home,
      env: {
        TOKENUSAGE_KINETAIOS_DB: path.join(home, "one", "history.db"),
        TOKENUSAGE_KINETAIOS_HOME: path.join(home, "two"),
      },
      platform: "linux",
    }),
    path.resolve(path.join(home, "one", "history.db")),
  );

  const appData = path.join(home, "AppData", "Roaming");
  assert.equal(
    kinetaiosDbPath({ home, env: { APPDATA: appData }, platform: "win32" }),
    path.join(appData, "KinetAios", "history.db"),
  );
  assert.equal(
    kinetaiosDbPath({ home, env: {}, platform: "win32" }),
    path.join(home, "AppData", "Roaming", "KinetAios", "history.db"),
  );
  assert.equal(
    kinetaiosDbPath({ home, env: {}, platform: "darwin" }),
    path.join(home, "Library", "Application Support", "KinetAios", "history.db"),
  );
  const xdg = path.join(home, "xdg");
  assert.equal(
    kinetaiosDbPath({ home, env: { XDG_CONFIG_HOME: xdg }, platform: "linux" }),
    path.join(xdg, "KinetAios", "history.db"),
  );
  assert.equal(
    kinetaiosDbPath({ home, env: {}, platform: "linux" }),
    path.join(home, ".config", "KinetAios", "history.db"),
  );
});

test("KinetAios maps cost_log rows onto the kernel with reported USD cost", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const repoA = path.join(dir, "work", "alpha");
    const repoB = path.join(dir, "work", "beta");
    const dbPath = path.join(dir, "KinetAios", "history.db");
    const store = createKinetaiosDb(dbPath);
    store.addConversation("conv-1", "kimi-k2.5", repoA);
    store.addConversation("conv-2", "glm-5.3", repoB);
    store.addCostRow({
      id: "row-1",
      convId: "conv-1",
      amount: 0.01,
      tokensIn: 100,
      tokensOut: 20,
      ts: AT_TEN,
    });
    store.addCostRow({
      id: "row-2",
      convId: "conv-2",
      amount: 0.02,
      tokensIn: 300,
      tokensOut: 40,
      ts: AT_ELEVEN,
    });
    // Spawns the official Claude Code CLI, which already wrote the same
    // request into ~/.claude — the SQL exclusion must drop it.
    store.addCostRow({
      id: "row-claude",
      convId: "conv-2",
      engine: "claudeCode",
      amount: 9.99,
      tokensIn: 1000,
      tokensOut: 1000,
      ts: AT_ELEVEN,
    });
    // Aborted turn: no tokens, but KinetAios still booked an amount. It must
    // not produce a bucket, must still be marked seen, and must not rescan.
    store.addCostRow({
      id: "row-zero",
      convId: "conv-1",
      amount: 0.5,
      tokensIn: 0,
      tokensOut: 0,
      ts: AT_TEN,
    });
    // No usable timestamp at all: cannot be bucketed, but must still be
    // consumed by the cursor instead of being retried on every sync.
    store.addCostRow({
      id: "row-nots",
      convId: "conv-1",
      amount: 0.3,
      tokensIn: 100,
      tokensOut: 10,
      ts: 0,
    });
    store.close();

    const entries = readKinetaiosUsageRows(dbPath, 0);
    assert.equal(entries.length, 4);
    assert.equal(entries.some((entry) => entry.id === "row-claude"), false);
    const zeroEntry = entries.find((entry) => entry.id === "row-zero");
    assert.equal(zeroEntry.sessionID, "conv-1");
    assert.equal(zeroEntry.data.role, "assistant");
    assert.equal(zeroEntry.data.tokens.input, 0);
    assert.equal(zeroEntry.data.tokens.output, 0);
    assert.equal(zeroEntry.data.cost_usd, 0.5);
    assert.equal(zeroEntry.data.time.created, AT_TEN);
    assert.deepEqual(zeroEntry.data.path, { root: repoA, cwd: repoA });

    const queuePath = path.join(dir, "queue.jsonl");
    const cursors = {};
    const first = await parseKinetaiosIncremental({ dbPath, cursors, queuePath });
    assert.equal(first.eventsAggregated, 2);
    assert.equal(first.bucketsQueued, 2);
    // Two rows forwarded to the kernel, two unusable rows consumed locally
    // (zero tokens / zero timestamp).
    assert.equal(first.recordsProcessed, 4);

    const rows = readQueue(queuePath).filter((row) => row.source === "kinetaios");
    assert.equal(rows.length, 2);
    const byHour = new Map(rows.map((row) => [row.hour_start, row]));

    const ten = byHour.get("2026-12-01T10:00:00.000Z");
    assert.ok(ten);
    assert.equal(ten.model, "kimi-k2.5");
    assert.equal(ten.input_tokens, 100);
    assert.equal(ten.output_tokens, 20);
    assert.equal(ten.cached_input_tokens, 0);
    assert.equal(ten.cache_creation_input_tokens, 0);
    assert.equal(ten.reasoning_output_tokens, 0);
    assert.equal(ten.total_tokens, 120);
    assert.equal(ten.conversation_count, 1);
    assert.ok(Math.abs(ten.total_cost_usd - 0.01) < 1e-9);

    const eleven = byHour.get("2026-12-01T11:00:00.000Z");
    assert.ok(eleven);
    assert.equal(eleven.model, "glm-5.3");
    assert.equal(eleven.input_tokens, 300);
    assert.equal(eleven.output_tokens, 40);
    assert.equal(eleven.cached_input_tokens, 0);
    assert.equal(eleven.cache_creation_input_tokens, 0);
    assert.equal(eleven.reasoning_output_tokens, 0);
    assert.equal(eleven.total_tokens, 340);
    assert.equal(eleven.conversation_count, 1);
    assert.ok(Math.abs(eleven.total_cost_usd - 0.02) < 1e-9);

    // 0.03 = the two direct rows only: neither the claudeCode row (9.99) nor
    // the zero-token / zero-timestamp amounts (0.5 + 0.3) leak into buckets.
    const summed = rows.reduce((sum, row) => sum + row.total_cost_usd, 0);
    assert.ok(Math.abs(summed - 0.03) < 1e-9, `expected 0.03 USD, got ${summed}`);

    // Cursor: uuid window + closed-interval watermark.
    assert.equal(cursors.kinetaios.lastTs, AT_ELEVEN);
    assert.deepEqual(
      [...cursors.kinetaios.seenIds].sort(),
      ["row-1", "row-2", "row-nots", "row-zero"],
    );
    assert.equal(Object.keys(cursors.kinetaios.messages || {}).length, 2);

    // Re-running never re-queues and never re-reads consumed rows.
    const queuedBefore = readQueue(queuePath).length;
    const second = await parseKinetaiosIncremental({ dbPath, cursors, queuePath });
    assert.equal(second.eventsAggregated, 0);
    assert.equal(second.bucketsQueued, 0);
    assert.equal(second.recordsProcessed, 0);
    assert.equal(readQueue(queuePath).length, queuedBefore);

    // A row that lands later in the already-scanned millisecond is picked up:
    // the watermark is a closed interval, the id window does the dedupe.
    const update = new DatabaseSync(dbPath);
    update
      .prepare(
        "INSERT INTO cost_log (id, conv_id, engine, amount, tokens_in, tokens_out, ts) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run("row-late", "conv-2", "direct", 0.005, 10, 2, AT_ELEVEN);
    update.close();

    const third = await parseKinetaiosIncremental({ dbPath, cursors, queuePath });
    assert.equal(third.eventsAggregated, 1);
    assert.equal(cursors.kinetaios.lastTs, AT_ELEVEN);
    const afterLate = new Map(
      readQueue(queuePath)
        .filter((row) => row.source === "kinetaios")
        .map((row) => [row.hour_start, row]),
    );
    assert.equal(afterLate.get("2026-12-01T11:00:00.000Z").total_tokens, 352);
    assert.equal(afterLate.get("2026-12-01T11:00:00.000Z").input_tokens, 310);

    // A later row moves the watermark and lands in a new bucket.
    const append = new DatabaseSync(dbPath);
    append
      .prepare(
        "INSERT INTO cost_log (id, conv_id, engine, amount, tokens_in, tokens_out, ts) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run("row-3", "conv-1", "direct", 0.04, 500, 50, AT_TWELVE);
    append.close();

    const fourth = await parseKinetaiosIncremental({ dbPath, cursors, queuePath });
    assert.equal(fourth.eventsAggregated, 1);
    assert.equal(cursors.kinetaios.lastTs, AT_TWELVE);
    const noon = new Map(
      readQueue(queuePath)
        .filter((row) => row.source === "kinetaios")
        .map((row) => [row.hour_start, row]),
    ).get("2026-12-01T12:00:00.000Z");
    assert.ok(noon);
    assert.equal(noon.input_tokens, 500);
    assert.equal(noon.output_tokens, 50);
    assert.ok(Math.abs(noon.total_cost_usd - 0.04) < 1e-9);
  });
});

test("KinetAios attributes rows to conversations.cwd as a project bucket", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const repo = path.join(dir, "work", "demo-repo");
    fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".git", "config"),
      '[remote "origin"]\n\turl = https://github.com/acme/demo-repo.git\n',
      "utf8",
    );

    const dbPath = path.join(dir, "history.db");
    const store = createKinetaiosDb(dbPath);
    store.addConversation("conv-1", "glm-5.3", repo);
    store.addCostRow({
      id: "row-1",
      convId: "conv-1",
      amount: 0.02,
      tokensIn: 100,
      tokensOut: 20,
      ts: AT_TEN,
    });
    store.close();

    const queuePath = path.join(dir, "queue.jsonl");
    const projectQueuePath = path.join(dir, "project.queue.jsonl");
    const cursors = {};
    const parsed = await parseKinetaiosIncremental({ dbPath, cursors, queuePath, projectQueuePath });
    assert.equal(parsed.eventsAggregated, 1);

    const projectRows = readQueue(projectQueuePath);
    assert.equal(projectRows.length, 1);
    // The local project queue keeps the full owner/repo identity; only the
    // wire rows are collapsed to the basename.
    assert.equal(projectRows[0].project_key, "acme/demo-repo");
    assert.equal(projectRows[0].source, "kinetaios");
    assert.equal(projectRows[0].total_tokens, 120);
    assert.ok(Math.abs(projectRows[0].total_cost_usd - 0.02) < 1e-9);
  });
});

test("KinetAios returns zeros when the database or cost_log table is absent", { skip: !DatabaseSync }, async () => {
  await withTempDir(async (dir) => {
    const missingDb = path.join(dir, "not-installed", "history.db");
    assert.deepEqual(readKinetaiosUsageRows(missingDb, 0), []);
    const missingQueue = path.join(dir, "missing-queue.jsonl");
    const missingCursors = {};
    const zero = await parseKinetaiosIncremental({
      dbPath: missingDb,
      cursors: missingCursors,
      queuePath: missingQueue,
    });
    assert.deepEqual(zero, { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 });
    assert.equal(fs.existsSync(missingQueue), false);
    assert.deepEqual(missingCursors.kinetaios.seenIds, []);
    assert.equal(missingCursors.kinetaios.lastTs, 0);

    // Older install whose cost_log table was never created.
    const legacyDb = path.join(dir, "legacy.db");
    const legacy = new DatabaseSync(legacyDb);
    legacy.exec("CREATE TABLE conversations (id TEXT PRIMARY KEY, model TEXT, cwd TEXT)");
    legacy.close();
    assert.deepEqual(readKinetaiosUsageRows(legacyDb, 0), []);
    const legacyZero = await parseKinetaiosIncremental({
      dbPath: legacyDb,
      cursors: {},
      queuePath: path.join(dir, "legacy-queue.jsonl"),
    });
    assert.deepEqual(legacyZero, { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 });
  });
});
