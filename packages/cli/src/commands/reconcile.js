"use strict";

// `tokenusage reconcile` — compare this machine's local last-wins baseline
// against the hourly rows the cloud holds for THIS device.
//
// Baseline definition (AGENTS hard rule 8): the whole of queue.jsonl, last
// write wins per (hour_start, source, model, project_key) — the same rows
// `sync`/`upload` would send, read through the same normalize + sanitize pipeline
// (lib/queue-row-normalize.js, lib/ingest-sanitize.js). Server side is
// docs/cli-contract.md §2.13: per-device, verbatim rows, no account-level
// dedup and no derived cost.
//
// Read-only by default: nothing uploads, the queue is never rewritten and
// queue.state.json (the upload offset) is not touched. `--fix` adds an explicit
// preview → confirmation → last-wins upsert path for this device only; it uses
// the existing ingest contract and still never rewrites the local queue.
// Drift is reported per key and exits 1 so a script can gate on it:
//
//   missing_on_server  local bucket the cloud never stored (blocked upload)
//   server_only        cloud row without a local counterpart (pruned queue, or
//                      a row written under another machine identity)
//   mismatch           same key, different values (legacy repair / stale row)
//
// Keys whose last-wins row sits past the upload offset are reported as
// `pending` instead: they have never been sent, so the cloud holding the older
// value is expected, not drift (a fresh `init` + `reconcile` used to exit 1 on
// exactly those keys until a `sync` flushed them).
//
// Known residual: ingest dedupes a REPLAYED duplicate inside one request by
// taking the larger total_tokens, so a queue that carried the same key twice
// with a shrinking total could keep a stale cloud value. Such keys surface as
// `mismatch` for a human to judge — the default command never writes.

const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs/promises");
const readline = require("node:readline");

const { resolveTrackerPaths } = require("../lib/tracker-paths");
const { openLock, readJson } = require("../lib/fs");
const { cloudUsageResetBlocksUpload } = require("../lib/cloud-usage-reset");
const { resolveRuntimeConfig, assertInsforgeRuntime } = require("../lib/runtime-config");
const { functionUrlFor, fetchFunctionResponse } = require("../lib/function-url");
const { iterateQueueLines } = require("../lib/upload-queue");
const { normalizeQueueRow } = require("../lib/queue-row-normalize");
const { sanitizeBucketForUpload } = require("../lib/ingest-sanitize");
const { basenameKey } = require("../lib/project-key");
const { TOKEN_COLUMNS } = require("../lib/account-usage-dedup");
const { UsageError, unknownOptionError } = require("../lib/cli-errors");
const { buildDeviceIdentity } = require("../lib/device-identity");

const RECONCILE_SLUG = "token-usage-reconcile";
const INGEST_SLUG = "token-usage-ingest";
const DAY_MS = 86_400_000;
// Mirrors the server clamp (§2.13) so the local window can never be wider than
// what the cloud is willing to return in one paged scan.
const MAX_RANGE_DAYS = 366;
const DEFAULT_DAYS = 7;
const DEFAULT_LIMIT = 1000;
const MAX_LIMIT = 2000;
// Runaway guard: the server pages are ordered, so 1000 pages cover 1–2M rows
// (far beyond a year of one device's buckets). Hitting it means the window /
// limit combination is wrong, not that the data is that big.
const MAX_PAGES = 1000;
const TEXT_DRIFT_LIMIT = 25;
const MAX_FIX_BATCH_ROWS = 500;
const MAX_FIX_BATCH_BYTES = 512 * 1024;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function readValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value == null || value === "" || value.startsWith("--")) {
    throw new UsageError(`${flag} requires a value`, {
      code: "MISSING_VALUE",
      hint: "Run `tokenusage reconcile --help` for supported options.",
    });
  }
  return value;
}

function parseArgs(argv = []) {
  const out = { days: null, from: null, to: null, limit: null, json: false, fix: false, yes: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--fix") out.fix = true;
    else if (a === "--yes") out.yes = true;
    else if (a === "--days") {
      out.days = readValue(argv, i, "--days");
      i += 1;
    } else if (a === "--from") {
      out.from = readValue(argv, i, "--from");
      i += 1;
    } else if (a === "--to") {
      out.to = readValue(argv, i, "--to");
      i += 1;
    } else if (a === "--limit") {
      out.limit = readValue(argv, i, "--limit");
      i += 1;
    } else throw unknownOptionError(a, "reconcile");
  }
  if (out.yes && !out.fix) {
    throw new UsageError("--yes requires --fix", {
      code: "USAGE_ERROR",
      hint: "Run `tokenusage reconcile --fix --yes` to apply the previewed calibration.",
    });
  }
  return out;
}

