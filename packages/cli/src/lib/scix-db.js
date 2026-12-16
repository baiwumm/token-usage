const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readSqliteJsonRows } = require("./sqlite-reader");
const { parseOpencodeDbIncremental } = require("./rollout");
const { resolveNativeDbCandidate } = require("./install-resolver");

// ── Scix desktop (`~/.bohrium/brain.db`) ───────────────────────────────────
//
// Scix (玻尔·科学空间, appId com.bohrium.scix) is an Electron science workspace
// whose agent runtime ("brain", a Node sidecar) persists an event-sourced log
// into a single SQLite database. Every model call produces exactly two events
// in the `events` table, each row carrying the FULL event envelope as JSON in
// `data` ({type, seq, time, data:{…}}):
//
//   model/call-start → data.callId, data.provider ("scix"), data.model
//                      (e.g. "dsflash-high"), data.purpose, data.requestCapture
//   model/call-end   → data.callId, data.usage = {inputTokens, outputTokens,
//                      totalTokens, cacheReadTokens}
//
// Verified on a live DB (2026-12-16, app 0.11.8, 469 completed calls):
//
// * The usage counters are DISJOINT: `totalTokens = inputTokens + outputTokens
//   + cacheReadTokens` held on 469/469 rows. Unlike Loomy's inclusive prompt
//   count, `inputTokens` here must NOT be split — map the fields 1:1 and pass
//   `cacheReadTokens` straight into the cache.read column.
// * The pair MUST be joined by `callId`, never by adjacent `seq`: `seq` is
//   per-session (no global ordering) and subagent runs interleave, so
//   adjacency pairing misaligned 83/487 sampled pairs.
// * `model/call-end` rows are ~300 bytes and the only fat events are the
//   `assistant/message` ones (full stream chunks, ~25 MB/day) — the reader
//   selects ONLY the two call event types, so no conversation content ever
//   leaves the machine (`requestCapture` is just {bytes, sha256}).
// * The `events` table has NO timestamp column (time lives inside the JSON)
//   and `seq` restarts per session, so the SQL cannot filter incrementally.
//   That is fine: the call rows are tiny, one scan over the two call event
//   types is enough, and the shared kernel dedups per entry id (= callId) via
//   its cursor.
// * Project attribution: `sessions.workspace_path` is a real project directory
//   for workspace conversations and a synthetic path under
//   `~/.bohrium/desktop/prod/sessions/<uuid>` for the desktop home session —
//   both are handed to the kernel as `data.path.cwd`, same discipline as
//   Loomy's default workspace.
// * Subagent sessions (parent_session_id set) record their own call events and
//   carry `workspace_path` too, so their usage is captured under the parent
//   workspace with no extra work.
// * Aborted/in-flight calls either lack a `model/call-end` row or carry an
//   all-zero usage — both are skipped. A row carrying only `totalTokens` (no
//   per-channel counters) is still real usage and is kept as input.
//
// Everything downstream — per-call dedup, signed delta, half-hour buckets,
// project buckets — is the shared OpenCode kernel (`parseOpencodeDbIncremental`),
// so this source needs no contract, migration or queue changes.

const SCIX_CALL_EVENTS_SQL = `
SELECT
  type AS type,
  session_id AS session_id,
  json_extract(data, '$.data.callId') AS call_id,
  json_extract(data, '$.data.provider') AS provider,
  json_extract(data, '$.data.model') AS model,
  json_extract(data, '$.time') AS completed_at,
  json_extract(data, '$.data.usage.inputTokens') AS input_tokens,
  json_extract(data, '$.data.usage.outputTokens') AS output_tokens,
  json_extract(data, '$.data.usage.cacheReadTokens') AS cache_read_tokens,
  json_extract(data, '$.data.usage.cacheWriteTokens') AS cache_write_tokens,
  json_extract(data, '$.data.usage.totalTokens') AS total_tokens
FROM events
WHERE type IN ('model/call-start', 'model/call-end')
ORDER BY rowid ASC
`;

const SCIX_SESSIONS_SQL = `SELECT id AS session_id, workspace_path FROM sessions`;

