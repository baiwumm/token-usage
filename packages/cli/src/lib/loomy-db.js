const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readSqliteJsonRows } = require("./sqlite-reader");
const { parseOpencodeDbIncremental } = require("./rollout");
const { resolveNativeDbCandidate } = require("./install-resolver");

// ── Loomy desktop (`~/.loomy/data/loomy.sqlite`) ───────────────────────────
//
// Loomy is a self-hosted desktop agent shell: it ships its own harness
// (`sparkharness`, an OpenAI-chat gateway pointed at the vendor endpoint) and
// can also load OpenCode / OpenCode-v2 as harnesses. Whatever harness runs, the
// desktop records one `messages` row per model request with a `usage_json`
// column — a shape that is NOT the OpenCode `message.data.tokens` JSON blob, so
// `readOpencodeDbMessages` cannot be reused. The DB layout that matters:
//
//   messages(id, conversation_id, role, status, created_at, usage_json)
//   conversations(id, created_at, project_id, model_selection_json, …)
//   projects(id, directory, …)
//   runs(id, conversation_id, harness, config_json, workspace_dir, …)
//
// Verified on a live DB (2026-12-16, schemaVersion 40, 2 conversations / 36
// assistant rows):
//
// * `usage_json` = {inputTokens, outputTokens, totalTokens, cacheReadTokens,
//   cacheWriteTokens, firstTokenMs, generationMs}. There is NO reasoning /
//   thinking field, so nothing can be double-counted as output.
// * `totalTokens = inputTokens + outputTokens` exactly, i.e. `inputTokens` is
//   the INCLUSIVE prompt count (OpenAI-chat semantics) and cache reads live
//   inside it. Reporting it as-is would inflate input ~10x on a cache-warm
//   conversation (measured: 1,207,679 inclusive vs 118,399 uncached), so the
//   split happens here once, before the shared kernel sees the numbers —
//   same discipline as ZCode's inclusive parent counters (issue #554).
// * `messages.status` is NOT usable as a "settled" filter: a completed
//   conversation still holds `status='streaming'` assistant rows (29 of 31 in
//   the sample). Usage is present and stable once written, but the parser
//   still goes through the shared per-message `lastTotals` delta path instead
//   of assuming immutability.
// * `run_events` carries a `message.usage` event for the same message. It was
//   byte-for-byte identical to `messages.usage_json` across 31/31 rows, so the
//   column (not the event stream) is the single source of truth; the event
//   table only ever adds the in-flight row whose message is not persisted yet.
// * Model attribution: `conversations.model_selection_json` is the last
//   selection for the whole conversation (`{providerId, modelId}`, modelId can
//   be "auto"), `runs.config_json.harnessProfiles[profile].modelId` is the
//   per-run snapshot. Conversation first, run profile as the fallback.
// * Project attribution: `conversations.project_id → projects.directory`, with
//   `runs.workspace_dir` as the fallback for conversations that never got a
//   project row (the default conversation works in
//   `~/.loomy/workspaces/default`). Handed to the kernel as `data.path.cwd`,
//   which is exactly what `resolveProjectContextForDb` consumes.
// * The desktop also keeps per-account remote-assistant mirrors under
//   `remote-assistant/accounts/*/conversation.sqlite`; their assistant rows
//   carry a NULL `usage_json` (no token accounting on the remote path), so they
//   are not read.
//
// Everything downstream of `readLoomyDbMessages` — per-message dedup, signed
// delta, half-hour buckets, project buckets, profile attribution — is the
// shared OpenCode kernel (`parseOpencodeDbIncremental`), so this source needs
// no contract, migration or queue changes.

const LOOMY_MESSAGES_SQL = `
SELECT
  m.id AS message_id,
  m.conversation_id AS conversation_id,
  m.created_at AS created_at,
  m.usage_json AS usage_json,
  c.model_selection_json AS model_selection_json,
  c.project_id AS project_id
FROM messages AS m
LEFT JOIN conversations AS c ON c.id = m.conversation_id
WHERE m.role = 'assistant'
  AND m.usage_json IS NOT NULL
  AND trim(m.usage_json) NOT IN ('', '{}')
ORDER BY m.created_at ASC, m.id ASC
`;