// A bare YYYY-MM-DD is a UTC calendar day: `--from 2026-10-25` starts at
// 00:00Z, `--to 2026-10-31` ends at the NEXT midnight (01:00 on 11-01), so the
// whole end day is inside the window. A full ISO instant is taken verbatim
// (exclusive end).
function parseBoundary(value, { end = false } = {}) {
  if (DATE_ONLY.test(value)) {
    const ms = Date.parse(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(ms)) {
      throw new UsageError(`Invalid date: ${value}`, {
        code: "WINDOW_INVALID",
        hint: "Use a real UTC date in YYYY-MM-DD form (e.g. 2026-10-25).",
      });
    }
    return end ? ms + DAY_MS : ms;
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new UsageError(`Invalid date: ${value}`, {
      code: "WINDOW_INVALID",
      hint: "Use YYYY-MM-DD (UTC day) or an ISO timestamp such as 2026-10-25T00:00:00.000Z.",
    });
  }
  return ms;
}

function parseLimit(value) {
  if (value == null) return DEFAULT_LIMIT;
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new UsageError(`Invalid --limit: ${value}`, {
      code: "LIMIT_INVALID",
      hint: `Use an integer between 1 and ${MAX_LIMIT}.`,
    });
  }
  return Math.min(Math.max(Math.trunc(n), 1), MAX_LIMIT);
}

function parseDays(value) {
  if (value == null) return DEFAULT_DAYS;
  const n = Number(value);
  if (!Number.isFinite(n) || Math.trunc(n) !== n || n < 1 || n > MAX_RANGE_DAYS) {
    throw new UsageError(`Invalid --days: ${value}`, {
      code: "WINDOW_INVALID",
      hint: `Use an integer between 1 and ${MAX_RANGE_DAYS}.`,
    });
  }
  return n;
}

// Default window is the last N days ending NOW (`to` exclusive), so the
// current partial hour is included. The 366-day ceiling is applied locally too
// — the server would clamp it anyway, and reading keys outside it locally
// would report false `server_only` rows.
function resolveWindow(opts, nowMs) {
  const explicit = opts.from != null || opts.to != null;
  const fromMs = explicit && opts.from != null ? parseBoundary(opts.from) : null;
  const toMs = explicit && opts.to != null ? parseBoundary(opts.to, { end: true }) : nowMs;
  const effectiveFrom = fromMs == null ? toMs - parseDays(opts.days) * DAY_MS : fromMs;

  if (effectiveFrom > toMs) {
    throw new UsageError("--from must be before --to", {
      code: "WINDOW_INVALID",
      hint: "Check both dates: `--from` is inclusive, `--to` is the exclusive end.",
    });
  }
  const clampedFrom = Math.max(effectiveFrom, toMs - MAX_RANGE_DAYS * DAY_MS);
  return { fromMs: clampedFrom, toMs, clamped: clampedFrom !== effectiveFrom };
}

function bucketKey(hourMs, source, model, project = "") {
  // JSON over a delimiter: model names may contain `|`. contract v2
  // (2026-11-03): project_key joins the identity; '' = unattributed (rows
  // from a pre-v2 server have no project_key at all and land here too).
  return JSON.stringify([new Date(hourMs).toISOString(), source, model, project]);
}

