"use strict";

const TOTAL_FIELDS = [
  "input_tokens",
  "cached_input_tokens",
  "cache_creation_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
  "billable_total_tokens",
  "total_cost_usd",
  "conversation_count",
  "credits",
  "priority_input_tokens",
  "priority_cached_input_tokens",
  "priority_cache_creation_input_tokens",
  "priority_output_tokens",
  "priority_reasoning_output_tokens",
];

function totalsEqual(left, right) {
  for (const field of TOTAL_FIELDS) {
    if (Number(left?.[field] || 0) !== Number(right?.[field] || 0)) return false;
  }

  return true;
}

function addSnapshotRecord(snapshot, key, totals, { addTotals, initTotals }) {
  let aggregate = snapshot[key];
  if (!aggregate || typeof aggregate !== "object") {
    aggregate = initTotals();
    snapshot[key] = aggregate;
  }
  addTotals(aggregate, totals);
}

function createSnapshotRecord(key, totals, bucketKeys, bucketIndexes) {
  let bucketIndex = bucketIndexes.get(key);
  if (bucketIndex === undefined) {
    bucketIndex = bucketKeys.length;
    bucketKeys.push(key);
    bucketIndexes.set(key, bucketIndex);
  }
  return [
    bucketIndex,
    TOTAL_FIELDS.map((field) => Number(totals?.[field] || 0)),
  ];
}

function buildSourceBuckets(
  fileOffsets,
  { addTotals, initTotals },
) {
  const buckets = {};
  const seenIds = new Set();
  for (const filePath of Object.keys(fileOffsets).sort()) {
    const records = fileOffsets[filePath]?.records;
    if (!records || typeof records !== "object") continue;
    const bucketKeys = Array.isArray(fileOffsets[filePath]?.bucketKeys)
      ? fileOffsets[filePath].bucketKeys
      : [];
    for (const [id, record] of Object.entries(records)) {
      let key;
      let totals;
      if (Array.isArray(record)) {
        key = bucketKeys[record[0]];
        const values = record[1];
        if (!Array.isArray(values)) continue;
        totals = Object.fromEntries(
          TOTAL_FIELDS.map((field, index) => [
            field,
            Number(values[index] || 0),
          ]),
        );
      } else {
        key = record?.key;
        totals = record?.totals;
      }
      if (!key || !totals || seenIds.has(id)) continue;
      seenIds.add(id);
      addSnapshotRecord(buckets, key, totals, {
        addTotals,
        initTotals,
      });
    }
  }
  return buckets;
}

function pruneMissingFileSnapshots(fileOffsets, activeFiles) {
  let removed = false;
  for (const filePath of Object.keys(fileOffsets)) {
    if (activeFiles.has(filePath)) continue;
    delete fileOffsets[filePath];
    removed = true;
  }
  return removed;
}

function applySnapshotDiff({
  previous,
  next,
  hourlyState,
  touchedBuckets,
  parseBucketKey,
  getHourlyBucket,
  subtractTotals,
  addTotals,
}) {
  const keys = new Set([
    ...Object.keys(previous || {}),
    ...Object.keys(next || {}),
  ]);
  for (const key of keys) {
    const oldTotals = previous?.[key];
    const newTotals = next?.[key];
    if (totalsEqual(oldTotals, newTotals)) continue;
    const parsed = parseBucketKey(key);
    if (!parsed.hourStart) continue;
    const bucket = getHourlyBucket(
      hourlyState,
      parsed.source,
      parsed.model,
      parsed.hourStart,
    );
    if (oldTotals) subtractTotals(bucket.totals, oldTotals);
    if (newTotals) addTotals(bucket.totals, newTotals);
    touchedBuckets.add(key);
  }
}

function resetSourceBuckets({
  source,
  hourlyState,
  touchedBuckets,
  parseBucketKey,
  subtractTotals,
}) {
  for (const [key, bucket] of Object.entries(hourlyState.buckets || {})) {
    if (!bucket?.totals) continue;
    const parsed = parseBucketKey(key);
    if (parsed.source !== source) continue;
    subtractTotals(bucket.totals, bucket.totals);
    touchedBuckets.add(key);
  }
}

module.exports = {
  addSnapshotRecord,
  applySnapshotDiff,
  buildSourceBuckets,
  createSnapshotRecord,
  pruneMissingFileSnapshots,
  resetSourceBuckets,
  totalsEqual,
};