const LOOMY_PROJECTS_SQL = `SELECT id AS project_id, directory FROM projects`;

// One row per run. `config_json` is the desktop's full settings snapshot (a few
// KB per row), so only the harness map and the default profile id are pulled
// out of it instead of shipping the whole blob.
const LOOMY_RUNS_SQL = `
SELECT
  conversation_id AS conversation_id,
  workspace_dir AS workspace_dir,
  harness AS harness,
  json_extract(config_json, '$.defaults.harnessProfileId') AS default_profile_id,
  json_extract(config_json, '$.harnessProfiles') AS harness_profiles,
  created_at AS created_at
FROM runs
WHERE conversation_id IS NOT NULL
ORDER BY created_at ASC
`;

// Loomy lives in one user-level directory on every platform:
// `~/.loomy/data/loomy.sqlite`. The env override points at the data directory
// itself (or directly at the .sqlite file) so tests and custom installs stay
// deterministic.
function resolveLoomyNativeDbPath({
  home = os.homedir(),
  env = process.env,
  deps = {},
} = {}) {
  const existsSync = deps.existsSync || fssync.existsSync;
  const statSync = deps.statSync || fssync.statSync;
  const override = typeof env.TOKENUSAGE_LOOMY_HOME === "string" ? env.TOKENUSAGE_LOOMY_HOME.trim() : "";
  const root = override
    ? path.resolve(override)
    : path.join(home, ".loomy", "data");
  return resolveNativeDbCandidate(root, "loomy.sqlite", { isOverride: Boolean(override), existsSync, statSync });
}

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function parseJsonObject(value) {
  if (!value) return null;
  if (value && typeof value === "object" && !Buffer.isBuffer(value)) return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_error) {
    return null;
  }
}

function cleanModelId(value) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Split Loomy's inclusive usage counters into the disjoint columns the shared
 * kernel expects. `inputTokens` always contains `cacheReadTokens`; the
 * reasoning channel does not exist in this schema. `cacheWriteTokens` sits
 * inside `inputTokens` for the current sparkharness shape (`totalTokens =
 * inputTokens + outputTokens`, verified live with cacheWrite always 0), but a
 * harness that reports cache writes separately gives `totalTokens = inputTokens
 * + outputTokens + cacheWriteTokens` — `totalTokens` disambiguates the two so
 * real prompt tokens are never subtracted away. Returns null when the row
 * carries no readable counter at all.
 */
