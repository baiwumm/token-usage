"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const { toNonNegativeInt, toUtcHalfHourStart } = require("./shared");

const AMP_SOURCE = "amp";
const AMP_CURSOR_KEY = "amp";
const MAX_THREAD_BYTES = 32 * 1024 * 1024;

function resolveAmpRoots(env = process.env) {
  const explicit =
    typeof env.TOKENUSAGE_AMP_HOME === "string"
      ? env.TOKENUSAGE_AMP_HOME.trim()
      : "";
  const dataDir =
    typeof env.AMP_DATA_DIR === "string" ? env.AMP_DATA_DIR.trim() : "";
  const roots = explicit
    ? [explicit]
    : dataDir
      ? dataDir
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean)
      : process.platform === "darwin"
        ? [path.join(os.homedir(), "Library", "Application Support", "amp")]
        : [path.join(os.homedir(), ".local", "share", "amp")];

  return [...new Set(roots.map((root) => path.resolve(root)))];
}

async function walkThreads(directory, depth = 0) {
  if (depth > 10) return [];
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkThreads(fullPath, depth + 1)));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(fullPath);
    }
  }

  return files;
}

async function resolveAmpThreadFiles(env = process.env) {
  const files = [];
  for (const root of resolveAmpRoots(env)) {
    files.push(...(await walkThreads(path.join(root, "threads"))));
  }

  return [...new Set(files)].sort((a, b) => a.localeCompare(b));
}

