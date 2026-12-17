const crypto = require("node:crypto");
const fssync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseOpencodeDbIncremental } = require("./rollout");

// ── AutoClaw / 智谱澳龙 (`~/.openclaw-autoclaw`, `~/.autoclaw`) ──────────────
//
// AutoClaw is an OpenClaw-family desktop agent. Its sessions use the OpenClaw
// JSONL transcript format under `agents/<agentId>/sessions/*.jsonl`; assistant
// messages carry OpenClaw-shaped `message.usage` (`input`, `output`, `cacheRead`,
// `cacheWrite`, `totalTokens`). The session cwd points at the agent's internal
// workspace, so project attribution walks absolute paths found in tool-call
// arguments up to the nearest repository marker. Entries are converted to the
// shared OpenCode message shape so the incremental kernel handles dedup and
// half-hour bucketing.

const REPO_MARKERS = [
  ".git",
  ".hg",
  ".svn",
  "package.json",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "settings.gradle",
  "go.mod",
  "Cargo.toml",
  "pyproject.toml",
  "composer.json",
  "Gemfile",
];

function expandOverride(value, home) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) return "";
  const expanded = trimmed.startsWith("~") ? path.join(home, trimmed.slice(1)) : trimmed;
  return path.resolve(expanded);
}

function resolveAutoclawRoots({ home = os.homedir(), env = process.env } = {}) {
  const override = expandOverride(
    env.TOKENUSAGE_AUTOCLAW_HOME || env.AUTOCLAW_STATE_DIR,
    home,
  );
  if (override) return [override];
  const roots = [
    path.join(home, ".autoclaw"),
    path.join(home, ".openclaw-autoclaw"),
  ];
  try {
    for (const entry of fssync.readdirSync(home, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (/^\.autoclaw-.+/.test(entry.name) || /^\.openclaw-autoclaw(?:-.+)?$/.test(entry.name)) {
        roots.push(path.join(home, entry.name));
      }
    }
  } catch (_error) {
    // ignore unreadable home
  }
  return [...new Set(roots)];
}

function resolveAutoclawSessionFiles({
  home = os.homedir(),
  env = process.env,
  roots: providedRoots,
} = {}) {
  const roots = Array.isArray(providedRoots)
    ? providedRoots
    : resolveAutoclawRoots({ home, env });
  const files = [];
  for (const root of roots) {
    const agentsDir = path.join(root, "agents");
    if (!fssync.existsSync(agentsDir)) continue;
    let agents = [];
    try {
      agents = fssync.readdirSync(agentsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    } catch (_error) {
      continue;
    }
    for (const agent of agents) {
      const sessionsDir = path.join(agentsDir, agent.name, "sessions");
      if (!fssync.existsSync(sessionsDir)) continue;
      let names = [];
      try {
        names = fssync.readdirSync(sessionsDir);
      } catch (_error) {
        continue;
      }
      for (const name of names) {
        if (!name.endsWith(".jsonl")) continue;
        const filePath = path.join(sessionsDir, name);
        try {
          if (fssync.statSync(filePath).isFile()) files.push(filePath);
        } catch (_error) {
          // ignore unreadable entries
        }
      }
    }
  }
  return [...new Set(files)].sort((a, b) => a.localeCompare(b));
}

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const fields = {};
  for (const field of ["input", "cacheRead", "cacheWrite", "output"]) {
    const raw = usage[field];
    if (raw === undefined) {
      fields[field] = 0;
      continue;
    }
    if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
      return null;
    }
    fields[field] = raw;
  }
  // OpenClaw (and AutoClaw) follow the OpenAI convention where `input`
  // includes cached reads; subtract once so the queue columns stay disjoint.
  const uncachedInput = Math.max(0, fields.input - fields.cacheRead);
  if (uncachedInput + fields.cacheRead + fields.cacheWrite + fields.output === 0) return null;
  return {
    input: uncachedInput,
    output: fields.output,
    reasoning: 0,
    cache: { read: fields.cacheRead, write: fields.cacheWrite },
  };
}

function coerceTimestampMs(value) {
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  return null;
}

const WIN_PATH = /[A-Za-z]:[\\/][^\s"'`|<>]+/g;
const UNIX_PATH = /\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._@-]+)+/g;