function normalizeLoomyUsage(usage) {
  const record = parseJsonObject(usage);
  if (!record) return null;
  const inputTokens = toNonNegativeInt(record.inputTokens);
  const outputTokens = toNonNegativeInt(record.outputTokens);
  const cacheRead = toNonNegativeInt(record.cacheReadTokens);
  const cacheWrite = toNonNegativeInt(record.cacheWriteTokens);
  const totalTokens = toNonNegativeInt(record.totalTokens);
  const cacheWriteIncludedInInput =
    totalTokens > 0 ? totalTokens === inputTokens + outputTokens : true;

  const input = Math.max(
    0,
    inputTokens - cacheRead - (cacheWriteIncludedInInput ? cacheWrite : 0),
  );
  const sum = input + outputTokens + cacheRead + cacheWrite;
  // A row whose counters are all zero (aborted request, provider reported
  // nothing) is not usage. Skipping keeps the dedup index small; the kernel
  // would drop the all-zero delta anyway. A row carrying only `totalTokens`
  // is still real usage — keep it as input instead of dropping the call.
  if (sum <= 0) {
    if (totalTokens <= 0) return null;
    return { input: totalTokens, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
  }
  return {
    input,
    output: outputTokens,
    reasoning: 0,
    cache: { read: cacheRead, write: cacheWrite },
  };
}

function firstNonEmpty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function pickRunModel(row) {
  const profiles = parseJsonObject(row?.harness_profiles);
  if (!profiles || typeof profiles !== "object") return null;
  const candidates = [row?.harness, row?.default_profile_id];
  for (const key of candidates) {
    const profile = typeof key === "string" && key ? profiles[key] : null;
    const model = cleanModelId(profile?.modelId);
    if (model && model.toLowerCase() !== "auto") return model;
  }
  return null;
}

function pickRunProvider(row) {
  const profiles = parseJsonObject(row?.harness_profiles);
  if (!profiles || typeof profiles !== "object") return null;
  for (const key of [row?.harness, row?.default_profile_id]) {
    const profile = typeof key === "string" && key ? profiles[key] : null;
    const provider = firstNonEmpty(profile?.providerId);
    if (provider) return provider;
  }
  return null;
}

/**
 * Read Loomy's usage-bearing assistant rows in the entry shape the shared
 * OpenCode kernel consumes: `{ id, sessionID, data: { role, modelID,
 * providerID, tokens, time, path } }`.
 */
function readLoomyDbMessages(dbPath, sqliteOptions = {}) {
  if (!dbPath || !fssync.existsSync(dbPath)) return [];
  const readOptions = {
    label: "Loomy",
    maxBuffer: 50 * 1024 * 1024,
    timeout: 30_000,
    readOnly: true,
    ...sqliteOptions,
  };
  const rows = readSqliteJsonRows(dbPath, LOOMY_MESSAGES_SQL, readOptions);
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const projectDirById = new Map();
  for (const row of readSqliteJsonRows(dbPath, LOOMY_PROJECTS_SQL, readOptions) || []) {
    const directory = firstNonEmpty(row?.directory);
    if (row?.project_id && directory) projectDirById.set(String(row.project_id), directory);
  }

  // Runs are the fallback for both model and working directory; keep the newest
  // non-empty value per conversation (rows arrive oldest-first).
  const runWorkspaceByConversation = new Map();
  const runModelByConversation = new Map();
  const runProviderByConversation = new Map();
  for (const row of readSqliteJsonRows(dbPath, LOOMY_RUNS_SQL, readOptions) || []) {
    const conversationId = String(row?.conversation_id || "");
    if (!conversationId) continue;
    const workspace = firstNonEmpty(row?.workspace_dir);
    if (workspace) runWorkspaceByConversation.set(conversationId, workspace);
    const model = pickRunModel(row);
    if (model) runModelByConversation.set(conversationId, model);
    const provider = pickRunProvider(row);
    if (provider) runProviderByConversation.set(conversationId, provider);
  }

  const entries = [];
  for (const row of rows) {
    const tokens = normalizeLoomyUsage(row?.usage_json);
    if (!tokens) continue;
    const messageId = firstNonEmpty(row?.message_id);
    const conversationId = firstNonEmpty(row?.conversation_id);
    const createdAt = toNonNegativeInt(row?.created_at);
    if (!messageId || !createdAt) continue;

    const selection = parseJsonObject(row?.model_selection_json);
    const selectionModel = cleanModelId(selection?.modelId);
    const modelID =
      selectionModel && selectionModel.toLowerCase() !== "auto"
        ? selectionModel
        : runModelByConversation.get(conversationId) || null;
    const providerID =
      firstNonEmpty(selection?.providerId) || runProviderByConversation.get(conversationId) || null;

    const projectId = firstNonEmpty(row?.project_id);
    const cwd =
      (projectId ? projectDirById.get(projectId) : null) ||
      runWorkspaceByConversation.get(conversationId) ||
      null;

    const data = {
      role: "assistant",
      tokens,
      time: { created: createdAt, completed: createdAt },
    };
    if (modelID) data.modelID = modelID;
    if (providerID) data.providerID = providerID;
    if (cwd) data.path = { cwd };
    // Loomy has no session forking: every message row is its own request, and a
    // conversation id is a stable session id for the /sessions view.
    entries.push({ id: messageId, sessionID: conversationId || messageId, data });
  }
  return entries;
}

async function parseLoomyDbIncremental({ dbMessages, dbPath, source, cursorKey, ...rest }) {
  return parseOpencodeDbIncremental({
    dbMessages,
    dbPath,
    source: source || "loomy",
    cursorKey: cursorKey || "loomy",
    ...rest,
  });
}

module.exports = {
  resolveLoomyNativeDbPath,
  readLoomyDbMessages,
  parseLoomyDbIncremental,
  normalizeLoomyUsage,
};
