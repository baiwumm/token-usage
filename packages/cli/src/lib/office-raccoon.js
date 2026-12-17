const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseOpencodeDbIncremental } = require("./rollout");

// ── Office Raccoon (商汤小浣熊办公, `~/.office-raccoon`) ─────────────────────
//
// The desktop agent persists each conversation as an append-only JSONL event
// stream under:
//
//   ~/.office-raccoon/agent/sessions/<hash>/session.jsonl
//
// Relevant records:
//   session          → { id, createdAt, cwd }
//   request/context  → { data: { provider, model } }
//   request/header   → { data: { header: { config: { provider, model } } } }
//   assistant/message→ { seq, time, data: { message: { usage:
//                      { prompt_tokens, completion_tokens, total_tokens } } } }
//
// Usage counters are disjoint (prompt + completion = total); no cache or
// reasoning fields exist. `agent/log/sessions/` contains a same-conversation
// log copy, so only `agent/sessions/` is read to avoid double counting.
// The event stream is converted into the shared OpenCode entry shape so the
// existing incremental kernel (per-message dedup, half-hour buckets, project
// attribution from the session header cwd) is reused unchanged.

function resolveOfficeRaccoonHome({ home = os.homedir(), env = process.env } = {}) {
  const override =
    typeof env.TOKENUSAGE_OFFICE_RACCOON_HOME === "string"
      ? env.TOKENUSAGE_OFFICE_RACCOON_HOME.trim()
      : "";
  return override ? path.resolve(override) : path.join(home, ".office-raccoon");
}

function resolveOfficeRaccoonSessionsDir({ home = os.homedir(), env = process.env } = {}) {
  return path.join(resolveOfficeRaccoonHome({ home, env }), "agent", "sessions");
}

function resolveOfficeRaccoonSessionFiles({ home = os.homedir(), env = process.env, deps = {} } = {}) {
  const existsSync = deps.existsSync || fssync.existsSync;
  const readdirSync = deps.readdirSync || fssync.readdirSync;
  const statSync = deps.statSync || fssync.statSync;
  const sessionsDir = resolveOfficeRaccoonSessionsDir({ home, env });
  if (!existsSync(sessionsDir)) return [];
  const files = [];
  let entries = [];
  try {
    entries = readdirSync(sessionsDir, { withFileTypes: true });
  } catch (_error) {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const sessionFile = path.join(sessionsDir, entry.name, "session.jsonl");
    try {
      if (statSync(sessionFile).isFile()) files.push(sessionFile);
    } catch (_error) {
      // ignore missing/non-file session entries
    }
  }
  return files.sort((a, b) => a.localeCompare(b));
}

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function firstNonEmpty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseTimestampMs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.floor(value);
  if (typeof value === "string" && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) return Math.floor(asNumber);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function readOfficeRaccoonSessionMessages(filePath) {
  if (!filePath || !fssync.existsSync(filePath)) return [];
  let raw;
  try {
    raw = fssync.readFileSync(filePath, "utf8");
  } catch (_error) {
    return [];
  }
  const lines = raw.split("\n");
  let sessionId = path.basename(path.dirname(filePath));
  let cwd = null;
  let headerCreatedAt = null;
  let model = null;
  let provider = null;
  let recordIndex = 0;
  const entries = [];

  for (const line of lines) {
    if (!line || !line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch (_error) {
      continue;
    }
    if (!record || typeof record !== "object") continue;
    recordIndex += 1;

    if (record.type === "session") {
      sessionId = firstNonEmpty(record.id) || sessionId;
      cwd = firstNonEmpty(record.cwd) || cwd;
      headerCreatedAt = parseTimestampMs(record.createdAt);
      continue;
    }
    if (record.type === "request/context") {
      const data = record.data && typeof record.data === "object" ? record.data : {};
      model = firstNonEmpty(data.model) || model;
      provider = firstNonEmpty(data.provider) || provider;
      continue;
    }
    if (record.type === "request/header") {
      const config = record.data?.header?.config;
      if (config && typeof config === "object") {
        model = firstNonEmpty(config.model) || model;
        provider = firstNonEmpty(config.provider) || provider;
      }
      continue;
    }
    if (record.type !== "assistant/message") continue;

    const usage = record.data?.message?.usage;
    const input = toNonNegativeInt(usage?.prompt_tokens);
    const output = toNonNegativeInt(usage?.completion_tokens);
    if (input === 0 && output === 0) continue;

    const timestampMs = parseTimestampMs(record.time) || headerCreatedAt;
    if (!timestampMs) continue;

    const eventSeq = Number.isInteger(record.seq) ? record.seq : recordIndex;
    const entryId = `${sessionId}:${eventSeq}`;
    const data = {
      role: "assistant",
      tokens: {
        input,
        output,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      },
      time: { created: timestampMs, completed: timestampMs },
    };
    if (model) data.modelID = model;
    if (provider) data.providerID = provider;
    if (cwd) data.path = { cwd };
    entries.push({ id: entryId, sessionID: sessionId, data });
  }
  return entries;
}

async function parseOfficeRaccoonIncremental({
  sessionFiles,
  cursors,
  queuePath,
  projectQueuePath,
  onProgress,
  env = process.env,
  ...rest
}) {
  const files = Array.isArray(sessionFiles)
    ? sessionFiles
    : resolveOfficeRaccoonSessionFiles({ env });
  const totals = { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
  for (let index = 0; index < files.length; index += 1) {
    const filePath = files[index];
    const dbMessages = readOfficeRaccoonSessionMessages(filePath);
    if (dbMessages.length === 0) continue;
    const result = await parseOpencodeDbIncremental({
      dbMessages,
      dbPath: filePath,
      cursors,
      queuePath,
      projectQueuePath,
      source: "office-raccoon",
      cursorKey: "officeRaccoon",
      ...rest,
    });
    totals.recordsProcessed += result.messagesProcessed || 0;
    totals.eventsAggregated += result.eventsAggregated || 0;
    totals.bucketsQueued += result.bucketsQueued || 0;
    if (typeof onProgress === "function") {
      onProgress({
        index: index + 1,
        total: files.length,
        recordsProcessed: totals.recordsProcessed,
        eventsAggregated: totals.eventsAggregated,
        bucketsQueued: totals.bucketsQueued,
      });
    }
  }
  return totals;
}

module.exports = {
  resolveOfficeRaccoonHome,
  resolveOfficeRaccoonSessionsDir,
  resolveOfficeRaccoonSessionFiles,
  readOfficeRaccoonSessionMessages,
  parseOfficeRaccoonIncremental,
};
