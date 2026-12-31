const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  readOpencodeDbMessages,
  readOpencodeDbMessagesIncremental,
  parseOpencodeDbIncremental,
} = require("./rollout");
const { resolveNativeDbCandidate } = require("./install-resolver");

// ── CodeArts Agent (华为 CodeArts Agent) — OpenCode-kernel SQLite DB ──────
//
// CodeArts Agent embeds the OpenCode engine, so its database is the same
// `message` / `session_message` shape the opencode readers already serve:
//
//   ~/.codeartsdoer/codearts-data/opencode.db
//
// Overrides, so tests and custom installs stay deterministic:
//   TOKENUSAGE_CODEARTS_AGENT_HOME  data directory (or the DB file itself)
//   TOKENUSAGE_CODEARTS_AGENT_DB    explicit DB file path (wins over HOME)
//
// Layout generations. The DB is the OpenCode kernel's, so all four shapes the
// shared reader knows can appear, and during an upstream upgrade the legacy
// `message` table and the v2 `session_message` projection coexist while v2
// backfills:
//
//   A  pure v1:        `message`(data) + empty `session_message` [+ `session`]
//   B  beta v2:        `session_message`(data) + `session_v2`
//   C  upstream v2:    `session_message`(data) + `session`
//   D  transitional:   `message`(old data) + `session_message`(new data)
//
// We deliberately do NOT copy the upstream parser's SQL: the shared reader
// probes the layout once and unions v1 + v2 per row, so it serves all four
// shapes, and its incremental variant advances the same watermark as OpenCode.
// The kernel then collapses a transitional duplicate through the
// `sessionID|messageID` cursor key + per-message `lastTotals` delta: the row
// read twice with identical counters yields no second delta, and a later v2 row
// that corrects the legacy snapshot contributes only its difference. Upstream
// instead drops the legacy row whenever a v2 usage row shares its key; the net
// total is the same, and the delta path additionally survives pending/invalid
// v2 rows that upstream's key set would wrongly treat as authoritative. That is
// why this file contains no SQLite SQL at all.
//
// v2 `session_message` rows of type `compaction` are not selected by the shared
// reader (`type = 'assistant'` only). Upstream includes them, but its own
// `normalizeOpencodeTokens` drops any row without a `tokens` object, so the
// inclusion only changes the result for a token-bearing compaction row — none
// is known, and a second bespoke query would risk "no such column" on fork
// schemas that carry a different session_message shape.
//
// Token semantics (opencode, disjoint counters):
//   total = input + output + reasoning + cache.read + cache.write
// `cache.read` → `cached_input_tokens`, `cache.write` → `cache_creation_input_tokens`,
// and neither is subtracted from `input` (opencode's `input` is already the
// uncached prompt count — the inclusive split used for loomy/scix does NOT apply
// here). `providerID` is the ROUTING vendor (anthropic / openai / zai / …), not
// proof that another collector already counted the turn, so every assistant row
// counts regardless of vendor — same policy as opencode/qwenwork, unlike zcode's
// vendor blocklist.
//
// Project attribution is the kernel's job: it reads `data.path.root/cwd`, and
// the shared reader restores a v2 `session.directory` as `path.cwd`, so nothing
// is derived here.
//
// Boundaries: a missing DB, an empty DB, or a DB without `message` /
// `session_message` returns zero counts silently (never throws). A real read
// failure (corrupt file, permissions, CLI/node:sqlite unavailable) propagates to
// the caller so the sync layer can warn instead of silently recording nothing.

const CODEARTS_AGENT_DB_FILE = "opencode.db";
const CODEARTS_AGENT_DATA_SUBDIR = [".codeartsdoer", "codearts-data"];

function firstNonEmpty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function expandHomePath(value, home) {
  const raw = firstNonEmpty(value);
  if (!raw) return null;
  if (raw === "~") return path.resolve(home);
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    return path.resolve(home, raw.slice(2));
  }
  return path.resolve(raw);
}

/**
 * Resolve the CodeArts Agent SQLite database path. Returns the absolute path
 * even when the file does not exist yet (the caller's existence check is what
 * turns a missing install into zero usage). `platform` is accepted for signature
 * parity with the other install resolvers; CodeArts keeps the same
 * home-relative layout on every OS.
 */
