"use strict";

const fs = require("node:fs/promises");
const fssync = require("node:fs");
const path = require("node:path");

const { physicalJsonlRecords } = require("../lib/jsonl-lines");
const { createHashedReadStream, hashFileWithPrefix } = require("../lib/file-hash");
const {
  applySnapshotDiff,
  buildSourceBuckets,
  createSnapshotRecord,
  pruneMissingFileSnapshots,
  resetSourceBuckets,
} = require("./bucket-snapshot");
const { toUtcHalfHourStart } = require("./shared");

const DEFAULT_MAX_RECORD_BYTES = 32 * 1024 * 1024;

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
    initTotals,
    normalizeHourlyState,
    getHourlyBucket,
    addTotals,
    subtractTotals,
    parseBucketKey,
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
    const hourlyState = normalizeHourlyState(
      structuredClone(cursors?.hourly || {}),
    );
    const touchedBuckets = new Set();
    const sourceFiles = Array.isArray(files)
      ? files
      : await discoverFiles(process.env);
    const activeFiles = new Set(sourceFiles);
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
        source,
        hourlyState,
        touchedBuckets,
        parseBucketKey,
        subtractTotals,
      });
      for (const key of Object.keys(fileOffsets)) delete fileOffsets[key];
    }
    let recordsProcessed = 0;
    let eventsAggregated = 0;

    for (let fileIndex = 0; fileIndex < sourceFiles.length; fileIndex += 1) {
      const filePath = sourceFiles[fileIndex];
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
      const previous = fileOffsets[filePath] || {};
      const unchanged =
        previous?.records &&
        previous.ino === stat.ino &&
        previous.size === stat.size &&
        previous.fileSize === stat.size &&
        previous.ctimeMs === stat.ctimeMs &&
        previous.mtimeMs === stat.mtimeMs;
      if (unchanged) continue;
      ensurePreviousSourceBuckets();
      changed = true;
      let append =
        previous?.records &&
        previous.ino === stat.ino &&
        previous.fileSize === previous.size &&
        stat.size > previous.size;
      let contentHash;
      if (append) {
        const hashes = await hashFileWithPrefix(filePath, previous.size);
        append = hashes.prefixHash === previous.contentHash;
        if (append) contentHash = hashes.fullHash;
      }
      const startOffset = append ? previous.size : 0;
      const nextRecords = append
        ? { ...previous.records }
        : {};
      const nextBucketKeys =
        append && Array.isArray(previous.bucketKeys)
          ? [...previous.bucketKeys]
          : [];
      const nextBucketIndexes = new Map(
        nextBucketKeys.map((key, index) => [key, index]),
      );
      if (stat.size === 0 && !append) {
        contentHash = (await hashFileWithPrefix(filePath, 0)).fullHash;
        fileOffsets[filePath] = {
          size: 0,
          fileSize: 0,
          mtimeMs: stat.mtimeMs,
          ctimeMs: stat.ctimeMs,
          ino: stat.ino,
          contentHash,
          records: {},
          bucketKeys: nextBucketKeys,
        };
        continue;
      }

      const hashed = append
        ? null
        : createHashedReadStream(filePath);
      const stream = append
        ? fssync.createReadStream(filePath, { start: startOffset })
        : hashed.stream;
      let scannedBytes = startOffset;
      let committedBytes = startOffset;
      for await (const record of physicalJsonlRecords(stream, {
        invalidUtf8: "record",
        maxRecordBytes,
      })) {
        scannedBytes += record.physicalBytes;
        if (!record.utf8Valid || record.oversized) {
          if (record.terminated) {
            throw new Error(`Invalid or oversized JSONL record: ${filePath}`);
          }
          continue;
        }
        const line = record.line;
        if (!line || !line.trim()) {
          if (record.terminated) committedBytes = scannedBytes;
          continue;
        }
        let entry;
        try {
          entry = JSON.parse(line);
        } catch (error) {
          if (record.terminated) {
            throw new Error(`Invalid JSONL record: ${filePath}`, { cause: error });
          }
          continue;
        }
        committedBytes = scannedBytes;
        const extracted = extractRecord(entry, filePath);
        if (!extracted?.id) continue;
        recordsProcessed += 1;
        const bucketStart = toUtcHalfHourStart(extracted.timestamp);
        if (!bucketStart) continue;
        const model = extracted.model || "unknown";
        Object.defineProperty(nextRecords, extracted.id, {
          value: createSnapshotRecord(
            bucketKey(source, model, bucketStart),
            extracted.totals,
            nextBucketKeys,
            nextBucketIndexes,
          ),
          enumerable: true,
          configurable: true,
          writable: true,
        });
        eventsAggregated += 1;
      }
      if (!append) contentHash = hashed.digest();
      fileOffsets[filePath] = {
        size: committedBytes,
        fileSize: stat.size,
        mtimeMs: stat.mtimeMs,
        ctimeMs: stat.ctimeMs,
        ino: stat.ino,
        contentHash,
        records: nextRecords,
        bucketKeys: nextBucketKeys,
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
    cursors[cursorKey] = {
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
  createJsonlSourceParser,
  DEFAULT_MAX_RECORD_BYTES,
};
