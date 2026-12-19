const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readSqliteJsonRows } = require("./sqlite-reader");
const { parseOpencodeDbIncremental } = require("./rollout");

// ── KinetAios desktop (`<userData>/KinetAios/history.db`) ───────────────────
//
// KinetAios is an open-source local AI agent desktop shell. Its Electron
// userData directory is pinned to the literal folder name `KinetAios` (it does
// not follow productName/brand.json), so the default location is stable:
//
//   Windows: %APPDATA%/KinetAios/history.db
//   macOS:   ~/Library/Application Support/KinetAios/history.db
//   Linux:   ${XDG_CONFIG_HOME:-~/.config}/KinetAios/history.db
//
// Every completed LLM turn appends one row to `cost_log` (SQLite, WAL mode):
//
//   cost_log(id, conv_id, engine, amount, tokens_in, tokens_out, ts)
//   conversations(id, model, cwd)
//
// * `tokens_in` / `tokens_out` are DISJOINT real counters (no cache columns),
//   so they map 1:1 onto the kernel's input/output columns with reasoning=0
//   and cache.read/write=0. Nothing is split or re-added here.
// * `amount` is the USD cost KinetAios itself computed from its per-profile
//   price table, i.e. the real bill for that row — not an estimate. It rides
//   into the bucket through the shared kernel's `costForEntry` hook so
//   `total_cost_usd` carries the authoritative number (the read-time pricing
//   engine must not re-price this source).
// * `engine NOT IN ('claudeCode','codex')`: those two engines spawn the
//   official CLIs, which write their own native usage under ~/.claude and
//   ~/.codex. Those files are already read by the claude/codex sources, so
//   counting the KinetAios rows too would double count. Written as an
//   exclusion so future built-in (Direct) engines are captured with no
//   upstream SQL change.
// * Model attribution comes from `conversations.model`; the project directory
//   from `conversations.cwd`, handed to the kernel as `data.path`.
//
// Incremental strategy: `cost_log.id` is a uuid primary key, so the cursor
// keeps a bounded sliding window of seen ids plus the max(ts) watermark. The
// SQL filter is a CLOSED interval (`ts >= max(lastTs, statsSince)`) so a row
// that lands in an already-scanned millisecond still enters the next result
// set; the seen window then drops it if it was already counted. Rows with
// ts<=0 or zero tokens produce no bucket but are still marked seen and still
// advance the watermark, otherwise the closed interval would rescan them
// forever.
//
// Everything else — per-row dedup, half-hour buckets, project buckets, queue
// rows — is the shared OpenCode kernel (`parseOpencodeDbIncremental`), so this
// source needs no contract, migration or queue change.

const APP_DIR_NAME = "KinetAios";
const DB_FILE_NAME = "history.db";
const MAX_SEEN_IDS = 50_000;

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function firstNonEmpty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function expandHome(value, homeDir) {
  if (value === "~") return homeDir;
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(homeDir, value.slice(2));
  }
  return value;
}

/**
 * Resolve the `history.db` path. Explicit env overrides win over the platform
 * default so tests and custom installs stay deterministic:
 *
 *   TOKENUSAGE_KINETAIOS_DB   → the .db file itself (`~` supported)
 *   TOKENUSAGE_KINETAIOS_HOME → the data directory, `<dir>/history.db`
 */
function kinetaiosDbPath({ home = os.homedir(), env = process.env, platform = process.platform } = {}) {
  const homeDir = typeof home === "string" && home ? home : os.homedir();
  const envObject = env && typeof env === "object" ? env : {};

  const explicitDb = firstNonEmpty(envObject.TOKENUSAGE_KINETAIOS_DB);
  if (explicitDb) return path.resolve(expandHome(explicitDb, homeDir));

  const explicitHome = firstNonEmpty(envObject.TOKENUSAGE_KINETAIOS_HOME);
  if (explicitHome) {
    return path.join(path.resolve(expandHome(explicitHome, homeDir)), DB_FILE_NAME);
  }

  if (platform === "win32") {
    const appData =
      firstNonEmpty(envObject.APPDATA) || path.join(homeDir, "AppData", "Roaming");
    return path.join(appData, APP_DIR_NAME, DB_FILE_NAME);
  }
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", APP_DIR_NAME, DB_FILE_NAME);
  }
  const xdgConfig = firstNonEmpty(envObject.XDG_CONFIG_HOME) || path.join(homeDir, ".config");
  return path.join(xdgConfig, APP_DIR_NAME, DB_FILE_NAME);
}