// Local baseline: every usage row in queue.jsonl, normalized/sanitized exactly
// like the upload path, keyed and filtered on the normalized hour. Control
// records (kind-bearing account session states / watermarks) are not buckets.
async function collectBuckets({ queuePath, fromMs, toMs, start = 0 }) {
  let handle;
  try {
    handle = await fs.open(queuePath, "r");
  } catch (error) {
    if (error?.code === "ENOENT") return new Map();
    throw error;
  }
  const buckets = new Map();
  try {
    const before = await handle.stat();
    const from = Math.min(Math.max(Number(start) || 0, 0), before.size);
    for await (const record of iterateQueueLines(handle, from, before.size)) {
      // A producer may be mid-write; an incomplete tail is not yet queued data.
      if (!record.complete) break;
      const line = record.bytes.toString("utf8");
      if (!line.trim()) continue;
      let bucket;
      try {
        bucket = JSON.parse(line);
      } catch (_error) {
        continue;
      }
      if (!bucket || typeof bucket !== "object" || Array.isArray(bucket)) continue;
      if (Object.hasOwn(bucket, "kind")) continue;
      const hourMs = typeof bucket.hour_start === "string" ? Date.parse(bucket.hour_start) : NaN;
      if (!Number.isFinite(hourMs) || hourMs < fromMs || hourMs >= toMs) continue;
      const source = (typeof bucket.source === "string" ? bucket.source.trim().toLowerCase() : "") || "codex";
      const model = (typeof bucket.model === "string" ? bucket.model.trim() : "") || "unknown";
      const row = normalizeQueueRow({
        ...bucket,
        source,
        model,
        hour_start: new Date(hourMs).toISOString(),
      });
      const sanitized = sanitizeBucketForUpload(row);
      if (!sanitized) continue;
      // The server stores only the basename (§2.4). Normalizing here keeps
      // pre-v2 queues whose rows still carry `owner/repo` comparable with the
      // cloud instead of reporting permanent missing_on_server drift.
      const project =
        typeof sanitized.project_key === "string"
          ? basenameKey(sanitized.project_key) || ""
          : "";
      buckets.set(bucketKey(hourMs, source, model, project), sanitized);
    }
  } finally {
    await handle.close();
  }
  return buckets;
}

function readLocalBaseline({ queuePath, fromMs, toMs }) {
  return collectBuckets({ queuePath, fromMs, toMs });
}

// The queue suffix past queue.state.json's upload offset. Every key found here
// has its last-wins row not uploaded yet, so comparing it against the cloud is
// premature: the cloud legitimately holds the older value. Reporting it as
// drift made the first `init` + `reconcile` on a machine look broken (5 "drifted"
// keys that a single `sync` fixed), so these keys are listed as pending.
function readPendingBuckets({ queuePath, offset = 0, fromMs, toMs }) {
  return collectBuckets({ queuePath, fromMs, toMs, start: offset });
}

