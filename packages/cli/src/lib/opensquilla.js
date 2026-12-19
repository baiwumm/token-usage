const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readSqliteJsonRows } = require("./sqlite-reader");
const { parseOpencodeDbIncremental } = require("./rollout");

// ── OpenSquilla desktop / CLI (`.../opensquilla/state/sessions.db`) ─────────
//
// OpenSquilla persists its settled usage ledger in one SQLite database per
// installation:
//
//   usage_events(event_id, status, completed_at_ms, model, …)
//   usage_event_items(event_id, ordinal, model, input_tokens, output_tokens,
//                     reasoning_tokens, cache_read_tokens, cache_write_tokens,
//                     total_tokens)
//
// Only `status = 'finalized'` events with a NON-NULL `completed_at_ms` are
// settled usage. A `running` event (and a finalized event whose completion
// timestamp is still missing) is an in-flight snapshot and must never be
// counted — the same row is rewritten when it settles.
//
// Counter semantics — the part that matters, and the reason this reader does
// normalization instead of forwarding raw columns:
//
// * `input_tokens` is a CACHE-INCLUSIVE prompt total. The queue schema stores
//   `input_tokens` as pure non-cached input with `cached_input_tokens`
//   (`cache.read`) beside it, so the cached slice is subtracted ONCE, here,
//   before the shared kernel sees the numbers:
//
//       input = max(0, input_tokens - cache_read_tokens)
//
//   Without that split every cached prompt byte is billed twice: once at the
//   full input rate and again at the cache-read rate (the same ~6–7x cost
//   inflation documented for Codex's inclusive prompt counters).
// * `reasoning_tokens` is a SUBSET of `output_tokens`, not an extra channel.
//   Mapping it into `tokens.reasoning` would make the shared kernel add it on
//   top of `output` (kernel total = input + output + reasoning + cache.read +
//   cache.write) and double-count thinking tokens. It is therefore dropped on
//   purpose: `tokens.reasoning = 0` and `tokens.output = output_tokens`.
// * `cache_write_tokens` is a separate channel and is never inside
//   `input_tokens`; it maps straight to `cache.write`.
// * Dedup key: `event_id + ":" + ordinal` — one model call per item row, and
//   the event id alone is not unique across items. `sessionID` is the
//   `event_id` so the /sessions view groups a multi-model call as one turn.
// * Time: `completed_at_ms` is milliseconds; a seconds-scaled value (< 1e12)
//   is multiplied by 1000 before bucketing.
//
// Everything downstream — per-row dedup through the cursor, signed delta,
// half-hour buckets, source/model grouping — is the shared OpenCode kernel
// (`parseOpencodeDbIncremental`), so this source needs no contract, migration
// or queue change. No transcript, message content, prompt or response text is
// selected: the SQL below only projects ids, timestamps, model labels and
// scalar counters.

const OPENSQUILLA_SOURCE = "opensquilla";
const OPENSQUILLA_CURSOR_KEY = "opensquilla";
const OPENSQUILLA_DESKTOP_DIR = path.join("@opensquilla", "desktop-electron", "opensquilla");

const OPENSQUILLA_TABLE_PROBE_SQL = `
SELECT name AS name
FROM sqlite_master
WHERE type = 'table' AND name IN ('usage_events', 'usage_event_items')
`;

const OPENSQUILLA_USAGE_SQL = `
SELECT
  e.event_id AS event_id,
  e.completed_at_ms AS completed_at_ms,
  i.ordinal AS ordinal,
  COALESCE(i.model, e.model) AS model,
  i.input_tokens AS input_tokens,
  i.output_tokens AS output_tokens,
  i.reasoning_tokens AS reasoning_tokens,
  i.cache_read_tokens AS cache_read_tokens,
  i.cache_write_tokens AS cache_write_tokens,
  i.total_tokens AS total_tokens
FROM usage_events AS e
JOIN usage_event_items AS i ON i.event_id = e.event_id
WHERE e.status = 'finalized' AND e.completed_at_ms IS NOT NULL
ORDER BY e.completed_at_ms ASC, e.event_id ASC, i.ordinal ASC
`;

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function firstNonEmpty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// Accepts both millisecond epochs and seconds-scaled values (some writers store
// `Math.floor(Date.now() / 1000)` in a `*_ms` column).
function coerceEpochMs(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (num < 1e12) return Math.floor(num * 1000);
  return Math.floor(num);
}

function expandTilde(value, home) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  if (raw === "~") return path.resolve(home);
  if (raw.startsWith("~/") || raw.startsWith("~\\")) return path.resolve(home, raw.slice(2));
  return path.resolve(raw);
}

