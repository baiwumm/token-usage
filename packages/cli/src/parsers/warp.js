"use strict";

const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { readSqliteJsonRows } = require("../lib/sqlite-reader");
const {
  addSnapshotRecord,
  applySnapshotDiff,
  resetSourceBuckets,
} = require("./bucket-snapshot");
const { toNonNegativeInt, toUtcHalfHourStart } = require("./shared");

const WARP_SOURCE = "warp";
const WARP_CURSOR_KEY = "warp";

function resolveWarpDbPaths(env = process.env) {
  const explicit =
    typeof env.WARP_DB_PATH === "string" ? env.WARP_DB_PATH.trim() : "";
  if (explicit) return [path.resolve(explicit)];

  const home = os.homedir();
  const candidates =
    process.platform === "darwin"
      ? [
          path.join(
            home,
            "Library",
            "Group Containers",
            "2BBY89MBSN.dev.warp",
            "Library",
            "Application Support",
            "dev.warp.Warp-Stable",
            "warp.sqlite",
          ),
          path.join(
            home,
            "Library",
            "Group Containers",
            "2BBY89MBSN.dev.warp",
            "Library",
            "Application Support",
            "dev.warp.Warp-Preview",
            "warp.sqlite",
          ),
        ]
      : process.platform === "win32"
        ? [
            path.join(
              env.APPDATA || path.join(home, "AppData", "Roaming"),
              "Warp",
              "Warp",
              "data",
              "warp.sqlite",
            ),
            path.join(
              env.LOCALAPPDATA || path.join(home, "AppData", "Local"),
              "Warp",
              "Warp",
              "data",
              "warp.sqlite",
            ),
          ]
        : [
            path.join(home, ".local", "state", "warp-terminal", "warp.sqlite"),
            path.join(home, ".config", "warp", "warp.sqlite"),
          ];

  return candidates;
}

function parseJsonObject(value) {
  if (value && typeof value === "object") return value;
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);

    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function warpUsageToTotals(row = {}) {
  const candidates = [
    row.total_charged_usage,
    row.usage,
    row.token_usage,
    row.total_usage,
    row.usage_metadata,
  ]
    .map(parseJsonObject)
    .filter(Boolean);
  const source = candidates[0] || row;
  const input = toNonNegativeInt(
    source.input_tokens ??
      source.inputTokens ??
      source.prompt_tokens ??
      source.promptTokens,
  );
  const output = toNonNegativeInt(
    source.output_tokens ??
      source.outputTokens ??
      source.completion_tokens ??
      source.completionTokens,
  );
  const cacheRead = toNonNegativeInt(
    source.cached_input_tokens ??
      source.cacheReadInputTokens ??
      source.cache_read_input_tokens,
  );
  const cacheWrite = toNonNegativeInt(
    source.cache_creation_input_tokens ??
      source.cacheCreationInputTokens ??
      source.cache_creation_input_tokens,
  );
  const total = input + output + cacheRead + cacheWrite;
  if (total === 0) return null;

  return {
    input_tokens: input,
    cached_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheWrite,
    output_tokens: output,
    reasoning_output_tokens: 0,
    total_tokens: total,
    billable_total_tokens: total,
    total_cost_usd: 0,
    conversation_count: 1,
  };
}

function normalizeWarpRow(row = {}) {
  const totals = warpUsageToTotals(row);
  if (!totals) return null;
  const timestamp =
    row.updated_at ||
    row.created_at ||
    row.last_updated_at ||
    row.timestamp ||
    row.started_at;
  const id = row.id || row.conversation_id || row.query_id;
  if (!timestamp || !id) return null;

  return {
    id: String(id),
    timestamp,
    model: row.model || row.model_id || row.selected_model || "unknown",
    totals,
  };
}

function readWarpUsageRows(dbPath, sqliteOptions = {}) {
  const options = {
    label: "Warp",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15_000,
    throwOnReadFailure: true,
    ...sqliteOptions,
  };
  let rows;
  let agentTableExists = false;
  try {
    rows = readSqliteJsonRows(
      dbPath,
      "SELECT * FROM agent_conversations",
      options,
    )
      .map(normalizeWarpRow)
      .filter(Boolean);
    agentTableExists = true;
  } catch (error) {
    if (!/no such table/i.test(formatReadError(error))) throw error;
    rows = [];
  }
  if (rows.length > 0) return rows;

  try {
    rows = readSqliteJsonRows(dbPath, "SELECT * FROM ai_queries", options)
      .map(normalizeWarpRow)
      .filter(Boolean);
  } catch (error) {
    if (!/no such table/i.test(formatReadError(error))) throw error;
    if (agentTableExists) return [];
    throw new Error(`Warp database has no supported usage tables: ${dbPath}`, {
      cause: error,
    });
  }

  return rows;
}

