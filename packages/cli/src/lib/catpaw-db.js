const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readSqliteJsonRows } = require("./sqlite-reader");
const { parseOpencodeDbIncremental } = require("./rollout");

// ── CatPaw / 妙手 desktop (`%APPDATA%/catpaw-moon`) ────────────────────────
//
// CatPaw (Meituan) stores one SQLite database per account under the Electron
// userData directory:
//
//   Windows: %APPDATA%/catpaw-moon/catpaw-memory-<uid>.db
//   macOS:   ~/Library/Application Support/catpaw-moon/catpaw-memory-<uid>.db
//   Linux:   ${XDG_CONFIG_HOME:-~/.config}/catpaw-moon/catpaw-memory-<uid>.db
//
// Token usage lives inside `ui_sdk_messages.payload` (JSON) on assistant rows:
//
//   payload.extra.contextInfo.usage = {
//     promptTokens, completionTokens, totalTokens,
//     cacheReadTokens, cacheWriteTokens, creditCost?
//   }
//
// Counters are disjoint: totalTokens = promptTokens + completionTokens +
// cacheReadTokens (+ cacheWriteTokens). `creditCost` is deliberately ignored
// (old rows have no credit field, and credits are a separate dimension).
// The per-message model label is `payload.modelDisplayName` or
// `payload.meta.modelLabel`; older rows only persist a numeric model id in
// `sessions.extra`, so they fall back to `unknown`.
//
// `seq` restarts per conversation, so dedup keys combine conversation id and
// message id. There is no workspace path in this database, so CatPaw rows are
// deliberately left unattributed (no project_key).

const CATPAW_USAGE_SQL = `
SELECT
  conversation_id AS conversation_id,
  seq AS seq,
  message_id AS message_id,
  created_at_ms AS created_at_ms,
  json_extract(payload, '$.id') AS payload_id,
  json_extract(payload, '$.meta.createdAt') AS created_at,
  json_extract(payload, '$.modelDisplayName') AS model_display_name,
  json_extract(payload, '$.meta.modelLabel') AS model_label,
  json_extract(payload, '$.extra.contextInfo.usage.promptTokens') AS prompt_tokens,
  json_extract(payload, '$.extra.contextInfo.usage.completionTokens') AS completion_tokens,
  json_extract(payload, '$.extra.contextInfo.usage.totalTokens') AS total_tokens,
  json_extract(payload, '$.extra.contextInfo.usage.cacheReadTokens') AS cache_read_tokens,
  json_extract(payload, '$.extra.contextInfo.usage.cacheWriteTokens') AS cache_write_tokens
FROM ui_sdk_messages
WHERE role = 'assistant'
  AND json_valid(payload)
  AND json_extract(payload, '$.extra.contextInfo.usage') IS NOT NULL
ORDER BY rowid ASC
`;

const CATPAW_MODEL_LABEL_SQL = `
SELECT
  conversation_id AS conversation_id,
  COALESCE(
    json_extract(payload, '$.modelDisplayName'),
    json_extract(payload, '$.meta.modelLabel')
  ) AS model_label
FROM ui_sdk_messages
WHERE json_valid(payload)
  AND COALESCE(
    json_extract(payload, '$.modelDisplayName'),
    json_extract(payload, '$.meta.modelLabel')
  ) IS NOT NULL
ORDER BY rowid ASC
`;

function resolveCatPawDataDirs({
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
} = {}) {
  const override =
    typeof env.TOKENUSAGE_CATPAW_HOME === "string" ? env.TOKENUSAGE_CATPAW_HOME.trim() : "";
  if (override) return [path.resolve(override)];
  if (platform === "win32") {
    const appData =
      typeof env.APPDATA === "string" && env.APPDATA.trim()
        ? env.APPDATA.trim()
        : path.join(home, "AppData", "Roaming");
    return [path.join(appData, "catpaw-moon")];
  }
  if (platform === "darwin") {
    return [path.join(home, "Library", "Application Support", "catpaw-moon")];
  }
  const xdgConfig =
    typeof env.XDG_CONFIG_HOME === "string" && env.XDG_CONFIG_HOME.trim()
      ? env.XDG_CONFIG_HOME.trim()
      : path.join(home, ".config");
  return [path.join(xdgConfig, "catpaw-moon")];
}

