const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readSqliteJsonRows } = require("./sqlite-reader");
const { parseOpencodeDbIncremental } = require("./rollout");

// ── PI-Desktop (`~/.pi-desktop/pi.sqlite`) ───────────────────────────────────
//
// PI-Desktop is an Electron desktop workspace separate from the `pi` CLI and
// keeps its own SQLite store:
//   ~/.pi-desktop/pi.sqlite
//     turns(id, session_id, model_id, input_tokens, output_tokens,
//           usage_json, started_at, ended_at)
//     sessions(id, project_id, ...) → projects(id, path, name)
//
// `turns.usage_json` may carry an `operations[]` list (one entry per model
// call); operations are folded per model and doubled with the turn rollup.
// Both the rollup and operations are cumulative while a turn runs, so entries
// are emitted as cumulative per-model snapshots and the shared OpenCode kernel
// turns consecutive snapshots into signed deltas (dedup + half-hour buckets +
// project attribution).

function resolvePiDesktopHome({ home = os.homedir(), env = process.env } = {}) {
  const override =
    (typeof env.TOKENUSAGE_PI_DESKTOP_HOME === "string" && env.TOKENUSAGE_PI_DESKTOP_HOME.trim()) ||
    (typeof env.PI_DESKTOP_HOME === "string" && env.PI_DESKTOP_HOME.trim()) ||
    "";
  if (override) {
    const expanded = override.startsWith("~")
      ? path.join(home, override.slice(1))
      : override;
    return path.resolve(expanded);
  }
  return path.join(home, ".pi-desktop");
}

function resolvePiDesktopDbPath({ home = os.homedir(), env = process.env } = {}) {
  const root = resolvePiDesktopHome({ home, env });
  if (/\.(sqlite|db)$/i.test(root)) return root;
  return path.join(root, "pi.sqlite");
}

function numField(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function coerceEpochMs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function parseJsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (_error) {
    return null;
  }
}

function totalsFromUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const delta = {
    input: numField(usage.inputTokens ?? usage.input_tokens),
    output: numField(usage.outputTokens ?? usage.output_tokens),
    cacheRead: numField(usage.cacheReadTokens ?? usage.cache_read_tokens),
    cacheWrite: numField(usage.cacheWriteTokens ?? usage.cache_write_tokens),
    reasoning: numField(usage.reasoningTokens ?? usage.reasoning_tokens),
  };
  const computed =
    delta.input + delta.output + delta.cacheRead + delta.cacheWrite + delta.reasoning;
  const reported = numField(usage.totalTokens ?? usage.total_tokens);
  const total = Math.max(computed, reported);
  if (total <= 0) return null;
  return { ...delta, total };
}

function addTotals(a, b) {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    reasoning: a.reasoning + b.reasoning,
    total: a.total + b.total,
  };
}

function readPiDesktopMessages(dbPath, sqliteOptions = {}) {
  if (!dbPath || !fssync.existsSync(dbPath)) return [];
  const readOptions = {
    label: "PI-Desktop",
    maxBuffer: 50 * 1024 * 1024,
    timeout: 30_000,
    readOnly: true,
    ...sqliteOptions,
  };
  const tableRows = readSqliteJsonRows(
    dbPath,
    "SELECT name AS name FROM sqlite_master WHERE type = 'table'",
    readOptions,
  );
  const tables = new Set(
    (Array.isArray(tableRows) ? tableRows : [])
      .map((row) => row && typeof row.name === "string" ? row.name : "")
      .filter(Boolean),
  );
  if (!tables.has("turns")) return [];

  const hasProjectJoin = tables.has("sessions") && tables.has("projects");
  const projectColumn = hasProjectJoin ? "p.path AS project_path" : "NULL AS project_path";
  const projectJoin = hasProjectJoin
    ? "LEFT JOIN sessions s ON s.id = t.session_id LEFT JOIN projects p ON p.id = s.project_id"
    : "";
  const rows = readSqliteJsonRows(
    dbPath,
    `SELECT
       t.id AS turn_id,
       t.session_id AS session_id,
       t.model_id AS model_id,
       t.usage_json AS usage_json,
       t.started_at AS started_at,
       t.ended_at AS ended_at,
       ${projectColumn}
     FROM turns t
     ${projectJoin}
     WHERE t.usage_json IS NOT NULL
     ORDER BY t.started_at ASC`,
    readOptions,
  );
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const entries = [];
  for (const row of rows) {
    const usage = parseJsonObject(row?.usage_json);
    if (!usage) continue;
    const turnId = typeof row?.turn_id === "string" ? row.turn_id.trim() : "";
    if (!turnId) continue;
    const sessionId = typeof row?.session_id === "string" && row.session_id.trim()
      ? row.session_id.trim()
      : turnId;
    const turnModel = typeof row?.model_id === "string" ? row.model_id.trim() : "";
    const projectPath = typeof row?.project_path === "string" ? row.project_path.trim() : "";
    const timestampMs = coerceEpochMs(row?.ended_at) ?? coerceEpochMs(row?.started_at);
    if (!timestampMs) continue;

    const perModel = new Map();
    const operations = Array.isArray(usage.operations) ? usage.operations : [];
    for (const rawOperation of operations) {
      const operation = parseJsonObject(rawOperation);
      if (!operation) continue;
      const totals = totalsFromUsage(operation);
      if (!totals) continue;
      const opModel =
        (typeof operation.modelId === "string" && operation.modelId.trim()) ||
        (typeof operation.model_id === "string" && operation.model_id.trim()) ||
        turnModel ||
        "unknown";
      const previous = perModel.get(opModel);
      perModel.set(opModel, previous ? addTotals(previous, totals) : totals);
    }
    if (perModel.size === 0) {
      const totals = totalsFromUsage(usage);
      if (totals) perModel.set(turnModel || "unknown", totals);
    }
    if (perModel.size === 0) continue;

    for (const [model, totals] of perModel) {
      const data = {
        role: "assistant",
        modelID: model,
        tokens: {
          input: totals.input,
          output: totals.output,
          reasoning: totals.reasoning,
          cache: { read: totals.cacheRead, write: totals.cacheWrite },
        },
        time: { created: timestampMs, completed: timestampMs },
      };
      if (projectPath) data.path = { cwd: projectPath };
      entries.push({
        id: `${turnId}|${model}`,
        sessionID: sessionId,
        data,
      });
    }
  }
  return entries;
}

async function parsePiDesktopIncremental({
  dbPath,
  cursors,
  queuePath,
  projectQueuePath,
  onProgress,
  home = os.homedir(),
  env = process.env,
  ...rest
}) {
  const resolvedPath = dbPath || resolvePiDesktopDbPath({ home, env });
  const dbMessages = readPiDesktopMessages(resolvedPath);
  if (dbMessages.length === 0) {
    return { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
  }
  const result = await parseOpencodeDbIncremental({
    dbMessages,
    dbPath: resolvedPath,
    cursors,
    queuePath,
    projectQueuePath,
    onProgress,
    source: "pi-desktop",
    cursorKey: "piDesktop",
    ...rest,
  });
  return {
    recordsProcessed: result.messagesProcessed || 0,
    eventsAggregated: result.eventsAggregated || 0,
    bucketsQueued: result.bucketsQueued || 0,
  };
}

module.exports = {
  resolvePiDesktopHome,
  resolvePiDesktopDbPath,
  readPiDesktopMessages,
  parsePiDesktopIncremental,
};