async function fetchPage({ url, deviceToken, anonKey, timeoutMs, fetchImpl }) {
  const headers = { Accept: "application/json", Authorization: `Bearer ${deviceToken}` };
  if (anonKey) headers.apikey = anonKey;
  const res = await fetchFunctionResponse(
    url,
    { method: "GET", headers, ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}) },
    fetchImpl,
  );
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch (_error) {
    data = {};
  }
  if (res.status === 401) {
    throw new UsageError("The backend rejected this device token.", {
      code: "CLOUD_DEVICE_TOKEN_REJECTED",
      hint: "Re-pair this machine with `tokenusage device-login`, then retry.",
    });
  }
  if (res.status === 403) {
    throw new UsageError("This device is revoked, so its rows are not readable.", {
      code: "CLOUD_DEVICE_REVOKED",
      hint: "Re-pair this machine with `tokenusage device-login`, then retry.",
    });
  }
  if (!res.ok) {
    throw new Error(`reconcile failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }
  return data;
}

async function fetchServerBuckets({ baseUrl, anonKey, deviceToken, from, to, limit, timeoutMs, fetchImpl }) {
  const endpoint = functionUrlFor(baseUrl, RECONCILE_SLUG);
  const buckets = new Map();
  let deviceId = null;
  let pages = 0;
  let offset = 0;
  let pageSize = limit;
  for (; pages < MAX_PAGES; pages++) {
    const url = new URL(endpoint);
    url.searchParams.set("from", from);
    url.searchParams.set("to", to);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("offset", String(offset));
    const data = await fetchPage({ url: url.toString(), deviceToken, anonKey, timeoutMs, fetchImpl });
    const rows = Array.isArray(data?.buckets) ? data.buckets : [];
    // The server echoes its clamped limit; trust it for the end-of-pages test.
    pageSize = Number.isFinite(Number(data?.limit)) ? Math.max(1, Number(data.limit)) : limit;
    deviceId = typeof data?.device_id === "string" ? data.device_id : deviceId;
    for (const row of rows) {
      const hourMs = Date.parse(String(row?.hour_start));
      if (!Number.isFinite(hourMs)) continue;
      const source = String(row.source);
      const model = String(row.model);
      // Pre-v2 servers omit project_key entirely; treat as unattributed ('').
      const project = typeof row.project_key === "string" ? row.project_key : "";
      buckets.set(bucketKey(hourMs, source, model, project), row);
    }
    if (rows.length < pageSize) break;
    offset += rows.length;
  }
  if (pages >= MAX_PAGES) {
    throw new UsageError("Reconciliation window returned too many pages.", {
      code: "WINDOW_TOO_LARGE",
      hint: "Narrow the window with --from/--to or --days, or raise --limit.",
    });
  }
  return { buckets, deviceId, pages: pages + 1 };
}

function valuesDiffer(local, server, column) {
  if (column === "billable_total_tokens") {
    if (local == null && server == null) return false;
    if (local == null || server == null) return true;
    return Number(local) !== Number(server);
  }
  if (column === "credits") {
    return round6(Number(local ?? 0)) !== round6(Number(server ?? 0));
  }
  return Number(local ?? 0) !== Number(server ?? 0);
}

function round6(value) {
  return Math.round((Number.isFinite(value) ? value : 0) * 1e6) / 1e6;
}

const COMPARED_COLUMNS = [...TOKEN_COLUMNS, "billable_total_tokens", "conversations", "credits"];

// Queue rows use the `conversation_count` wire alias (§2.4) while the hourly
// table stores `conversations`; read either name so a row that only carries the
// legacy one is not compared as 0.
function columnValue(row, column) {
  if (column === "conversations" && row?.conversations === undefined) {
    return row?.conversation_count;
  }
  return row?.[column];
}

function describeRow(row) {
  const out = {};
  for (const column of COMPARED_COLUMNS) {
    const value = columnValue(row, column);
    if (column === "billable_total_tokens" && value == null) out[column] = null;
    else if (column === "credits") out[column] = round6(Number(value ?? 0));
    else out[column] = Number(value ?? 0);
  }
  return out;
}

function projectKeyFromBucketKey(key) {
  try {
    const value = JSON.parse(key);
    return Array.isArray(value) && typeof value[3] === "string" ? value[3] : "";
  } catch {
    return "";
  }
}

function isWithdrawnRow(row) {
  return COMPARED_COLUMNS.every((column) => {
    const value = columnValue(row, column);
    return value == null || round6(Number(value)) === 0;
  });
}

function compareBuckets({ local, server, pending = new Set() }) {
  const missingOnServer = [];
  const mismatches = [];
  const serverOnly = [];
  const pendingUpload = [];

  for (const [key, localRow] of local) {
    const hourStart = new Date(Date.parse(localRow.hour_start)).toISOString();
    const base = {
      hour_start: hourStart,
      source: localRow.source,
      model: localRow.model,
      project_key: projectKeyFromBucketKey(key),
    };
    const serverRow = server.get(key);
    if (pending.has(key)) {
      pendingUpload.push({
        ...base,
        local: describeRow(localRow),
        server: serverRow ? describeRow(serverRow) : null,
      });
      continue;
    }
    if (!serverRow) {
      missingOnServer.push({ ...base, local: describeRow(localRow), server: null });
      continue;
    }
    const fields = COMPARED_COLUMNS.filter((column) =>
      valuesDiffer(columnValue(localRow, column), serverRow?.[column], column),
    );
    if (fields.length > 0) {
      mismatches.push({
        ...base,
        local: describeRow(localRow),
        server: describeRow(serverRow),
        fields,
      });
    }
  }

  for (const [key, serverRow] of server) {
    if (local.has(key) || isWithdrawnRow(serverRow)) continue;
    serverOnly.push({
      hour_start: new Date(Date.parse(String(serverRow.hour_start))).toISOString(),
      source: String(serverRow.source),
      model: String(serverRow.model),
      project_key: projectKeyFromBucketKey(key),
      local: null,
      server: describeRow(serverRow),
    });
  }

  const sortEntries = (entries) =>
    entries.sort(
      (a, b) =>
        a.hour_start.localeCompare(b.hour_start) ||
        a.source.localeCompare(b.source) ||
        a.model.localeCompare(b.model) ||
        (a.project_key || "").localeCompare(b.project_key || ""),
    );

  return {
    missing_on_server: sortEntries(missingOnServer),
    server_only: sortEntries(serverOnly),
    mismatch: sortEntries(mismatches),
    pending: sortEntries(pendingUpload),
    counts: {
      missing_on_server: missingOnServer.length,
      server_only: serverOnly.length,
      mismatch: mismatches.length,
      pending: pendingUpload.length,
    },
    drifted: missingOnServer.length + serverOnly.length + mismatches.length,
  };
}

function describeEntry(entry, isMismatch = false) {
  const project = entry.project_key ? `  [${entry.project_key}]` : "";
  const head = `${entry.hour_start}  ${entry.source}  ${entry.model}${project}`;
  if (isMismatch) {
    const parts = entry.fields.map((field) =>
      `${field} local ${entry.local[field] === null ? "null" : entry.local[field]} → cloud ${entry.server[field] === null ? "null" : entry.server[field]}`,
    );
    return `  ${head}  (${parts.join(", ")})`;
  }
  const row = entry.local || entry.server;
  return `  ${head}  (total_tokens=${row ? row.total_tokens : 0})`;
}

function renderText(summary) {
  const pendingCount = summary.counts?.pending ?? 0;
  const lines = [
    `Reconcile window (UTC, hour_start in [from, to)):`,
    `  from ${summary.from}`,
    `  to   ${summary.to}`,
    summary.clamped ? "  (from clamped to the server's 366-day ceiling)" : null,
    `Local baseline: ${summary.local_buckets.toLocaleString("en-US")} bucket(s) from queue.jsonl (last-wins)`,
    pendingCount > 0
      ? `  ${pendingCount.toLocaleString("en-US")} of them are past the upload offset (queue.state.json) and not compared yet`
      : null,
    `Local device:  ${summary.device_name || "unknown machine"}${summary.machine_id ? ` (machine ${summary.machine_id.slice(0, 8)})` : ""}`,
    `Cloud device:   ${summary.device_id || "unknown"} — ${summary.cloud_buckets.toLocaleString("en-US")} row(s) in ${summary.pages} page(s)`,
  ].filter(Boolean);

  if (summary.fix?.status === "not_needed") {
    lines.push("Fix: not needed — no drifted rows to calibrate.");
  } else if (summary.fix?.status === "cancelled") {
    lines.push("Fix cancelled — no rows were uploaded.");
  } else if (summary.fix?.status === "applied" || summary.fix?.status === "partial") {
    lines.push(
      `Fix ${summary.fix.status}: ${summary.fix.uploaded.rows} row(s) sent in ${summary.fix.uploaded.batches} batch(s); ` +
        `${summary.drifted} drifted key(s) remain.`,
    );
  }

  if (summary.drifted === 0) {
    lines.push(
      pendingCount > 0
        ? `Result: OK — every uploaded bucket matches the cloud row (${pendingCount.toLocaleString("en-US")} still pending upload).`
        : "Result: OK — every local bucket matches the cloud row.",
    );
    if (pendingCount > 0) {
      lines.push(
        "Pending buckets are local rows `sync` has not uploaded yet, so the cloud cannot",
        "hold them; run `tokenusage sync` and re-run this command to compare them.",
      );
    }
    return `${lines.join("\n")}\n`;
  }

  lines.push(
    `Result: ${summary.drifted.toLocaleString("en-US")} drifted key(s) — ` +
      `${summary.counts.missing_on_server} missing on server, ` +
      `${summary.counts.server_only} server-only, ${summary.counts.mismatch} mismatched`,
  );
  const sections = [
    ["missing_on_server", summary.drift.missing_on_server, false],
    ["server_only", summary.drift.server_only, false],
    ["mismatch", summary.drift.mismatch, true],
  ];
  for (const [label, entries, isMismatch] of sections) {
    if (entries.length === 0) continue;
    lines.push(`${label}:`);
    for (const entry of entries.slice(0, TEXT_DRIFT_LIMIT)) {
      lines.push(describeEntry(entry, isMismatch));
    }
    if (entries.length > TEXT_DRIFT_LIMIT) {
      lines.push(`  … and ${entries.length - TEXT_DRIFT_LIMIT} more (use --json for the full list)`);
    }
  }
  if (pendingCount > 0) {
    lines.push(
      `Note: ${pendingCount.toLocaleString("en-US")} local key(s) are still pending upload and were left out of the drift count.`,
    );
  }
  if (summary.fix?.status === "preview") {
    lines.push(
      `Fix preview: ${summary.fix.planned.total} row(s) — ` +
        `${summary.fix.planned.missing_on_server} upload, ${summary.fix.planned.mismatch} overwrite, ` +
        `${summary.fix.planned.server_only} zero-row withdrawal.`,
      "Only this device's rows in the window are affected; queue.jsonl and queue.state.json stay untouched.",
    );
  } else if (!summary.fix?.status) {
    lines.push(
      "Hint: `tokenusage upload` pushes pending local buckets; `server_only` keys mean the",
      "cloud holds rows this queue no longer contains. This command never writes.",
    );
  }
  return `${lines.join("\n")}\n`;
}

function entryKey(entry) {
  return bucketKey(
    Date.parse(entry.hour_start),
    entry.source,
    entry.model,
    entry.project_key || "",
  );
}

function zeroBucketForEntry(entry) {
  const row = {
    hour_start: entry.hour_start,
    source: entry.source,
    model: entry.model,
    ...Object.fromEntries(TOKEN_COLUMNS.map((column) => [column, 0])),
    billable_total_tokens: 0,
    conversations: 0,
    credits: 0,
    total_cost_usd: 0,
  };
  if (entry.project_key) row.project_key = entry.project_key;
  return sanitizeBucketForUpload(row);
}

function buildFixPlan({ local, compared }) {
  const plan = [];
  const addLocalRow = (entry, reason) => {
    const key = entryKey(entry);
    const row = local.get(key);
    const sanitized = row ? sanitizeBucketForUpload(row) : null;
    if (!sanitized) {
      throw new UsageError("The local baseline changed while preparing the fix.", {
        code: "RECONCILE_CHANGED",
        hint: "Re-run `tokenusage reconcile --fix` to preview the current drift.",
      });
    }
    if (entry.project_key) sanitized.project_key = entry.project_key;
    else delete sanitized.project_key;
    plan.push({ action: "upsert", reason, key, row: sanitized });
  };

  for (const entry of compared.missing_on_server) addLocalRow(entry, "missing_on_server");
  for (const entry of compared.mismatch) addLocalRow(entry, "mismatch");
  for (const entry of compared.server_only) {
    const key = entryKey(entry);
    const row = zeroBucketForEntry(entry);
    if (!row) {
      throw new UsageError("A server-only row could not be converted to a zero withdrawal.", {
        code: "RECONCILE_INVALID_PLAN",
      });
    }
    plan.push({ action: "withdraw", key, row });
  }
  plan.sort((a, b) => a.key.localeCompare(b.key));
  return plan;
}

function fixPlanCounts(plan) {
  return {
    missing_on_server: plan.filter((item) => item.reason === "missing_on_server").length,
    mismatch: plan.filter((item) => item.reason === "mismatch").length,
    server_only: plan.filter((item) => item.action === "withdraw").length,
    total: plan.length,
  };
}

function fixFingerprint(compared, plan) {
  return JSON.stringify({
    missing_on_server: compared.missing_on_server,
    mismatch: compared.mismatch,
    server_only: compared.server_only,
    pending: compared.pending,
    plan: plan.map(({ action, reason, key, row }) => ({ action, reason, key, row })),
  });
}

function isConfirmedIngestResponse(data) {
  const isCount = (value) =>
    (typeof value === "number" || typeof value === "string") &&
    value !== "" &&
    Number.isFinite(Number(value));
  return Boolean(data) && typeof data === "object" && !Array.isArray(data) &&
    isCount(data.inserted) && isCount(data.skipped);
}

async function uploadFixPlan({ plan, baseUrl, anonKey, deviceToken, timeoutMs, fetchImpl }) {
  if (plan.length === 0) return { rows: 0, batches: 0, inserted: 0, skipped: 0, upload_id: null };
  const uploadId = crypto.randomUUID();
  let inserted = 0;
  let skipped = 0;
  let batches = 0;
  let batch = [];
  let batchBytes = 0;

  const flush = async () => {
    if (batch.length === 0) return;
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${deviceToken}`,
    };
    if (anonKey) headers.apikey = anonKey;
    const res = await fetchFunctionResponse(
      functionUrlFor(baseUrl, INGEST_SLUG),
      {
        method: "POST",
        headers,
        ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
        body: JSON.stringify({ upload_id: uploadId, hourly: batch }),
      },
      fetchImpl,
    );
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { data = {}; }
    if (res.status === 401) {
      throw new UsageError("The backend rejected this device token.", {
        code: "CLOUD_DEVICE_TOKEN_REJECTED",
        hint: "Re-pair this machine with `tokenusage device-login`, then retry.",
      });
    }
    if (res.status === 403) {
      throw new UsageError("The backend refused this calibration upload.", {
        code: "CLOUD_UPLOAD_FORBIDDEN",
        hint: "The device may be revoked or the instance may be read-only.",
      });
    }
    if (!res.ok) {
      throw Object.assign(new Error(`reconcile fix failed (HTTP ${res.status}): ${text.slice(0, 300)}`), {
        status: res.status,
        code: "CLOUD_UPLOAD_FAILED",
      });
    }
    if (!isConfirmedIngestResponse(data)) {
      throw Object.assign(new Error(`Unconfirmed reconcile fix response (HTTP ${res.status})`), {
        status: res.status,
        code: "CLOUD_UPLOAD_UNCONFIRMED",
      });
    }
    inserted += Number(data.inserted) || 0;
    skipped += Number(data.skipped) || 0;
    batches += 1;
    batch = [];
    batchBytes = 0;
  };

  for (const item of plan) {
    const rowBytes = Buffer.byteLength(JSON.stringify(item.row), "utf8");
    if (rowBytes > MAX_FIX_BATCH_BYTES) {
      throw new UsageError("A reconciliation row exceeds the safe upload batch size.", {
        code: "RECONCILE_ROW_TOO_LARGE",
      });
    }
    if (batch.length > 0 && (batch.length >= MAX_FIX_BATCH_ROWS || batchBytes + rowBytes > MAX_FIX_BATCH_BYTES)) {
      await flush();
    }
    batch.push(item.row);
    batchBytes += rowBytes;
  }
  await flush();
  return { rows: plan.length, batches, inserted, skipped, upload_id: uploadId };
}