function resolveCatPawNativeDbPaths({
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
  deps = {},
} = {}) {
  const existsSync = deps.existsSync || fssync.existsSync;
  const statSync = deps.statSync || fssync.statSync;
  const readdirSync = deps.readdirSync || fssync.readdirSync;
  const paths = [];
  for (const entry of resolveCatPawDataDirs({ home, env, platform })) {
    let stat;
    try {
      if (!existsSync(entry)) continue;
      stat = statSync(entry);
    } catch (_error) {
      continue;
    }
    if (stat.isFile()) {
      paths.push(entry);
      continue;
    }
    if (!stat.isDirectory()) continue;
    let names = [];
    try {
      names = readdirSync(entry);
    } catch (_error) {
      continue;
    }
    for (const name of names) {
      if (!/^catpaw-memory-.*\.db$/i.test(name)) continue;
      const dbPath = path.join(entry, name);
      try {
        if (statSync(dbPath).isFile()) paths.push(dbPath);
      } catch (_error) {
        // ignore unreadable entries
      }
    }
  }
  return [...new Set(paths)].sort((a, b) => a.localeCompare(b));
}

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function firstNonEmpty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseTimestampMs(row) {
  const createdAt = firstNonEmpty(row?.created_at);
  if (createdAt) {
    const parsed = Date.parse(createdAt);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const fallback = Number(row?.created_at_ms);
  if (Number.isFinite(fallback) && fallback > 0) return Math.floor(fallback);
  return null;
}

function readCatPawDbMessages(dbPath, sqliteOptions = {}) {
  if (!dbPath || !fssync.existsSync(dbPath)) return [];
  const readOptions = {
    label: "CatPaw",
    maxBuffer: 50 * 1024 * 1024,
    timeout: 30_000,
    readOnly: true,
    ...sqliteOptions,
  };
  const rows = readSqliteJsonRows(dbPath, CATPAW_USAGE_SQL, readOptions);
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const modelByConversation = new Map();
  for (const row of readSqliteJsonRows(dbPath, CATPAW_MODEL_LABEL_SQL, readOptions) || []) {
    const conversationId = firstNonEmpty(row?.conversation_id);
    const label = firstNonEmpty(row?.model_label);
    if (conversationId && label) modelByConversation.set(conversationId, label);
  }

  const entries = [];
  for (const row of rows) {
    const conversationId =
      firstNonEmpty(row?.conversation_id) || firstNonEmpty(row?.payload_id) || "";
    const input = toNonNegativeInt(row?.prompt_tokens);
    const output = toNonNegativeInt(row?.completion_tokens);
    const cacheRead = toNonNegativeInt(row?.cache_read_tokens);
    const cacheWrite = toNonNegativeInt(row?.cache_write_tokens);
    if (input === 0 && output === 0 && cacheRead === 0 && cacheWrite === 0) continue;

    const timestampMs = parseTimestampMs(row);
    if (!timestampMs) continue;
    const messageId =
      firstNonEmpty(row?.message_id) ||
      firstNonEmpty(row?.payload_id) ||
      `${conversationId}:${row?.seq ?? entries.length}`;
    const model =
      firstNonEmpty(row?.model_display_name) ||
      firstNonEmpty(row?.model_label) ||
      modelByConversation.get(conversationId) ||
      null;

    const data = {
      role: "assistant",
      tokens: {
        input,
        output,
        reasoning: 0,
        cache: { read: cacheRead, write: cacheWrite },
      },
      time: { created: timestampMs, completed: timestampMs },
    };
    if (model) data.modelID = model;
    entries.push({
      id: `${conversationId}:${messageId}`,
      sessionID: conversationId || messageId,
      data,
    });
  }
  return entries;
}

async function parseCatPawIncremental({
  dbPaths,
  cursors,
  queuePath,
  onProgress,
  source = "catpaw",
  cursorKey = "catpaw",
  ...rest
}) {
  const paths = Array.isArray(dbPaths) ? dbPaths : resolveCatPawNativeDbPaths();
  const totals = { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
  for (let index = 0; index < paths.length; index += 1) {
    const dbPath = paths[index];
    const dbMessages = readCatPawDbMessages(dbPath);
    if (dbMessages.length === 0) continue;
    const result = await parseOpencodeDbIncremental({
      dbMessages,
      dbPath,
      cursors,
      queuePath,
      source,
      cursorKey,
      ...rest,
    });
    totals.recordsProcessed += result.messagesProcessed || 0;
    totals.eventsAggregated += result.eventsAggregated || 0;
    totals.bucketsQueued += result.bucketsQueued || 0;
    if (typeof onProgress === "function") {
      onProgress({
        index: index + 1,
        total: paths.length,
        recordsProcessed: totals.recordsProcessed,
        eventsAggregated: totals.eventsAggregated,
        bucketsQueued: totals.bucketsQueued,
      });
    }
  }
  return totals;
}

module.exports = {
  resolveCatPawDataDirs,
  resolveCatPawNativeDbPaths,
  readCatPawDbMessages,
  parseCatPawIncremental,
};
