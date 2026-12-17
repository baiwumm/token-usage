const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseOpencodeDbIncremental } = require("./rollout");

// ── WPS Comate (`~/.wpscomate`) ──────────────────────────────────────────────
//
// One append-only JSONL file per agent task session:
//   ~/.wpscomate/agent/task-sessions/*.jsonl
//
// The header line (`type: "session"`) carries the cwd for project attribution.
// Assistant messages embed a usage snapshot (`input` / `output` / `cacheRead` /
// `cacheWrite` / `reasoning`) plus `responseModel` (short name, preferred for
// pricing) and a qualified `model` id. Entries are converted to the shared
// OpenCode message shape so the existing incremental kernel handles per-message
// dedup, half-hour buckets and project attribution.

function resolveWpsComateHome({ home = os.homedir(), env = process.env } = {}) {
  const override =
    (typeof env.TOKENUSAGE_WPS_COMATE_HOME === "string" && env.TOKENUSAGE_WPS_COMATE_HOME.trim()) ||
    (typeof env.WPS_COMATE_HOME === "string" && env.WPS_COMATE_HOME.trim()) ||
    "";
  return override ? path.resolve(override) : path.join(home, ".wpscomate");
}

function resolveWpsComateSessionsDir({ home = os.homedir(), env = process.env } = {}) {
  return path.join(resolveWpsComateHome({ home, env }), "agent", "task-sessions");
}

function resolveWpsComateSessionFiles({ home = os.homedir(), env = process.env } = {}) {
  const dir = resolveWpsComateSessionsDir({ home, env });
  if (!fssync.existsSync(dir)) return [];
  let names = [];
  try {
    names = fssync.readdirSync(dir);
  } catch (_error) {
    return [];
  }
  return names
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => path.join(dir, name))
    .filter((filePath) => {
      try {
        return fssync.statSync(filePath).isFile();
      } catch (_error) {
        return false;
      }
    })
    .sort((a, b) => a.localeCompare(b));
}

function wpsComateModelName(responseModel, qualifiedModel) {
  if (typeof responseModel === "string" && responseModel.trim()) {
    return responseModel.trim();
  }
  if (typeof qualifiedModel === "string" && qualifiedModel.trim()) {
    const segments = qualifiedModel.split("/").filter(Boolean);
    const candidate = segments[2];
    return candidate || qualifiedModel.trim();
  }
  return "wps-comate-unknown";
}

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function parseTimestampMs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return asNumber < 1e12 ? Math.round(asNumber * 1000) : Math.round(asNumber);
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const input = toNonNegativeInt(usage.input);
  const output = toNonNegativeInt(usage.output);
  const cacheRead = toNonNegativeInt(usage.cacheRead);
  const cacheWrite = toNonNegativeInt(usage.cacheWrite);
  const reasoning = toNonNegativeInt(usage.reasoning);
  if (input + output + cacheRead + cacheWrite + reasoning === 0) return null;
  return {
    input,
    output,
    reasoning,
    cache: { read: cacheRead, write: cacheWrite },
  };
}

function readWpsComateSessionMessages(filePath) {
  if (!filePath || !fssync.existsSync(filePath)) return [];
  let raw;
  try {
    raw = fssync.readFileSync(filePath, "utf8");
  } catch (_error) {
    return [];
  }
  const fileTag = path.basename(filePath);
  let sessionId = path.basename(filePath, ".jsonl");
  let cwd = null;
  const entries = [];

  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch (_error) {
      continue;
    }
    if (!record || typeof record !== "object") continue;

    if (record.type === "session") {
      if (typeof record.id === "string" && record.id.trim()) sessionId = record.id.trim();
      if (typeof record.cwd === "string" && record.cwd.trim()) cwd = record.cwd.trim();
      continue;
    }
    if (record.type !== "message") continue;
    const msg = record.message;
    if (!msg || msg.role !== "assistant") continue;
    if (!msg.usage || typeof msg.usage !== "object") continue;
    const entryId = typeof record.id === "string" && record.id.trim() ? record.id.trim() : "";
    if (!entryId) continue;
    const tokens = normalizeUsage(msg.usage);
    if (!tokens) continue;
    const timestampMs =
      parseTimestampMs(msg.timestamp) ?? parseTimestampMs(record.timestamp);
    if (!timestampMs) continue;

    const data = {
      role: "assistant",
      tokens,
      time: { created: timestampMs, completed: timestampMs },
    };
    data.modelID = wpsComateModelName(msg.responseModel, msg.model);
    if (cwd) data.path = { cwd };
    entries.push({
      id: `${fileTag}:${entryId}`,
      sessionID: sessionId,
      data,
    });
  }
  return entries;
}

async function parseWpsComateIncremental({
  sessionFiles,
  cursors,
  queuePath,
  projectQueuePath,
  onProgress,
  home = os.homedir(),
  env = process.env,
  ...rest
}) {
  const files = Array.isArray(sessionFiles)
    ? sessionFiles
    : resolveWpsComateSessionFiles({ home, env });
  const totals = { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
  for (let index = 0; index < files.length; index += 1) {
    const filePath = files[index];
    const dbMessages = readWpsComateSessionMessages(filePath);
    if (dbMessages.length === 0) continue;
    const result = await parseOpencodeDbIncremental({
      dbMessages,
      dbPath: filePath,
      cursors,
      queuePath,
      projectQueuePath,
      source: "wps-comate",
      cursorKey: "wpsComate",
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
  resolveWpsComateHome,
  resolveWpsComateSessionsDir,
  resolveWpsComateSessionFiles,
  wpsComateModelName,
  readWpsComateSessionMessages,
  parseWpsComateIncremental,
};
