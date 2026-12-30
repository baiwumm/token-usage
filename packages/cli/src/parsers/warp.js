"use strict";

const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { readSqliteJsonRows } = require("../lib/sqlite-reader");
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
  const readRows = (sql) => {
    try {
      return readSqliteJsonRows(dbPath, sql, options)
        .map(normalizeWarpRow)
        .filter(Boolean);
    } catch (err) {
      const messages = [
        err?.message,
        err?.cliError?.message,
        err?.nodeSqliteError?.message,
      ];
      if (messages.some((message) => /no such table/i.test(message || ""))) return [];
      throw err;
    }
  };
  const rows = readRows("SELECT * FROM agent_conversations");
  if (rows.length > 0) return rows;
  return readRows("SELECT * FROM ai_queries");
}

function createWarpParser(deps) {
  const {
    ensureDir,
    normalizeHourlyState,
    getHourlyBucket,
    addTotals,
    subtractTotals,
    parseBucketKey,
    totalsKey,
    enqueueTouchedBuckets,
  } = deps;

  function buildSnapshot(rowsById) {
    const snapshotState = normalizeHourlyState(null);
    for (const row of rowsById.values()) {
      const bucketStart = toUtcHalfHourStart(row.timestamp);
      if (!bucketStart) continue;
      addTotals(
        getHourlyBucket(snapshotState, WARP_SOURCE, row.model, bucketStart).totals,
        row.totals,
      );
    }
    return Object.fromEntries(
      Object.entries(snapshotState.buckets).map(([key, bucket]) => [key, bucket.totals]),
    );
  }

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
    const previousSnapshot =
      state.snapshot && typeof state.snapshot === "object" ? state.snapshot : null;
    const previousPaths = Array.isArray(state.paths) ? state.paths : [];
    const hasLegacyObservations =
      state.observations && typeof state.observations === "object";
    const hourlyState = normalizeHourlyState(cursors?.hourly);
    const touchedBuckets = new Set();
    const paths = Array.isArray(dbPaths)
      ? dbPaths
      : resolveWarpDbPaths(process.env);
    const requestedPaths = new Set(paths.filter(Boolean));
    let recordsProcessed = 0;
    let eventsAggregated = 0;

    if (
      previousPaths.some(
        (dbPath) => requestedPaths.has(dbPath) && !fssync.existsSync(dbPath),
      )
    ) {
      return { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
    }
    if (
      !previousSnapshot &&
      hasLegacyObservations &&
      !paths.some((dbPath) => dbPath && fssync.existsSync(dbPath))
    ) {
      return { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
    }

    const rowsById = new Map();
    try {
      for (const dbPath of paths) {
        if (!dbPath || !fssync.existsSync(dbPath)) continue;
        const rows = readWarpUsageRows(dbPath, {
          ...sqliteOptions,
          throwOnReadFailure: true,
        });
        for (const row of rows) {
          recordsProcessed += 1;
          rowsById.set(row.id, row);
        }
      }
    } catch {
      // A partial read must not be mistaken for an authoritative empty snapshot.
      return { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
    }

    const nextSnapshot = buildSnapshot(rowsById);
    if (!previousSnapshot) {
      // Legacy cursors stored a capped per-observation map. Rebuild the warp
      // contribution once from the current databases, then diff bucket snapshots.
      for (const [key, bucket] of Object.entries(hourlyState.buckets)) {
        const parsed = parseBucketKey(key);
        if (parsed.source !== WARP_SOURCE) continue;
        subtractTotals(bucket.totals, bucket.totals);
        touchedBuckets.add(key);
      }
      for (const [key, totals] of Object.entries(nextSnapshot)) {
        const parsed = parseBucketKey(key);
        if (!parsed.hourStart) continue;
        addTotals(
          getHourlyBucket(hourlyState, WARP_SOURCE, parsed.model, parsed.hourStart)
            .totals,
          totals,
        );
        touchedBuckets.add(key);
      }
    } else {
      const keys = new Set([
        ...Object.keys(previousSnapshot),
        ...Object.keys(nextSnapshot),
      ]);
      for (const key of keys) {
        const previous = previousSnapshot[key];
        const next = nextSnapshot[key];
        if (previous && next && totalsKey(previous) === totalsKey(next)) continue;
        const parsed = parseBucketKey(key);
        if (!parsed.hourStart) continue;
        if (previous) {
          subtractTotals(
            getHourlyBucket(
              hourlyState,
              WARP_SOURCE,
              parsed.model,
              parsed.hourStart,
            ).totals,
            previous,
          );
        }
        if (next) {
          addTotals(
            getHourlyBucket(hourlyState, WARP_SOURCE, parsed.model, parsed.hourStart)
              .totals,
            next,
          );
        }
        touchedBuckets.add(key);
      }
    }
    if (touchedBuckets.size > 0) eventsAggregated = rowsById.size;

    if (typeof onProgress === "function") {
      onProgress({
        index: paths.length,
        total: paths.length,
        recordsProcessed,
        eventsAggregated,
        bucketsQueued: touchedBuckets.size,
      });
    }

    const bucketsQueued = await enqueueTouchedBuckets({
      queuePath,
      hourlyState,
      touchedBuckets,
    });
    const updatedAt = new Date().toISOString();
    if (bucketsQueued > 0) hourlyState.updatedAt = updatedAt;
    cursors.hourly = hourlyState;
    const nextCursor = {
      ...state,
      snapshot: nextSnapshot,
      paths: paths.filter((dbPath) => dbPath && fssync.existsSync(dbPath)),
      updatedAt,
    };
    delete nextCursor.observations;
    cursors[WARP_CURSOR_KEY] = nextCursor;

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
