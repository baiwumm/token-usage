"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const {
  applySnapshotDiff,
  buildSourceBuckets,
  createSnapshotRecord,
  pruneMissingFileSnapshots,
  resetSourceBuckets,
} = require("./bucket-snapshot");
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
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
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
    initTotals,
    normalizeHourlyState,
    getHourlyBucket,
    addTotals,
    subtractTotals,
    parseBucketKey,
    bucketKey,
    enqueueTouchedBuckets,
  } = deps;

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
    const hourlyState = normalizeHourlyState(
      structuredClone(cursors?.hourly || {}),
    );
    const touchedBuckets = new Set();
    const threadFiles = Array.isArray(files)
      ? files
      : await resolveAmpThreadFiles(process.env);
    const activeFiles = new Set(threadFiles);
    const legacyState =
      state.version !== 3 ||
      Array.isArray(state.seenIds) ||
      Object.values(fileOffsets).some(
        (entry) =>
          !entry ||
          typeof entry !== "object" ||
          !entry.records ||
          typeof entry.contentHash !== "string" ||
          !Array.isArray(entry.bucketKeys),
      );
    let previousSourceBuckets =
      state.sourceBuckets &&
      typeof state.sourceBuckets === "object" &&
      !Array.isArray(state.sourceBuckets)
        ? state.sourceBuckets
        : null;
    let changed = legacyState;
    const ensurePreviousSourceBuckets = () => {
      if (previousSourceBuckets) return;
      previousSourceBuckets = buildSourceBuckets(state.fileOffsets || fileOffsets, {
        addTotals,
        initTotals,
      });
    };
    if (legacyState) {
      previousSourceBuckets = {};
      resetSourceBuckets({
        source: AMP_SOURCE,
        hourlyState,
        touchedBuckets,
        parseBucketKey,
        subtractTotals,
      });
      for (const key of Object.keys(fileOffsets)) delete fileOffsets[key];
    }
    let recordsProcessed = 0;
    let eventsAggregated = 0;

    for (let fileIndex = 0; fileIndex < threadFiles.length; fileIndex += 1) {
      const filePath = threadFiles[fileIndex];
      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch (error) {
        if (error?.code === "ENOENT") {
          if (fileOffsets[filePath]) {
            ensurePreviousSourceBuckets();
            changed = true;
          }
          delete fileOffsets[filePath];
          continue;
        }
        throw error;
      }
      const previous = fileOffsets[filePath];
      if (
        previous?.records &&
        previous.size === stat.size &&
        previous.fileSize === stat.size &&
        previous.mtimeMs === stat.mtimeMs &&
        previous.ctimeMs === stat.ctimeMs &&
        typeof previous.ino === "number" &&
        previous.ino === stat.ino
      ) {
        continue;
      }
      if (stat.size > MAX_THREAD_BYTES) continue;
      const content = await fs.readFile(filePath);
      if (content.length > MAX_THREAD_BYTES) continue;
      const contentHash = crypto.createHash("sha256").update(content).digest("hex");
      let thread;
      try {
        thread = JSON.parse(content.toString("utf8"));
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new Error(`Invalid Amp thread JSON: ${filePath}`, {
            cause: error,
          });
        }
        throw error;
      }
      ensurePreviousSourceBuckets();
      changed = true;
      const records = extractAmpThread(thread);
      const uniqueRecords = new Map();
      for (const record of records) {
        uniqueRecords.set(record.id, record);
      }
      const recordsById = {};
      const bucketKeys = [];
      const bucketIndexes = new Map();
      for (const record of uniqueRecords.values()) {
        const bucketStart = toUtcHalfHourStart(record.timestamp);
        if (!bucketStart) continue;
        Object.defineProperty(recordsById, record.id, {
          value: createSnapshotRecord(
            bucketKey(AMP_SOURCE, record.model, bucketStart),
            record.totals,
            bucketKeys,
            bucketIndexes,
          ),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      fileOffsets[filePath] = {
        size: stat.size,
        fileSize: stat.size,
        mtimeMs: stat.mtimeMs,
        ctimeMs: stat.ctimeMs,
        ino: stat.ino,
        contentHash,
        records: recordsById,
        bucketKeys,
      };
      recordsProcessed += records.length;
      eventsAggregated += uniqueRecords.size;
      if (typeof onProgress === "function") {
        onProgress({
          index: fileIndex + 1,
          total: threadFiles.length,
          recordsProcessed,
          eventsAggregated,
          bucketsQueued: touchedBuckets.size,
        });
      }
    }

    if (pruneMissingFileSnapshots(fileOffsets, activeFiles)) {
      ensurePreviousSourceBuckets();
      changed = true;
    }
    if (!changed) {
      return {
        recordsProcessed,
        eventsAggregated,
        bucketsQueued: 0,
        cursorUnchanged: true,
      };
    }
    const nextSourceBuckets = buildSourceBuckets(fileOffsets, {
      addTotals,
      initTotals,
    });
    applySnapshotDiff({
      previous: previousSourceBuckets,
      next: nextSourceBuckets,
      hourlyState,
      touchedBuckets,
      parseBucketKey,
      getHourlyBucket,
      subtractTotals,
      addTotals,
    });
    const bucketsQueued = await enqueueTouchedBuckets({
      queuePath,
      hourlyState,
      touchedBuckets,
    });
    const updatedAt = new Date().toISOString();
    if (bucketsQueued > 0) hourlyState.updatedAt = updatedAt;
    cursors.hourly = hourlyState;
    const nextState = { ...state };
    delete nextState.seenIds;
    cursors[AMP_CURSOR_KEY] = {
      ...nextState,
      version: 3,
      fileOffsets,
      sourceBuckets: nextSourceBuckets,
      updatedAt,
    };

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