function formatReadError(error) {
  return `${error?.message || ""} ${error?.cliError?.message || ""} ${error?.nodeSqliteError?.message || ""}`;
}

function createWarpParser(deps) {
  const {
    ensureDir,
    initTotals,
    normalizeHourlyState,
    getHourlyBucket,
    addTotals,
    subtractTotals,
    parseBucketKey,
    bucketKey,
    enqueueTouchedBuckets,
  } = deps;

  return async function parseWarpIncremental({
    dbPaths,
    cursors,
    queuePath,
    onProgress,
    sqliteOptions,
  } = {}) {
    await ensureDir(path.dirname(queuePath));
    const state =
      cursors?.[WARP_CURSOR_KEY] && typeof cursors[WARP_CURSOR_KEY] === "object"
        ? cursors[WARP_CURSOR_KEY]
        : {};
    const hourlyState = normalizeHourlyState(
      structuredClone(cursors?.hourly || {}),
    );
    const touchedBuckets = new Set();
    const paths = Array.isArray(dbPaths)
      ? dbPaths
      : resolveWarpDbPaths(process.env);
    const legacyState =
      state.version !== 2 ||
      (state.observations && typeof state.observations === "object");
    if (legacyState) {
      resetSourceBuckets({
        source: WARP_SOURCE,
        hourlyState,
        touchedBuckets,
        parseBucketKey,
        subtractTotals,
      });
    }
    const rowsById = new Map();
    const progress = [];
    let recordsProcessed = 0;

    for (let index = 0; index < paths.length; index += 1) {
      const dbPath = paths[index];
      if (!dbPath) continue;
      try {
        const stat = fssync.statSync(dbPath);
        if (!stat.isFile()) {
          throw new Error(`Warp database path is not a file: ${dbPath}`);
        }
      } catch (error) {
        if (error?.code === "ENOENT") continue;
        throw error;
      }
      const rows = readWarpUsageRows(dbPath, sqliteOptions);
      for (const row of rows) {
        recordsProcessed += 1;
        rowsById.set(row.id, row);
      }
      progress.push({
        index: index + 1,
        total: paths.length,
        recordsProcessed,
        eventsAggregated: rowsById.size,
      });
    }

    const nextBuckets = {};
    for (const row of rowsById.values()) {
      const bucketStart = toUtcHalfHourStart(row.timestamp);
      if (!bucketStart) continue;
      addSnapshotRecord(
        nextBuckets,
        bucketKey(WARP_SOURCE, row.model, bucketStart),
        row.totals,
        { addTotals, initTotals },
      );
    }
    applySnapshotDiff({
      previous: legacyState ? undefined : state.buckets,
      next: nextBuckets,
      hourlyState,
      touchedBuckets,
      parseBucketKey,
      getHourlyBucket,
      subtractTotals,
      addTotals,
    });
    if (typeof onProgress === "function") {
      for (const entry of progress) {
        onProgress({
          ...entry,
          eventsAggregated: rowsById.size,
          bucketsQueued: touchedBuckets.size,
        });
      }
    }

    const bucketsQueued = await enqueueTouchedBuckets({
      queuePath,
      hourlyState,
      touchedBuckets,
    });
    const updatedAt = new Date().toISOString();
    if (bucketsQueued > 0) hourlyState.updatedAt = updatedAt;
    cursors.hourly = hourlyState;
    const nextState = { ...state };
    delete nextState.observations;
    cursors[WARP_CURSOR_KEY] = {
      ...nextState,
      version: 2,
      buckets: nextBuckets,
      updatedAt,
    };

    return { recordsProcessed, eventsAggregated: rowsById.size, bucketsQueued };
  };
}

module.exports = {
  WARP_SOURCE,
  createWarpParser,
  normalizeWarpRow,
  readWarpUsageRows,
  resolveWarpDbPaths,
  warpUsageToTotals,
};