function resolveCodeArtsAgentDbPath({
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
  deps = {},
} = {}) {
  const existsSync = deps.existsSync || fssync.existsSync;
  const statSync = deps.statSync || fssync.statSync;
  const baseHome = path.resolve(home);
  const explicitDb = expandHomePath(env.TOKENUSAGE_CODEARTS_AGENT_DB, baseHome);
  if (explicitDb) {
    return resolveNativeDbCandidate(explicitDb, CODEARTS_AGENT_DB_FILE, {
      isOverride: true,
      existsSync,
      statSync,
    });
  }
  const explicitHome = expandHomePath(env.TOKENUSAGE_CODEARTS_AGENT_HOME, baseHome);
  const root = explicitHome || path.join(baseHome, ...CODEARTS_AGENT_DATA_SUBDIR);
  return resolveNativeDbCandidate(root, CODEARTS_AGENT_DB_FILE, {
    isOverride: Boolean(explicitHome),
    existsSync,
    statSync,
  });
}

function coerceTimestampMs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value < 1e12 ? value * 1000 : value);
  }
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      return Math.floor(numeric < 1e12 ? numeric * 1000 : numeric);
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

// opencode persists `time.created/completed` as epoch milliseconds, which the
// shared kernel already coerces. Upstream also accepts ISO strings (and SQLite
// could hand one back for a hand-edited row), so normalize both shapes here
// instead of silently dropping such a row at the kernel's timestamp gate.
function normalizeCodeArtsAgentTime(data) {
  if (!data || typeof data !== "object") return data;
  const time = data.time && typeof data.time === "object" ? data.time : null;
  if (!time) return data;
  const created = coerceTimestampMs(time.created);
  const completed = coerceTimestampMs(time.completed);
  if (!created && !completed) return data;
  return {
    ...data,
    time: {
      ...time,
      ...(created ? { created } : {}),
      ...(completed ? { completed } : {}),
    },
  };
}

/**
 * Read the usage-bearing assistant rows in the entry shape the shared OpenCode
 * kernel consumes: `{ id, sessionID, timeUpdated, data: { tokens, time, … } }`.
 * Read failures propagate; a missing DB / missing tables is a normal miss and
 * yields an empty list.
 */
function readCodeArtsAgentMessages(dbPath, sqliteOptions = {}) {
  if (!dbPath || !fssync.existsSync(dbPath)) return [];
  return readCodeArtsAgentMessagesIncremental(dbPath, null, sqliteOptions).messages;
}

/**
 * Incremental counterpart to `readCodeArtsAgentMessages`: the shared OpenCode
 * reader advances a rowid/time_updated watermark so idle syncs do not load the
 * complete CodeArts message history on every run.
 */
function readCodeArtsAgentMessagesIncremental(dbPath, previousCursor = null, sqliteOptions = {}) {
  if (!dbPath || !fssync.existsSync(dbPath)) return { messages: [], cursor: null };
  const result = readOpencodeDbMessagesIncremental(
    dbPath,
    previousCursor,
    {
      label: "CodeArts Agent",
      maxBuffer: 50 * 1024 * 1024,
      timeout: 30_000,
      ...sqliteOptions,
    },
    { propagateReadFailure: true },
  );
  const messages = Array.isArray(result?.messages) ? result.messages : [];
  return {
    messages: messages.map((message) => ({
      ...message,
      data: normalizeCodeArtsAgentTime(message?.data),
    })),
    cursor: result?.cursor ?? null,
  };
}

function emptyResult() {
  return { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
}

async function parseCodeArtsAgentIncremental({
  dbPath,
  dbMessages,
  dbCursor,
  cursors,
  queuePath,
  onProgress,
  ...rest
} = {}) {
  const resolvedDbPath = dbPath || resolveCodeArtsAgentDbPath();
  if (!resolvedDbPath || !fssync.existsSync(resolvedDbPath)) return emptyResult();

  const cursorStore = cursors && typeof cursors === "object" ? cursors : {};
  const dbRead = Array.isArray(dbMessages)
    ? { messages: dbMessages, cursor: dbCursor ?? null }
    : readCodeArtsAgentMessagesIncremental(
        resolvedDbPath,
        cursorStore.codeartsAgent?.dbCursor,
      );
  const messages = dbRead.messages;
  const nextDbCursor = dbRead.cursor;
  if (messages.length === 0 && !nextDbCursor) return emptyResult();

  const result = await parseOpencodeDbIncremental({
    ...rest,
    dbMessages: messages,
    dbCursor: nextDbCursor,
    dbPath: resolvedDbPath,
    cursors: cursorStore,
    queuePath,
    source: "codearts-agent",
    cursorKey: "codeartsAgent",
    onProgress,
  });
  return {
    recordsProcessed: result?.messagesProcessed || 0,
    eventsAggregated: result?.eventsAggregated || 0,
    bucketsQueued: result?.bucketsQueued || 0,
  };
}

module.exports = {
  resolveCodeArtsAgentDbPath,
  readCodeArtsAgentMessages,
  readCodeArtsAgentMessagesIncremental,
  parseCodeArtsAgentIncremental,
};
