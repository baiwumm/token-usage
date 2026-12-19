"use strict";

const crypto = require("node:crypto");
const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { parseOpencodeDbIncremental } = require("./rollout");

// ── TeleAgent (中国电信 TeleAgent 桌面端) ─────────────────────────────────
//
// The desktop agent appends one log file per day under its `users` directory:
//
//   Windows: %LOCALAPPDATA%/TeleAgent/users
//   macOS:   ~/Library/Application Support/TeleAgent/users
//            ~/Library/Logs/TeleAgent/users
//   Linux:   ${XDG_DATA_HOME:-~/.local/share}/TeleAgent/users
//   override: TOKENUSAGE_TELEAGENT_LOGS (a directory)
//
// Files are named `super-agent-server-<date>.log`. Every model call prints one
// `[Info]` record whose Go logger sometimes wraps the payload onto the next
// physical line:
//
//   2026/09/21 09:49:46.820855 processor.go:806: [Info]
//     [request_id:01a0c1a7-…] [cost] provider=NewApi tokens(in=33651 out=113 cacheRead=2048) cost=$0.000000
//
// The model label arrives earlier, in a per-request-id registry line:
//
//   … [Registry] GetModelCapabilities provider="NewApi" model="chat-pro" capabilities={…
//
// Because the payload can be detached from the line carrying the timestamp, the
// reader carries the last seen timestamp and request id forward (see
// collectTeleAgentEntries), which handles both the single-line and the wrapped
// layout. A request whose model line never appears is booked as `unknown`.
//
// Counter semantics: `in` is INCLUSIVE of cacheRead, so the disjoint bucket
// input is `in - cacheRead` (clamped at 0), `cache.read = cacheRead`,
// `output = out`, `reasoning = 0`. TeleAgent bills in points/quota and always
// logs `cost=$0.000000`, so no cost is recorded and the read-time pricing
// engine stays in charge.
//
// The log carries no workspace path, so entries are deliberately left
// unattributed: the shared OpenCode kernel still needs a `dbPath`, which is the
// log file itself, and no `project`/`cwd` is invented here.
//
// Incremental state lives in `cursors.teleagent` (the same namespace the kernel
// uses for its per-message index, so the file cursors are re-attached after
// every kernel call):
//
//   { files: { [path]: { inode, size, offset, mtimeMs } }, seenHashes: [],
//     lastModels: {}, messages: {}, updatedAt }

/** Max request_id → model entries kept across sync rounds (LRU-ish). */
const MAX_LAST_MODELS = 500;
/** Max dedup keys retained in cursors. */
const MAX_SEEN_HASHES = 50_000;
/** Directory recursion cap when discovering log files below `users/`. */
const MAX_LOG_WALK_DEPTH = 6;
/** A single log line beyond this size is dropped instead of buffered. */
const MAX_LOG_LINE_BYTES = 1024 * 1024;
/** Read chunk size for the byte-offset reader. */
const READ_CHUNK_BYTES = 1024 * 1024;