function dedupeOpenSquillaPaths(candidates, platform) {
  const seen = new Set();
  const out = [];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate) continue;
    const resolved = path.resolve(candidate);
    // Windows paths are case-insensitive; the same DB reached through two
    // casings must not be read (or counted) twice.
    const key = platform === "win32" ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
  }
  return out;
}

function opensquillaUserDataRoot({ home, env, platform }) {
  if (platform === "win32") {
    const appData =
      typeof env.APPDATA === "string" && env.APPDATA.trim()
        ? env.APPDATA.trim()
        : path.join(home, "AppData", "Roaming");
    return appData;
  }
  if (platform === "darwin") {
    return path.join(home, "Library", "Application Support");
  }
  const xdgConfig =
    typeof env.XDG_CONFIG_HOME === "string" && env.XDG_CONFIG_HOME.trim()
      ? env.XDG_CONFIG_HOME.trim()
      : path.join(home, ".config");
  return xdgConfig;
}

/**
 * Resolve the candidate `sessions.db` locations, most specific first.
 *
 *   1. `TOKENUSAGE_OPENSQUILLA_DB`  — a DB file path (`~` supported)
 *   2. `TOKENUSAGE_OPENSQUILLA_HOME` — a data directory → `<dir>/state/sessions.db`
 *      (a `.db`-suffixed value is accepted as the file itself)
 *   3. platform defaults, both tried with the Desktop copy preferred:
 *        win32   %APPDATA%/@opensquilla/desktop-electron/opensquilla/state/sessions.db
 *        darwin  ~/Library/Application Support/@opensquilla/desktop-electron/…
 *        linux   ${XDG_CONFIG_HOME:-~/.config}/@opensquilla/desktop-electron/…
 *      plus the migrated CLI profile at ~/.opensquilla/state/sessions.db
 *
 * Paths are de-duplicated but NOT filtered for existence — the caller decides
 * which candidates to read (`parseOpenSquillaIncremental` does). Priority order
 * is preserved because a Desktop event row and its migrated CLI copy share the
 * same `event_id:ordinal`; the first readable copy is the canonical one.
 */
function resolveOpenSquillaDbPaths({
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
} = {}) {
  const dbOverride = expandTilde(env.TOKENUSAGE_OPENSQUILLA_DB, home);
  if (dbOverride) return dedupeOpenSquillaPaths([dbOverride], platform);

  const homeOverride = expandTilde(env.TOKENUSAGE_OPENSQUILLA_HOME, home);
  if (homeOverride) {
    const dbPath = /\.db$/i.test(homeOverride)
      ? homeOverride
      : path.join(homeOverride, "state", "sessions.db");
    return dedupeOpenSquillaPaths([dbPath], platform);
  }

  const desktopDbPath = path.join(
    opensquillaUserDataRoot({ home, env, platform }),
    OPENSQUILLA_DESKTOP_DIR,
    "state",
    "sessions.db",
  );
  const cliDbPath = path.join(home, ".opensquilla", "state", "sessions.db");
  return dedupeOpenSquillaPaths([desktopDbPath, cliDbPath], platform);
}

/**
 * Split OpenSquilla's inclusive counters into the disjoint token shape the
 * shared kernel expects. `input_tokens` contains `cache_read_tokens`, so the
 * cached slice is removed once; `reasoning_tokens` is an output subset and is
 * deliberately zeroed (see the header comment). The ledger's own
 * `total_tokens` column is NOT trusted: the kernel recomputes the total from
 * the split components, so a provider-side total that disagrees with its own
 * channels cannot skew billing. Returns null for a row whose counters are all
 * zero (aborted call, nothing reported).
 */
function normalizeOpenSquillaUsageRow(row) {
  const inputTokens = toNonNegativeInt(row?.input_tokens);
  const outputTokens = toNonNegativeInt(row?.output_tokens);
  const cacheRead = toNonNegativeInt(row?.cache_read_tokens);
  const cacheWrite = toNonNegativeInt(row?.cache_write_tokens);
  const input = Math.max(0, inputTokens - cacheRead);
  if (input + outputTokens + cacheRead + cacheWrite <= 0) return null;
  return {
    input,
    output: outputTokens,
    reasoning: 0,
    cache: { read: cacheRead, write: cacheWrite },
  };
}