async function confirmFix(message, { isInteractive = process.stdin.isTTY } = {}) {
  if (!isInteractive) {
    throw new UsageError("Reconciliation fixes require interactive confirmation.", {
      code: "CONFIRMATION_REQUIRED",
      hint: "Re-run with `--yes` only after reviewing the preview.",
    });
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  try {
    return await new Promise((resolve) => {
      rl.question(`${message} [y/N] `, (answer) => resolve(/^(y|yes)$/i.test(String(answer).trim())));
    });
  } finally {
    rl.close();
  }
}

async function readReconcileState({ trackerDir, queuePath, window, from, to, limit, runtime, fetchImpl }) {
  const local = await readLocalBaseline({ queuePath, fromMs: window.fromMs, toMs: window.toMs });
  const queueState = (await readJson(path.join(trackerDir, "queue.state.json"))) || {};
  const uploadOffset = Number.isFinite(Number(queueState.offset)) ? Math.max(0, Number(queueState.offset)) : 0;
  const pending = await readPendingBuckets({
    queuePath,
    offset: uploadOffset,
    fromMs: window.fromMs,
    toMs: window.toMs,
  });
  const { buckets: server, deviceId, pages } = await fetchServerBuckets({
    baseUrl: runtime.baseUrl,
    anonKey: runtime.anonKey,
    deviceToken: runtime.deviceToken,
    from,
    to,
    limit,
    timeoutMs: runtime.httpTimeoutMs,
    fetchImpl,
  });
  const compared = compareBuckets({ local, server, pending: new Set(pending.keys()) });
  return { local, pending, server, deviceId, pages, uploadOffset, compared };
}

function buildSummary({ state, from, to, window, deviceIdentity }) {
  const { local, server, deviceId, pages, uploadOffset, compared } = state;
  return {
    status: compared.drifted === 0 ? "ok" : "drift",
    from,
    to,
    clamped: window.clamped,
    device_id: deviceId,
    device_name: deviceIdentity.name,
    machine_id: deviceIdentity.machine_id,
    local_buckets: local.size,
    cloud_buckets: server.size,
    pages,
    upload_offset: uploadOffset,
    counts: compared.counts,
    drifted: compared.drifted,
    drift: {
      missing_on_server: compared.missing_on_server,
      server_only: compared.server_only,
      mismatch: compared.mismatch,
    },
    pending: compared.pending,
  };
}

async function cmdReconcile(argv = [], options = {}) {
  const opts = parseArgs(argv);
  const home = options.home || os.homedir();
  const nowMs = typeof options.now === "function" ? Number(options.now()) : Number(options.now ?? Date.now());
  const fetchImpl = options.fetchImpl || fetch;
  const { trackerDir } = await resolveTrackerPaths({ home });
  const queuePath = path.join(trackerDir, "queue.jsonl");

  const window = resolveWindow(opts, nowMs);
  const from = new Date(window.fromMs).toISOString();
  // Explicit `--to` is already an exclusive instant; a default `to` is "now".
  const to = new Date(window.toMs).toISOString();
  const limit = parseLimit(opts.limit);

  const config = (await readJson(path.join(trackerDir, "config.json"))) || {};
  const runtime = assertInsforgeRuntime(resolveRuntimeConfig({ config, env: process.env }));
  const deviceIdentity = buildDeviceIdentity({ config, hostname: os.hostname() });
  if (!runtime.deviceToken) {
    throw new UsageError("This machine is not paired with a dashboard yet.", {
      code: "NO_DEVICE_TOKEN",
      hint: "Run `tokenusage device-login` (or `tokenusage init`) first.",
    });
  }

  const state = await readReconcileState({
    trackerDir,
    queuePath,
    window,
    from,
    to,
    limit,
    runtime,
    fetchImpl,
  });
  const summary = buildSummary({ state, from, to, window, deviceIdentity });

  // Output seams: tests render without hijacking process.stdout (which would
  // swallow the node test runner's own protocol writes). JSON previews go to
  // stderr so stdout remains a single machine-readable final document.
  const write = options.output || ((text) => process.stdout.write(text));
  const errorWrite = options.errorOutput || ((text) => process.stderr.write(text));
  const emit = (value) => {
    if (opts.json) write(`${JSON.stringify(value, null, 2)}\n`);
    else write(renderText(value));
  };

  if (!opts.fix) {
    emit(summary);
    if (summary.drifted > 0) process.exitCode = 1;
    return summary;
  }

  if (state.compared.drifted === 0) {
    summary.fix = {
      status: "not_needed",
      planned: fixPlanCounts([]),
      uploaded: { rows: 0, batches: 0, inserted: 0, skipped: 0, upload_id: null },
    };
    emit(summary);
    return summary;
  }

  const plan = buildFixPlan({ local: state.local, compared: state.compared });
  summary.fix = { status: "preview", planned: fixPlanCounts(plan) };
  if (opts.json) errorWrite(`${JSON.stringify({ fix_preview: summary }, null, 2)}\n`);
  else write(renderText(summary));

  const confirm = options.confirm || ((message) => confirmFix(message, {
    isInteractive: options.isInteractive ?? process.stdin.isTTY,
  }));
  const approved = opts.yes || Boolean(await confirm(
    `Apply ${plan.length} reconciliation row(s) to cloud device ${summary.device_id || "unknown"}?`,
  ));
  if (!approved) {
    summary.fix = { status: "cancelled", planned: fixPlanCounts(plan) };
    emit(summary);
    process.exitCode = 1;
    return summary;
  }

  if (cloudUsageResetBlocksUpload(trackerDir, {
    ownerId: process.env.TOKENUSAGE_CLOUD_OWNER_ID,
    baseUrl: runtime.baseUrl || process.env.TOKENUSAGE_INSFORGE_BASE_URL,
    deviceId: process.env.TOKENUSAGE_CLOUD_DEVICE_ID,
  })) {
    throw new UsageError("Uploads are blocked by a pending cloud usage reset.", {
      code: "CLOUD_USAGE_RESET_PENDING",
      hint: "Finish the reset from the dashboard, then retry.",
    });
  }

  const lock = await openLock(path.join(trackerDir, "sync.lock"), { quietIfLocked: true });
  if (!lock) {
    throw new UsageError("Another sync is still running; no reconciliation rows were uploaded.", {
      code: "SYNC_BUSY",
    });
  }

  let finalSummary;
  try {
    const freshState = await readReconcileState({
      trackerDir,
      queuePath,
      window,
      from,
      to,
      limit,
      runtime,
      fetchImpl,
    });
    const freshPlan = buildFixPlan({ local: freshState.local, compared: freshState.compared });
    if (fixFingerprint(state.compared, plan) !== fixFingerprint(freshState.compared, freshPlan)) {
      throw new UsageError("The local queue or cloud rows changed after the preview; nothing was uploaded.", {
        code: "RECONCILE_CHANGED",
        hint: "Re-run `tokenusage reconcile --fix` to preview the current drift.",
      });
    }

    const uploaded = await uploadFixPlan({
      plan: freshPlan,
      baseUrl: runtime.baseUrl,
      anonKey: runtime.anonKey,
      deviceToken: runtime.deviceToken,
      timeoutMs: runtime.httpTimeoutMs,
      fetchImpl,
    });
    const finalState = await readReconcileState({
      trackerDir,
      queuePath,
      window,
      from,
      to,
      limit,
      runtime,
      fetchImpl,
    });
    finalSummary = buildSummary({ state: finalState, from, to, window, deviceIdentity });
    finalSummary.fix = {
      status: finalSummary.drifted === 0 ? "applied" : "partial",
      planned: fixPlanCounts(freshPlan),
      uploaded,
    };
  } finally {
    await lock.release();
  }

  emit(finalSummary);
  if (finalSummary.drifted > 0) process.exitCode = 1;
  else process.exitCode = 0;
  return finalSummary;
}

module.exports = {
  cmdReconcile,
  parseArgs,
  resolveWindow,
  readLocalBaseline,
  readPendingBuckets,
  compareBuckets,
  RECONCILE_SLUG,
};
