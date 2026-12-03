"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const { toNonNegativeInt, toUtcHalfHourStart } = require("./shared");

const AMP_SOURCE = "amp";
const AMP_CURSOR_KEY = "amp";
const MAX_THREAD_BYTES = 32 * 1024 * 1024;
const MAX_SEEN_IDS = 10_000;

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
    const seenIds = new Set(Array.isArray(state.seenIds) ? state.seenIds : []);
    const hourlyState = normalizeHourlyState(cursors?.hourly);
    const touchedBuckets = new Set();
    const threadFiles = Array.isArray(files)
      ? files
      : await resolveAmpThreadFiles(process.env);
    let recordsProcessed = 0;
    let eventsAggregated = 0;

    for (let fileIndex = 0; fileIndex < threadFiles.length; fileIndex += 1) {
      const filePath = threadFiles[fileIndex];
      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch {
        continue;
      }
      const previous = fileOffsets[filePath] || {};
      if (
        previous.size === stat.size &&
        previous.mtimeMs === stat.mtimeMs &&
        typeof previous.ino === "number" &&
        previous.ino === stat.ino
      ) {
        continue;
      }
      if (stat.size > MAX_THREAD_BYTES) continue;
      let thread;
      try {
        thread = JSON.parse(await fs.readFile(filePath, "utf8"));
      } catch {
        continue;
      }
      fileOffsets[filePath] = {
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        ino: stat.ino,
      };
      for (const record of extractAmpThread(thread)) {
        recordsProcessed += 1;
        if (seenIds.has(record.id)) continue;
        const bucketStart = toUtcHalfHourStart(record.timestamp);
        if (!bucketStart) continue;
        addTotals(
          getHourlyBucket(hourlyState, AMP_SOURCE, record.model, bucketStart)
            .totals,
          record.totals,
        );
        touchedBuckets.add(bucketKey(AMP_SOURCE, record.model, bucketStart));
        seenIds.add(record.id);
        eventsAggregated += 1;
      }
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

    const seen = Array.from(seenIds);
    const cappedSeen =
      seen.length > MAX_SEEN_IDS ? seen.slice(-MAX_SEEN_IDS) : seen;
    const bucketsQueued = await enqueueTouchedBuckets({
      queuePath,
      hourlyState,
      touchedBuckets,
    });
    const updatedAt = new Date().toISOString();
    if (bucketsQueued > 0) hourlyState.updatedAt = updatedAt;
    cursors.hourly = hourlyState;
    cursors[AMP_CURSOR_KEY] = {
      ...state,
      fileOffsets,
      seenIds: cappedSeen,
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