// Scix keeps one user-level database per platform: `~/.bohrium/brain.db`. The
// env override points at the data directory itself (or directly at the .db
// file) so tests and custom installs stay deterministic.
function resolveScixNativeDbPath({
  home = os.homedir(),
  env = process.env,
  deps = {},
} = {}) {
  const existsSync = deps.existsSync || fssync.existsSync;
  const statSync = deps.statSync || fssync.statSync;
  const override = typeof env.TOKENUSAGE_SCIX_HOME === "string" ? env.TOKENUSAGE_SCIX_HOME.trim() : "";
  const root = override ? path.resolve(override) : path.join(home, ".bohrium");
  return resolveNativeDbCandidate(root, "brain.db", { isOverride: Boolean(override), existsSync, statSync });
}

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function firstNonEmpty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Map Scix's disjoint usage counters onto the columns the shared kernel
 * expects. `inputTokens` already excludes cache reads (totalTokens = input +
 * output + cacheRead, verified 469/469), so nothing is split here — the
 * inverse of the Loomy normalization. Returns null when the row carries no
 * readable counter at all (aborted request, provider reported nothing). A row
 * carrying only `totalTokens` is still real usage and is kept as input.
 */
function normalizeScixUsage(row) {
  const input = toNonNegativeInt(row?.input_tokens);
  const output = toNonNegativeInt(row?.output_tokens);
  const cacheRead = toNonNegativeInt(row?.cache_read_tokens);
  const cacheWrite = toNonNegativeInt(row?.cache_write_tokens);
  const totalTokens = toNonNegativeInt(row?.total_tokens);

  const sum = input + output + cacheRead + cacheWrite;
  if (sum <= 0) {
    if (totalTokens <= 0) return null;
    return { input: totalTokens, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
  }
  return {
    input,
    output,
    reasoning: 0,
    cache: { read: cacheRead, write: cacheWrite },
  };
}

/**
 * Read Scix's usage-bearing call events in the entry shape the shared OpenCode
 * kernel consumes: `{ id, sessionID, data: { role, modelID, providerID,
 * tokens, time, path } }`. One pass over the call-start/call-end rows supplies
 * model attribution and usage; `sessions` supplies the working directory.
 */
function readScixDbMessages(dbPath, sqliteOptions = {}) {
  if (!dbPath || !fssync.existsSync(dbPath)) return [];
  const readOptions = {
    label: "Scix",
    maxBuffer: 50 * 1024 * 1024,
    timeout: 30_000,
    readOnly: true,
    ...sqliteOptions,
  };

  const workspaceBySession = new Map();
  for (const row of readSqliteJsonRows(dbPath, SCIX_SESSIONS_SQL, readOptions) || []) {
    const sessionId = firstNonEmpty(row?.session_id);
    const workspace = firstNonEmpty(row?.workspace_path);
    if (sessionId && workspace) workspaceBySession.set(sessionId, workspace);
  }

  const eventRows = readSqliteJsonRows(dbPath, SCIX_CALL_EVENTS_SQL, readOptions) || [];
  const metaByCallId = new Map();
  for (const row of eventRows) {
    if (row?.type !== "model/call-start") continue;
    const callId = firstNonEmpty(row?.call_id);
    if (!callId) continue;
    metaByCallId.set(callId, {
      provider: firstNonEmpty(row?.provider),
      model: firstNonEmpty(row?.model),
    });
  }

  const entries = [];
  for (const row of eventRows) {
    if (row?.type !== "model/call-end") continue;
    const tokens = normalizeScixUsage(row);
    if (!tokens) continue;
    const callId = firstNonEmpty(row?.call_id);
    const completedAt = toNonNegativeInt(row?.completed_at);
    if (!callId || !completedAt) continue;

    const sessionId = firstNonEmpty(row?.session_id);
    const meta = metaByCallId.get(callId) || {};
    const data = {
      role: "assistant",
      tokens,
      time: { created: completedAt, completed: completedAt },
    };
    if (meta.model) data.modelID = meta.model;
    if (meta.provider) data.providerID = meta.provider;
    const cwd = sessionId ? workspaceBySession.get(sessionId) : null;
    if (cwd) data.path = { cwd };
    // One entry per model call; the callId is a stable id for the /sessions view.
    entries.push({ id: callId, sessionID: sessionId || callId, data });
  }
  return entries;
}

async function parseScixDbIncremental({ dbMessages, dbPath, source, cursorKey, ...rest }) {
  return parseOpencodeDbIncremental({
    dbMessages,
    dbPath,
    source: source || "scix",
    cursorKey: cursorKey || "scix",
    ...rest,
  });
}

module.exports = {
  resolveScixNativeDbPath,
  readScixDbMessages,
  parseScixDbIncremental,
  normalizeScixUsage,
};