const LOG_FILE_NAME_RE = /^super-agent-server-.*\.log$/i;
const LOG_TIME_RE = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/;
const REQUEST_ID_RE = /\[request_id:([^\]\s]+)\]/;
const MODEL_NAME_RE = /GetModelCapabilities\b[^\n]*?\bmodel="([^"]+)"/;
const COST_TOKENS_RE = /\[cost\b[^\n]*?\btokens\(\s*in=(\d+)\s+out=(\d+)\s+cacheRead=(\d+)\s*\)/;

function nonEmptyString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

/** TeleAgent 日志根目录候选（按平台划分）。`TOKENUSAGE_TELEAGENT_LOGS` 覆盖优先。 */
function resolveTeleAgentLogDirs({
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
} = {}) {
  const override = nonEmptyString(env.TOKENUSAGE_TELEAGENT_LOGS);
  if (override) return [path.resolve(override)];

  if (platform === "win32") {
    const localAppData =
      nonEmptyString(env.LOCALAPPDATA) || path.join(home, "AppData", "Local");
    return [path.join(localAppData, "TeleAgent", "users")];
  }
  if (platform === "darwin") {
    return [...new Set([
      path.join(home, "Library", "Application Support", "TeleAgent", "users"),
      path.join(home, "Library", "Logs", "TeleAgent", "users"),
    ])];
  }
  const xdgData =
    nonEmptyString(env.XDG_DATA_HOME) || path.join(home, ".local", "share");
  return [path.join(xdgData, "TeleAgent", "users")];
}

/**
 * Recursively discover `super-agent-server-*.log` files below the platform
 * candidate directories. Returns `{ filePath, size, mtimeMs, ino }` snapshots
 * sorted by path so callers can persist them directly.
 */
function resolveTeleAgentLogFiles({
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
  dirs,
  deps = {},
} = {}) {
  const existsSync = deps.existsSync || fssync.existsSync;
  const readdirSync = deps.readdirSync || fssync.readdirSync;
  const statSync = deps.statSync || fssync.statSync;
  const roots = Array.isArray(dirs) ? dirs : resolveTeleAgentLogDirs({ home, env, platform });
  const found = new Map();
  const visited = new Set();

  const walk = (dir, depth) => {
    if (depth > MAX_LOG_WALK_DEPTH) return;
    const key = path.resolve(dir);
    if (visited.has(key)) return;
    visited.add(key);
    let entries;
    try {
      if (!existsSync(dir)) return;
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (_error) {
      return;
    }
    for (const entry of entries) {
      const name = typeof entry === "string" ? entry : entry?.name;
      if (!name) continue;
      const full = path.join(dir, name);
      let isDirectory = typeof entry === "string" ? false : entry.isDirectory();
      if (typeof entry === "string") {
        try {
          isDirectory = statSync(full).isDirectory();
        } catch (_error) {
          continue;
        }
      }
      if (isDirectory) {
        walk(full, depth + 1);
        continue;
      }
      if (typeof entry !== "string" && !entry.isFile()) continue;
      if (!LOG_FILE_NAME_RE.test(name)) continue;
      try {
        const stat = statSync(full);
        if (!stat.isFile()) continue;
        found.set(full, {
          filePath: full,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          ino: stat.ino,
        });
      } catch (_error) {
        // ignore unreadable entries
      }
    }
  };

  for (const root of roots) walk(root, 0);
  return [...found.values()].sort((a, b) => a.filePath.localeCompare(b.filePath));
}

/** `2026/09/21 09:49:46.820855`（本地时区）→ epoch ms。 */
function parseLogTimestampMs(line) {
  const match = LOG_TIME_RE.exec(line);
  if (!match) return null;
  const year = Number(match[1]);
  if (!(year >= 1970)) return null;
  const fraction = match[7] ? Number(`${match[7]}000`.slice(0, 3)) : 0;
  // Composed locally on purpose: parsing the string would let Date.parse pick a
  // timezone from the offset-less text, which is where upstream parsers drift.
  const date = new Date(
    year,
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
    fraction,
  );
  const time = date.getTime();
  return Number.isNaN(time) ? null : time;
}

function extractRequestId(line) {
  const match = REQUEST_ID_RE.exec(line);
  return match ? match[1] : null;
}

function extractModelName(line) {
  const match = MODEL_NAME_RE.exec(line);
  return match ? match[1] : null;
}

function parseCostLine(line) {
  const match = COST_TOKENS_RE.exec(line);
  if (!match) return null;
  const inclusiveInput = toNonNegativeInt(match[1]);
  const output = toNonNegativeInt(match[2]);
  const cacheRead = toNonNegativeInt(match[3]);
  const input = Math.max(0, inclusiveInput - cacheRead);
  if (input === 0 && output === 0 && cacheRead === 0) return null;
  return { input, output, cacheRead };
}

function sha1Hex(value) {
  return crypto.createHash("sha1").update(value).digest("hex");
}

function rememberLastModel(lastModels, requestId, modelName) {
  // delete + set refreshes insertion order (LRU): a still-active request id must
  // not be evicted by a burst of one-shot ids.
  lastModels.delete(requestId);
  lastModels.set(requestId, modelName);
  while (lastModels.size > MAX_LAST_MODELS) {
    const oldest = lastModels.keys().next().value;
    if (oldest === undefined) break;
    lastModels.delete(oldest);
  }
}

function rememberSeenHash(seenHashes, key) {
  seenHashes.add(key);
  while (seenHashes.size > MAX_SEEN_HASHES) {
    const oldest = seenHashes.values().next().value;
    if (oldest === undefined) break;
    seenHashes.delete(oldest);
  }
}

/**
 * Yield complete physical lines of `filePath` from `startOffset`.
 *
 * Only LF terminates a line; the trailing CR of a CRLF file is stripped. The
 * final, unterminated fragment is never yielded — its starting offset is left
 * out of every `lineEnd`, so the caller keeps it for the next round. Oversized
 * lines are reported as `{ line: null }` so the cursor still advances.
 */
function* iterateTeleAgentLines(filePath, startOffset, maxLineBytes = MAX_LOG_LINE_BYTES) {
  const fd = fssync.openSync(filePath, "r");
  try {
    let position = startOffset;
    let lineStart = startOffset;
    let pending = Buffer.alloc(0);
    let oversized = false;
    const chunk = Buffer.allocUnsafe(READ_CHUNK_BYTES);

    for (;;) {
      let bytesRead = 0;
      try {
        bytesRead = fssync.readSync(fd, chunk, 0, chunk.length, position);
      } catch (_error) {
        return;
      }
      if (bytesRead <= 0) break;
      position += bytesRead;

      const head = chunk.subarray(0, bytesRead);
      let buffer = pending.length > 0 ? Buffer.concat([pending, head]) : Buffer.from(head);
      let newlineAt = buffer.indexOf(0x0a);
      while (newlineAt !== -1) {
        const raw = buffer.subarray(0, newlineAt);
        buffer = buffer.subarray(newlineAt + 1);
        const lineEnd = lineStart + newlineAt + 1;
        lineStart = lineEnd;
        if (oversized) {
          oversized = false;
          yield { line: null, lineEnd };
        } else {
          const content =
            raw.length > 0 && raw[raw.length - 1] === 0x0d ? raw.subarray(0, raw.length - 1) : raw;
          yield { line: content.toString("utf8"), lineEnd };
        }
        newlineAt = buffer.indexOf(0x0a);
      }

      if (oversized) {
        pending = Buffer.alloc(0);
        continue;
      }
      if (buffer.length > maxLineBytes) {
        oversized = true;
        pending = Buffer.alloc(0);
        continue;
      }
      pending = buffer.length > 0 ? Buffer.from(buffer) : Buffer.alloc(0);
    }
  } finally {
    fssync.closeSync(fd);
  }
}

/**
 * Turn a byte range of one log file into OpenCode-shaped assistant entries.
 *
 * Mutates `seenHashes` / `lastModels` (bounded) and returns the offset of the
 * first not-yet-terminated line, which callers persist and resume from.
 */
function collectTeleAgentEntries({
  filePath,
  startOffset,
  seenHashes,
  lastModels,
  maxLineBytes = MAX_LOG_LINE_BYTES,
}) {
  const entries = [];
  let nextOffset = startOffset;
  let carriedTimestampMs = null;
  let carriedRequestId = null;

  for (const record of iterateTeleAgentLines(filePath, startOffset, maxLineBytes)) {
    nextOffset = record.lineEnd;
    const line = record.line;
    if (line === null || !line.trim()) continue;

    const lineTimestampMs = parseLogTimestampMs(line);
    if (lineTimestampMs !== null) {
      carriedTimestampMs = lineTimestampMs;
      // A line that opens a new `[Info]` record ends the previous record: an id
      // from an earlier request must not be inherited by this one.
      carriedRequestId = null;
    }
    const lineRequestId = extractRequestId(line);
    if (lineRequestId) carriedRequestId = lineRequestId;
    // A wrapped `[cost]` payload has neither prefix on its own line, so fall
    // back to the request id / timestamp of the record it belongs to.
    const requestId = lineRequestId || carriedRequestId;

    const modelName = extractModelName(line);
    if (modelName && lineRequestId) rememberLastModel(lastModels, lineRequestId, modelName);

    if (!line.includes("[cost]")) continue;
    const usage = parseCostLine(line);
    if (!usage) continue;
    const timestampMs = lineTimestampMs !== null ? lineTimestampMs : carriedTimestampMs;
    if (timestampMs === null) continue;

    // request_id is unique per call, so it is the dedup key. Without one, hash
    // the timestamp together with the payload line (never the byte offset:
    // logrotate/truncation would move it and double count on the next pass).
    const dedupKey = requestId || `sha1:${sha1Hex(`${timestampMs}|${line}`)}`;
    if (seenHashes.has(dedupKey)) continue;
    rememberSeenHash(seenHashes, dedupKey);

    const data = {
      role: "assistant",
      modelID: (requestId ? lastModels.get(requestId) : null) || "unknown",
      tokens: {
        input: usage.input,
        output: usage.output,
        reasoning: 0,
        cache: { read: usage.cacheRead, write: 0 },
      },
      time: { created: timestampMs, completed: timestampMs },
    };
    entries.push({ id: dedupKey, sessionID: "teleagent", data });
  }

  return { entries, nextOffset };
}

/**
 * Incremental TeleAgent reader. Converts each log file's `[cost]` lines into
 * OpenCode entries and hands them to the shared kernel (per-request dedup,
 * half-hour buckets, source `teleagent`). No project attribution is emitted:
 * the log has no workspace path.
 */
async function parseTeleAgentIncremental({
  files,
  cursors,
  queuePath,
  onProgress,
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
  ...rest
} = {}) {
  const totals = { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
  const cursorState = cursors && typeof cursors === "object" ? cursors : {};
  const previousState =
    cursorState.teleagent && typeof cursorState.teleagent === "object" ? cursorState.teleagent : {};
  const fileCursors =
    previousState.files && typeof previousState.files === "object" ? { ...previousState.files } : {};
  const seenHashes = new Set(
    Array.isArray(previousState.seenHashes) ? previousState.seenHashes : [],
  );
  const lastModels = new Map(
    previousState.lastModels && typeof previousState.lastModels === "object"
      ? Object.entries(previousState.lastModels)
      : [],
  );

  // The kernel owns `cursors.teleagent` (its per-message index) and rewrites it
  // wholesale, so the file cursors / dedup sets are re-attached afterwards.
  const persistState = () => {
    cursorState.teleagent = {
      ...(cursorState.teleagent && typeof cursorState.teleagent === "object"
        ? cursorState.teleagent
        : {}),
      files: fileCursors,
      seenHashes: [...seenHashes],
      lastModels: Object.fromEntries(lastModels),
    };
  };

  const discovered = Array.isArray(files)
    ? files
    : resolveTeleAgentLogFiles({ home, env, platform });
  const targets = [];
  for (const entry of discovered) {
    const filePath = typeof entry === "string" ? entry : entry?.filePath;
    if (filePath) targets.push(filePath);
  }

  // Logrotate / deleted day files: drop their cursors so a re-appearing path is
  // read from the start (request_id dedup keeps that from double counting).
  for (const known of Object.keys(fileCursors)) {
    if (!fssync.existsSync(known)) delete fileCursors[known];
  }

  if (targets.length === 0) {
    persistState();
    return totals;
  }

  for (let index = 0; index < targets.length; index += 1) {
    const filePath = targets[index];
    let stat;
    try {
      stat = fssync.statSync(filePath);
    } catch (_error) {
      continue;
    }
    if (!stat.isFile()) continue;

    const previous = fileCursors[filePath];
    const sameInode = Boolean(
      previous && typeof previous.inode === "number" && previous.inode === stat.ino,
    );
    const truncated = sameInode && toNonNegativeInt(previous.offset) > stat.size;
    const startOffset =
      sameInode && !truncated ? Math.min(toNonNegativeInt(previous.offset), stat.size) : 0;

    if (startOffset >= stat.size) {
      fileCursors[filePath] = {
        inode: stat.ino,
        size: stat.size,
        offset: startOffset,
        mtimeMs: stat.mtimeMs,
      };
      persistState();
      if (typeof onProgress === "function") {
        onProgress({
          index: index + 1,
          total: targets.length,
          recordsProcessed: totals.recordsProcessed,
          eventsAggregated: totals.eventsAggregated,
          bucketsQueued: totals.bucketsQueued,
        });
      }
      continue;
    }

    let collected;
    try {
      collected = collectTeleAgentEntries({
        filePath,
        startOffset,
        seenHashes,
        lastModels,
      });
    } catch (_error) {
      // Unreadable file: leave its previous cursor untouched and move on.
      continue;
    }

    if (collected.entries.length > 0) {
      const result = await parseOpencodeDbIncremental({
        ...rest,
        dbMessages: collected.entries,
        dbPath: filePath,
        cursors: cursorState,
        queuePath,
        source: "teleagent",
        cursorKey: "teleagent",
      });
      totals.recordsProcessed += result.messagesProcessed || 0;
      totals.eventsAggregated += result.eventsAggregated || 0;
      totals.bucketsQueued += result.bucketsQueued || 0;
    }

    fileCursors[filePath] = {
      inode: stat.ino,
      size: stat.size,
      offset: Math.min(collected.nextOffset, stat.size),
      mtimeMs: stat.mtimeMs,
    };
    persistState();

    if (typeof onProgress === "function") {
      onProgress({
        index: index + 1,
        total: targets.length,
        recordsProcessed: totals.recordsProcessed,
        eventsAggregated: totals.eventsAggregated,
        bucketsQueued: totals.bucketsQueued,
      });
    }
  }

  persistState();
  return totals;
}

module.exports = {
  resolveTeleAgentLogDirs,
  resolveTeleAgentLogFiles,
  parseLogTimestampMs,
  parseCostLine,
  collectTeleAgentEntries,
  parseTeleAgentIncremental,
};