/**
 * Read the finalized usage ledger and map every item row onto the entry shape
 * the shared OpenCode kernel consumes:
 * `{ id, sessionID, data: { role, modelID, tokens, time } }`.
 *
 * Missing database → `[]`. Missing ledger tables → `[]` (the source is simply
 * not installed / not yet migrated). Unreadable database → throws so the sync
 * layer can report it instead of silently reporting "no usage".
 */
function readOpenSquillaUsageRows(dbPath, sqliteOptions = {}) {
  if (!dbPath || !fssync.existsSync(dbPath)) return [];
  const readOptions = {
    label: "OpenSquilla",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 30_000,
    ...sqliteOptions,
    readOnly: true,
    throwOnReadFailure: true,
  };

  const tables = new Set(
    (readSqliteJsonRows(dbPath, OPENSQUILLA_TABLE_PROBE_SQL, readOptions) || [])
      .map((row) => row?.name)
      .filter(Boolean),
  );
  if (!tables.has("usage_events") || !tables.has("usage_event_items")) return [];

  const rows = readSqliteJsonRows(dbPath, OPENSQUILLA_USAGE_SQL, readOptions);
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const entries = [];
  const seenIds = new Set();
  for (const row of rows) {
    const eventId = firstNonEmpty(row?.event_id);
    if (!eventId || row?.ordinal == null) continue;
    const ordinal = toNonNegativeInt(row?.ordinal);
    const id = `${eventId}:${ordinal}`;
    // The items table has no unique constraint on (event_id, ordinal); a
    // duplicated join row must not be aggregated twice.
    if (seenIds.has(id)) continue;
    const tokens = normalizeOpenSquillaUsageRow(row);
    if (!tokens) continue;
    const completedAtMs = coerceEpochMs(row?.completed_at_ms);
    if (!completedAtMs) continue;

    seenIds.add(id);
    entries.push({
      id,
      sessionID: eventId,
      data: {
        role: "assistant",
        tokens,
        time: { created: completedAtMs, completed: completedAtMs },
        modelID: firstNonEmpty(row?.model) || "",
      },
    });
  }
  return entries;
}

/**
 * Feed every readable OpenSquilla database through the shared kernel and sum
 * the per-database counters.
 *
 * Rows are claimed by `event_id:ordinal` in path priority order, so a Desktop
 * row and a migrated CLI copy of the same event are counted exactly once (the
 * earlier path wins, matching the resolver order). A db whose tables are
 * missing contributes nothing; a db whose read fails propagates the error.
 */
async function parseOpenSquillaIncremental({
  dbPaths,
  cursors,
  queuePath,
  onProgress,
  env,
  home,
  platform,
  sqliteOptions,
  ...rest
} = {}) {
  const effectivePlatform = platform || process.platform;
  const requestedPaths =
    Array.isArray(dbPaths) && dbPaths.length
      ? dbPaths
      : resolveOpenSquillaDbPaths({ home, env, platform: effectivePlatform });

  const seenPaths = new Set();
  const availablePaths = [];
  for (const candidate of requestedPaths) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    const resolved = path.resolve(candidate);
    const key = effectivePlatform === "win32" ? resolved.toLowerCase() : resolved;
    if (seenPaths.has(key)) continue;
    seenPaths.add(key);
    if (!fssync.existsSync(resolved)) continue;
    availablePaths.push(resolved);
  }

  const totals = { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
  if (availablePaths.length === 0) return totals;

  const cb = typeof onProgress === "function" ? onProgress : null;
  const claimedIds = new Set();
  for (let index = 0; index < availablePaths.length; index += 1) {
    const dbPath = availablePaths[index];
    const dbMessages = readOpenSquillaUsageRows(dbPath, sqliteOptions).filter((entry) => {
      if (claimedIds.has(entry.id)) return false;
      claimedIds.add(entry.id);
      return true;
    });
    if (dbMessages.length === 0) continue;

    const result = await parseOpencodeDbIncremental({
      dbMessages,
      dbPath,
      cursors,
      queuePath,
      source: OPENSQUILLA_SOURCE,
      cursorKey: OPENSQUILLA_CURSOR_KEY,
      onProgress: cb
        ? (progress) =>
            cb({ ...progress, dbPath, dbIndex: index + 1, dbTotal: availablePaths.length })
        : undefined,
      ...rest,
    });
    totals.recordsProcessed += result.messagesProcessed || 0;
    totals.eventsAggregated += result.eventsAggregated || 0;
    totals.bucketsQueued += result.bucketsQueued || 0;
  }
  return totals;
}

module.exports = {
  resolveOpenSquillaDbPaths,
  readOpenSquillaUsageRows,
  parseOpenSquillaIncremental,
};