function isWithinRoot(target, root) {
  const rel = path.relative(path.normalize(root), path.normalize(target));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function isRepoRoot(dir) {
  for (const marker of REPO_MARKERS) {
    if (fssync.existsSync(path.join(dir, marker))) return true;
  }
  return false;
}

function autoclawProjectPathForPath(rawPath, roots) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  const collapsed = rawPath.replace(/\\\\/g, "\\").trim().replace(/[\\/]+$/, "");
  if (!collapsed || !path.isAbsolute(collapsed)) return null;
  const normalized = path.normalize(collapsed);
  if (roots.some((root) => isWithinRoot(normalized, root))) return null;

  let current = normalized;
  while (true) {
    if (isRepoRoot(current)) return current;
    const parent = path.dirname(current);
    if (!parent || parent === current) return null;
    current = parent;
  }
}

function collectStrings(value, out, depth = 0) {
  if (depth > 4) return;
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, depth + 1);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, out, depth + 1);
  }
}

function autoclawProjectPathFromMessage(message, roots) {
  const msg = message && typeof message === "object" ? message : null;
  if (!msg || !Array.isArray(msg.content)) return null;
  const strings = [];
  for (const item of msg.content) {
    if (!item || typeof item !== "object" || item.type !== "toolCall") continue;
    collectStrings(item.arguments, strings);
    collectStrings(item.partialArgs, strings);
  }
  if (strings.length === 0) return null;

  const counts = new Map();
  for (const value of strings) {
    for (const match of value.match(WIN_PATH) || []) {
      const project = autoclawProjectPathForPath(match, roots);
      if (project) counts.set(project, (counts.get(project) || 0) + 1);
    }
    for (const match of value.match(UNIX_PATH) || []) {
      const project = autoclawProjectPathForPath(match, roots);
      if (project) counts.set(project, (counts.get(project) || 0) + 1);
    }
  }
  if (counts.size === 0) return null;
  let best = null;
  let bestCount = 0;
  for (const [project, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== null && project < best)) {
      best = project;
      bestCount = count;
    }
  }
  return best;
}

function readAutoclawSessionMessages(filePath, { roots = [] } = {}) {
  if (!filePath || !fssync.existsSync(filePath)) return [];
  let raw;
  try {
    raw = fssync.readFileSync(filePath, "utf8");
  } catch (_error) {
    return [];
  }
  const sessionId = path.basename(filePath, ".jsonl");
  const entries = [];
  let lastProject = null;
  const lines = raw.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || !line.includes('"usage"')) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch (_error) {
      continue;
    }
    if (!record || typeof record !== "object" || record.type !== "message") continue;
    const msg = record.message;
    if (!msg || msg.role !== "assistant") continue;
    const tokens = normalizeUsage(msg.usage);
    if (!tokens) continue;
    const timestampMs =
      coerceTimestampMs(record.timestamp) ?? coerceTimestampMs(msg.timestamp);
    if (!timestampMs) continue;
    const fromTools = autoclawProjectPathFromMessage(msg, roots);
    if (fromTools) lastProject = fromTools;
    const projectPath = fromTools || lastProject;
    const model =
      (typeof msg.model === "string" && msg.model.trim()) ||
      (typeof record.model === "string" && record.model.trim()) ||
      "unknown";
    const lineHash = crypto
      .createHash("sha1")
      .update(`${index}:${line.trim()}`)
      .digest("hex")
      .slice(0, 16);
    const data = {
      role: "assistant",
      modelID: model,
      tokens,
      time: { created: timestampMs, completed: timestampMs },
    };
    if (projectPath) data.path = { cwd: projectPath };
    entries.push({
      id: `${sessionId}:${index}:${lineHash}`,
      sessionID: sessionId,
      data,
    });
  }
  return entries;
}

async function parseAutoclawIncremental({
  sessionFiles,
  cursors,
  queuePath,
  projectQueuePath,
  onProgress,
  home = os.homedir(),
  env = process.env,
  roots: providedRoots,
  ...rest
}) {
  const roots = Array.isArray(providedRoots)
    ? providedRoots
    : resolveAutoclawRoots({ home, env });
  const files = Array.isArray(sessionFiles)
    ? sessionFiles
    : resolveAutoclawSessionFiles({ home, env, roots });
  const totals = { recordsProcessed: 0, eventsAggregated: 0, bucketsQueued: 0 };
  for (let index = 0; index < files.length; index += 1) {
    const filePath = files[index];
    const dbMessages = readAutoclawSessionMessages(filePath, { roots });
    if (dbMessages.length === 0) continue;
    const result = await parseOpencodeDbIncremental({
      dbMessages,
      dbPath: filePath,
      cursors,
      queuePath,
      projectQueuePath,
      source: "autoclaw",
      cursorKey: "autoclaw",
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
  resolveAutoclawRoots,
  resolveAutoclawSessionFiles,
  autoclawProjectPathForPath,
  autoclawProjectPathFromMessage,
  readAutoclawSessionMessages,
  parseAutoclawIncremental,
};
