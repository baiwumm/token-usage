"use strict";

const fs = require("node:fs/promises");
const fssync = require("node:fs");
const path = require("node:path");

const { physicalJsonlRecords } = require("../lib/jsonl-lines");
const { toUtcHalfHourStart } = require("./shared");

const DEFAULT_MAX_RECORD_BYTES = 32 * 1024 * 1024;
const MAX_SEEN_IDS = 10_000;

function createJsonlSourceParser({
  source,
  cursorKey,
  discoverFiles,
  extractRecord,
  maxRecordBytes = DEFAULT_MAX_RECORD_BYTES,
  deps,
}) {
  const {
    ensureDir,
    normalizeHourlyState,
    getHourlyBucket,
    addTotals,
    bucketKey,
    enqueueTouchedBuckets,
  } = deps;

  return async function parseJsonlSource({
    files,
    cursors,
    queuePath,
    onProgress,
  } = {}) {
    await ensureDir(path.dirname(queuePath));
    const state =
      cursors?.[cursorKey] && typeof cursors[cursorKey] === "object"
        ? cursors[cursorKey]
        : {};
    const fileOffsets =
      state.fileOffsets && typeof state.fileOffsets === "object"
        ? { ...state.fileOffsets }
        : {};
    const seenIds = new Set(Array.isArray(state.seenIds) ? state.seenIds : []);
    const hourlyState = normalizeHourlyState(cursors?.hourly);
    const touchedBuckets = new Set();
    const sourceFiles = Array.isArray(files)
      ? files
      : await discoverFiles(process.env);
    let recordsProcessed = 0;
    let eventsAggregated = 0;

    for (let fileIndex = 0; fileIndex < sourceFiles.length; fileIndex += 1) {
      const filePath = sourceFiles[fileIndex];
      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch {
        continue;
      }
      const previous = fileOffsets[filePath] || {};
      const previousSize = Number(previous.size) || 0;
      const inodeChanged =
        typeof previous.ino === "number" && previous.ino !== stat.ino;
      const startOffset =
        stat.size < previousSize || inodeChanged ? 0 : previousSize;
      if (stat.size <= startOffset) continue;

      const stream = fssync.createReadStream(filePath, { start: startOffset });
      let scannedBytes = startOffset;
      let committedBytes = startOffset;
      for await (const record of physicalJsonlRecords(stream, {
        invalidUtf8: "record",
        maxRecordBytes,
      })) {
        scannedBytes += record.physicalBytes;
        if (record.terminated) committedBytes = scannedBytes;
        if (!record.utf8Valid || record.oversized) continue;
        const line = record.line;
        if (!line || !line.trim()) continue;
        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          continue;
        }
        const extracted = extractRecord(entry, filePath);
        if (!extracted?.id) continue;
        recordsProcessed += 1;
        if (seenIds.has(extracted.id)) continue;
        const bucketStart = toUtcHalfHourStart(extracted.timestamp);
        if (!bucketStart) continue;
        const model = extracted.model || "unknown";
        addTotals(
          getHourlyBucket(hourlyState, source, model, bucketStart).totals,
          extracted.totals,
        );
        touchedBuckets.add(bucketKey(source, model, bucketStart));
        seenIds.add(extracted.id);
        eventsAggregated += 1;
      }
      fileOffsets[filePath] = {
        size: committedBytes,
        mtimeMs: stat.mtimeMs,
        ino: stat.ino,
      };
      if (typeof onProgress === "function") {
        onProgress({
          index: fileIndex + 1,
          total: sourceFiles.length,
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
    cursors[cursorKey] = {
      ...state,
      fileOffsets,
      seenIds: cappedSeen,
      updatedAt,
    };

    return { recordsProcessed, eventsAggregated, bucketsQueued };
  };
}

module.exports = {
  createJsonlSourceParser,
  DEFAULT_MAX_RECORD_BYTES,
  MAX_SEEN_IDS,
};