function ampUsageToTotals(usage = {}) {
  const tokens =
    usage.tokens && typeof usage.tokens === "object" ? usage.tokens : usage;
  const input = toNonNegativeInt(
    tokens.input ??
      tokens.inputTokens ??
      tokens.promptTokens ??
      tokens.prompt_tokens,
  );
  const output = toNonNegativeInt(
    tokens.output ??
      tokens.outputTokens ??
      tokens.completionTokens ??
      tokens.completion_tokens,
  );
  const cacheRead = toNonNegativeInt(
    tokens.cacheRead ??
      tokens.cacheReadTokens ??
      tokens.cacheReadInputTokens ??
      tokens.cache_read_input_tokens,
  );
  const cacheWrite = toNonNegativeInt(
    tokens.cacheWrite ??
      tokens.cacheCreationInputTokens ??
      tokens.cache_creation_input_tokens,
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

function extractAmpThread(thread) {
  const records = [];
  const ledger = Array.isArray(thread?.usageLedger?.events)
    ? thread.usageLedger.events
    : [];
  for (let index = 0; index < ledger.length; index += 1) {
    const event = ledger[index];
    const totals = ampUsageToTotals(event);
    if (!totals) continue;
    const timestamp = event.timestamp || event.createdAt || event.time;
    const id =
      event.id ||
      event.messageId ||
      event.toMessageId ||
      `${thread?.id || "thread"}:ledger:${index}`;
    if (!timestamp) continue;
    records.push({
      id,
      timestamp,
      model: event.model || event.modelId || thread?.model || "unknown",
      totals,
    });
  }
  if (records.length > 0) return records;

  const messages = Array.isArray(thread?.messages) ? thread.messages : [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message?.role !== "assistant") continue;
    const totals = ampUsageToTotals(message.usage);
    if (!totals) continue;
    const timestamp =
      message.timestamp || message.createdAt || thread?.createdAt;
    const id = message.id || `${thread?.id || "thread"}:message:${index}`;
    if (!timestamp) continue;
    records.push({
      id,
      timestamp,
      model:
        message.model || message.usage?.model || thread?.model || "unknown",
      totals,
    });
  }

  return records;
}

function createAmpParser(deps) {
  const {
    ensureDir,
    normalizeHourlyState,
    getHourlyBucket,
    addTotals,
    subtractTotals,
    parseBucketKey,
    enqueueTouchedBuckets,
  } = deps;

  function buildFileBuckets(records) {
    const fileState = normalizeHourlyState(null);
    for (const record of records) {
      const bucketStart = toUtcHalfHourStart(record.timestamp);
      if (!bucketStart) continue;
      addTotals(
        getHourlyBucket(fileState, AMP_SOURCE, record.model, bucketStart).totals,
        record.totals,
      );
    }
    return Object.fromEntries(
      Object.entries(fileState.buckets).map(([key, bucket]) => [key, bucket.totals]),
    );
  }

  function applyFileBuckets(targetState, buckets, direction, touchedBuckets) {
    for (const [key, totals] of Object.entries(buckets || {})) {
      const parsed = parseBucketKey(key);
      if (!parsed.hourStart) continue;
      const target = getHourlyBucket(
        targetState,
        AMP_SOURCE,
        parsed.model,
        parsed.hourStart,
      ).totals;
      if (direction > 0) addTotals(target, totals);
      else subtractTotals(target, totals);
      touchedBuckets.add(key);
    }
  }

  return async function parseAmpIncremental({
    files,
    cursors,
    queuePath,
    onProgress,
  } = {}) {
    await ensureDir(path.dirname(queuePath));
    const state =
      cursors?.[AMP_CURSOR_KEY] && typeof cursors[AMP_CURSOR_KEY] === "object"
        ? cursors[AMP_CURSOR_KEY]
        : {};
    const fileOffsets =
      state.fileOffsets && typeof state.fileOffsets === "object"
        ? { ...state.fileOffsets }
        : {};
    const seenIds = new Set(Array.isArray(state.seenIds) ? state.seenIds : []);
    const hourlyState = normalizeHourlyState(cursors?.hourly);
    const touchedBuckets = new Set();
    const threadFiles = Array.isArray(files)
      ? files
      : await resolveAmpThreadFiles(process.env);
    let recordsProcessed = 0;
    let eventsAggregated = 0;
    const needsMigration =
      seenIds.size > 0 ||
      Object.values(fileOffsets).some(
        (entry) => !entry || typeof entry !== "object" || !entry.buckets,
      );
    const preparedFiles = [];
    const failedPaths = new Set();

    for (let fileIndex = 0; fileIndex < threadFiles.length; fileIndex += 1) {
      const filePath = threadFiles[fileIndex];
      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch {
        failedPaths.add(filePath);
        continue;
      }
      const previous = fileOffsets[filePath] || {};
      if (
        !needsMigration &&
        previous.size === stat.size &&
        previous.mtimeMs === stat.mtimeMs &&
        typeof previous.ino === "number" &&
        previous.ino === stat.ino &&
        previous.buckets &&
        typeof previous.buckets === "object"
      ) {
        continue;
      }
      if (stat.size > MAX_THREAD_BYTES) {
        failedPaths.add(filePath);
        continue;
      }
      let thread;
      try {
        thread = JSON.parse(await fs.readFile(filePath, "utf8"));
      } catch {
        failedPaths.add(filePath);
        continue;
      }
      preparedFiles.push({ filePath, stat, previous, thread, fileIndex });
    }

    const migrationBlocked =
      needsMigration &&
      (threadFiles.length === 0 ||
        threadFiles.some(
          (filePath) => fileOffsets[filePath] && failedPaths.has(filePath),
        ));

    if (migrationBlocked) {
      // Keep the legacy cursor untouched until every known source file can be
      // read; a partial rebuild would double-count the files that succeeded.
      return { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
    }

    if (needsMigration) {
      // Older cursors kept a capped global id set. Rebuild the amp contribution
      // from the authoritative thread files once, then keep per-file aggregates
      // so appends, edits and deletions reconcile without an unbounded id set.
      for (const [key, bucket] of Object.entries(hourlyState.buckets)) {
        const parsed = parseBucketKey(key);
        if (parsed.source !== AMP_SOURCE) continue;
        subtractTotals(bucket.totals, bucket.totals);
        touchedBuckets.add(key);
      }
      const currentPaths = new Set(threadFiles);
      for (const filePath of Object.keys(fileOffsets)) {
        if (!currentPaths.has(filePath)) delete fileOffsets[filePath];
      }
      for (const prepared of preparedFiles) {
        const records = extractAmpThread(prepared.thread);
        const buckets = buildFileBuckets(records);
        applyFileBuckets(hourlyState, buckets, 1, touchedBuckets);
        fileOffsets[prepared.filePath] = {
          size: prepared.stat.size,
          mtimeMs: prepared.stat.mtimeMs,
          ino: prepared.stat.ino,
          recordCount: records.length,
          buckets,
        };
        recordsProcessed += records.length;
        eventsAggregated += records.length;
        if (typeof onProgress === "function") {
          onProgress({
            index: prepared.fileIndex + 1,
            total: threadFiles.length,
            recordsProcessed,
            eventsAggregated,
            bucketsQueued: touchedBuckets.size,
          });
        }
      }
      seenIds.clear();
    } else {
      const currentPaths = new Set(threadFiles);
      for (const [filePath, previous] of Object.entries(fileOffsets)) {
        if (currentPaths.has(filePath)) continue;
        applyFileBuckets(hourlyState, previous.buckets, -1, touchedBuckets);
        delete fileOffsets[filePath];
      }
      for (const prepared of preparedFiles) {
        const records = extractAmpThread(prepared.thread);
        const buckets = buildFileBuckets(records);
        applyFileBuckets(hourlyState, prepared.previous.buckets, -1, touchedBuckets);
        applyFileBuckets(hourlyState, buckets, 1, touchedBuckets);
        fileOffsets[prepared.filePath] = {
          size: prepared.stat.size,
          mtimeMs: prepared.stat.mtimeMs,
          ino: prepared.stat.ino,
          recordCount: records.length,
          buckets,
        };
        recordsProcessed += records.length;
        eventsAggregated += Math.max(
          0,
          records.length - (prepared.previous.recordCount || 0),
        );
        if (typeof onProgress === "function") {
          onProgress({
            index: prepared.fileIndex + 1,
            total: threadFiles.length,
            recordsProcessed,
            eventsAggregated,
            bucketsQueued: touchedBuckets.size,
          });
        }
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
    const nextCursor = {
      ...state,
      fileOffsets,
      updatedAt,
    };
    if (seenIds.size > 0) nextCursor.seenIds = Array.from(seenIds);
    else delete nextCursor.seenIds;
    cursors[AMP_CURSOR_KEY] = nextCursor;

    return { recordsProcessed, eventsAggregated, bucketsQueued };
  };
}

module.exports = {
  AMP_SOURCE,
  ampUsageToTotals,
  createAmpParser,
  extractAmpThread,
  resolveAmpRoots,
  resolveAmpThreadFiles,
};