// `conversations` is an optional side table (a fresh install may not have
// written one yet), hence LEFT JOIN: model/cwd are simply null when absent.
// The watermark is inlined as a numeric literal — the commodity sqlite3 CLI
// channel used by the shared reader takes no bind parameters, and the value
// is computed in-process, so there is no injection surface.
function buildKinetaiosUsageSql(sinceMs) {
  const since = toNonNegativeInt(sinceMs);
  return `
SELECT
  c.id AS id,
  c.conv_id AS conv_id,
  c.tokens_in AS tokens_in,
  c.tokens_out AS tokens_out,
  c.amount AS amount,
  c.ts AS ts,
  co.model AS model,
  co.cwd AS cwd
FROM cost_log c
LEFT JOIN conversations co ON co.id = c.conv_id
WHERE c.engine NOT IN ('claudeCode', 'codex') AND c.ts >= ${since}
ORDER BY c.ts ASC, c.id ASC
`;
}

// A missing table/column means "this install never wrote cost_log" (or an
// older schema), and a missing SQLite reader means "cannot read anything at
// all" — both degrade to no rows, exactly like a missing database file. Any
// other read failure is real and is rethrown for the sync layer to report.
function isKinetaiosSchemaOrReaderMissing(message) {
  return (
    /no such table/i.test(message) ||
    /spawn sqlite3 enoent/i.test(message) ||
    /sqlite3 (cli )?not found/i.test(message) ||
    /no such built-in module/i.test(message) ||
    /cannot find module ['"]node:sqlite['"]/i.test(message)
  );
}

/**
 * Read KinetAios cost rows at or after `sinceMs` into the entry shape the
 * shared kernel consumes: `{ id, sessionID, data: { role, tokens, time,
 * modelID, cost_usd, path } }`.
 *
 * Rows with ts<=0 or zero tokens are RETURNED, not dropped: the parser owns
 * cursors and must mark them seen / advance the watermark so the closed
 * `ts >=` interval cannot rescan them on every sync.
 */
function readKinetaiosUsageRows(dbPath, sinceMs) {
  if (!dbPath || typeof dbPath !== "string") return [];
  let exists = false;
  try {
    exists = fssync.existsSync(dbPath);
  } catch (_e) {
    return [];
  }
  if (!exists) return [];

  let rows;
  try {
    rows = readSqliteJsonRows(dbPath, buildKinetaiosUsageSql(sinceMs), {
      label: "KinetAios",
      maxBuffer: 50 * 1024 * 1024,
      timeout: 30_000,
      readOnly: true,
      throwOnReadFailure: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isKinetaiosSchemaOrReaderMissing(message)) return [];
    throw err;
  }

  const entries = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = firstNonEmpty(row?.id);
    if (!id) continue;

    const timestampMs = toNonNegativeInt(row?.ts);
    const input = toNonNegativeInt(row?.tokens_in);
    const output = toNonNegativeInt(row?.tokens_out);
    const amount = Number(row?.amount);
    const model = firstNonEmpty(row?.model);
    const cwd = firstNonEmpty(row?.cwd);

    const data = {
      role: "assistant",
      tokens: {
        input,
        output,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      },
      time: { created: timestampMs, completed: timestampMs },
      cost_usd: Number.isFinite(amount) && amount > 0 ? amount : 0,
    };
    if (model) data.modelID = model;
    // The kernel resolves project attribution from `path.cwd`; `path.root` is
    // kept as the equivalent desktop-reader spelling of the same fact.
    if (cwd) data.path = { root: cwd, cwd };

    entries.push({
      id,
      sessionID: firstNonEmpty(row?.conv_id) || id,
      data,
    });
  }
  return entries;
}

function coerceSinceMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/**
 * Incremental KinetAios parse. Filtering happens here (not in SQL) so every
 * row — including the zero-token ones — is recorded in `cursors.kinetaios`
 * before the kernel sees the batch.
 */
async function parseKinetaiosIncremental({
  dbPath,
  cursors,
  queuePath,
  onProgress,
  statsSince,
  source = "kinetaios",
  cursorKey = "kinetaios",
  ...rest
} = {}) {
  const cursorRoot = cursors && typeof cursors === "object" ? cursors : {};
  const previous =
    cursorRoot[cursorKey] && typeof cursorRoot[cursorKey] === "object" ? cursorRoot[cursorKey] : {};
  const seenIds = new Set(Array.isArray(previous.seenIds) ? previous.seenIds : []);
  const lastTs = Number.isFinite(Number(previous.lastTs))
    ? Math.max(0, Math.floor(Number(previous.lastTs)))
    : 0;

  const effectiveDbPath =
    typeof dbPath === "string" && dbPath.trim() ? dbPath : kinetaiosDbPath();
  const sinceMs = Math.max(lastTs, coerceSinceMs(statsSince));
  const rows = readKinetaiosUsageRows(effectiveDbPath, sinceMs);

  const dbMessages = [];
  let nextLastTs = lastTs;
  let skippedRows = 0;
  for (const entry of rows) {
    const id = typeof entry?.id === "string" ? entry.id : "";
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const ts =
      toNonNegativeInt(entry?.data?.time?.completed) ||
      toNonNegativeInt(entry?.data?.time?.created);
    if (ts > nextLastTs) nextLastTs = ts;

    const input = toNonNegativeInt(entry?.data?.tokens?.input);
    const output = toNonNegativeInt(entry?.data?.tokens?.output);
    if (ts <= 0 || input + output <= 0) {
      // No bucket, but the row is consumed: seen + watermark stop the closed
      // interval from handing it back on the next sync.
      skippedRows += 1;
      continue;
    }
    dbMessages.push(entry);
  }

  let result = { messagesProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
  if (dbMessages.length > 0) {
    result = await parseOpencodeDbIncremental({
      ...rest,
      dbMessages,
      dbPath: effectiveDbPath,
      cursors: cursorRoot,
      queuePath,
      source,
      cursorKey,
      onProgress,
      // KinetAios reports the real USD amount per finalized row, so the
      // kernel writes it into the bucket instead of leaving pricing to
      // read time.
      costForEntry: (entry) => Number(entry?.data?.cost_usd) || 0,
    });
  }

  // The kernel owns cursors[cursorKey] for its message index and rewrites that
  // object through `normalizeOpencodeState`, which drops unknown keys — merge
  // the id window and watermark back in instead of replacing the object.
  const seenList = Array.from(seenIds);
  const cappedSeen = seenList.length > MAX_SEEN_IDS ? seenList.slice(-MAX_SEEN_IDS) : seenList;
  cursorRoot[cursorKey] = {
    ...(cursorRoot[cursorKey] && typeof cursorRoot[cursorKey] === "object"
      ? cursorRoot[cursorKey]
      : {}),
    seenIds: cappedSeen,
    lastTs: nextLastTs,
    updatedAt: new Date().toISOString(),
  };

  return {
    recordsProcessed: (result.messagesProcessed || 0) + skippedRows,
    eventsAggregated: result.eventsAggregated || 0,
    bucketsQueued: result.bucketsQueued || 0,
  };
}

module.exports = {
  kinetaiosDbPath,
  readKinetaiosUsageRows,
  parseKinetaiosIncremental,
};