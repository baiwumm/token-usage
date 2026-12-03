"use strict";

const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { readSqliteJsonRows } = require("../lib/sqlite-reader");
const { toNonNegativeInt, toUtcHalfHourStart } = require("./shared");

const WARP_SOURCE = "warp";
const WARP_CURSOR_KEY = "warp";
const MAX_OBSERVATIONS = 10_000;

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

  return candidates.filter((candidate) => fssync.existsSync(candidate));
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
    ...sqliteOptions,
  };
  let rows = readSqliteJsonRows(
    dbPath,
    "SELECT * FROM agent_conversations",
    options,
  )
    .map(normalizeWarpRow)
    .filter(Boolean);
  if (rows.length > 0) return rows;

  rows = readSqliteJsonRows(dbPath, "SELECT * FROM ai_queries", options)
    .map(normalizeWarpRow)
    .filter(Boolean);

  return rows;
}

function createWarpParser(deps) {
  const {
    ensureDir,
    normalizeHourlyState,
    getHourlyBucket,
    addTotals,
    subtractTotals,
    bucketKey,
    totalsKey,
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
    const observations =
      state.observations && typeof state.observations === "object"
        ? { ...state.observations }
        : {};
    const hourlyState = normalizeHourlyState(cursors?.hourly);
    const touchedBuckets = new Set();
    const paths = Array.isArray(dbPaths)
      ? dbPaths
      : resolveWarpDbPaths(process.env);
    let recordsProcessed = 0;
    let eventsAggregated = 0;

    for (let index = 0; index < paths.length; index += 1) {
      const dbPath = paths[index];
      if (!dbPath || !fssync.existsSync(dbPath)) continue;
      const rows = readWarpUsageRows(dbPath, sqliteOptions);
      for (const row of rows) {
        recordsProcessed += 1;
        const bucketStart = toUtcHalfHourStart(row.timestamp);
        if (!bucketStart) continue;
        const previous = observations[row.id];
        if (
          previous &&
          previous.bucketStart === bucketStart &&
          previous.model === row.model &&
          totalsKey(previous.totals) === totalsKey(row.totals)
        ) {
          continue;
        }
        if (previous) {
          subtractTotals(
            getHourlyBucket(
              hourlyState,
              WARP_SOURCE,
              previous.model,
              previous.bucketStart,
            ).totals,
            previous.totals,
          );
          touchedBuckets.add(
            bucketKey(WARP_SOURCE, previous.model, previous.bucketStart),
          );
        }
        addTotals(
          getHourlyBucket(hourlyState, WARP_SOURCE, row.model, bucketStart)
            .totals,
          row.totals,
        );
        touchedBuckets.add(bucketKey(WARP_SOURCE, row.model, bucketStart));
        observations[row.id] = { ...row, bucketStart };
        eventsAggregated += 1;
      }
      if (typeof onProgress === "function") {
        onProgress({
          index: index + 1,
          total: paths.length,
          recordsProcessed,
          eventsAggregated,
          bucketsQueued: touchedBuckets.size,
        });
      }
    }

    const observationEntries = Object.entries(observations);
    const cappedObservations =
      observationEntries.length > MAX_OBSERVATIONS
        ? Object.fromEntries(observationEntries.slice(-MAX_OBSERVATIONS))
        : observations;
    const bucketsQueued = await enqueueTouchedBuckets({
      queuePath,
      hourlyState,
      touchedBuckets,
    });
    const updatedAt = new Date().toISOString();
    if (bucketsQueued > 0) hourlyState.updatedAt = updatedAt;
    cursors.hourly = hourlyState;
    cursors[WARP_CURSOR_KEY] = {
      ...state,
      observations: cappedObservations,
      updatedAt,
    };

    return { recordsProcessed, eventsAggregated, bucketsQueued };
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
