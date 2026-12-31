"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const { createJsonlSourceParser } = require("./jsonl-source");
const { toNonNegativeInt } = require("./shared");

const QWEN_SOURCE = "qwen";
const QWEN_CURSOR_KEY = "qwen";

function resolveQwenRoots(env = process.env) {
  const explicit =
    typeof env.TOKENUSAGE_QWEN_HOME === "string"
      ? env.TOKENUSAGE_QWEN_HOME.trim()
      : "";
  const dataDir =
    typeof env.QWEN_DATA_DIR === "string" ? env.QWEN_DATA_DIR.trim() : "";
  const roots = explicit
    ? [explicit]
    : dataDir
      ? dataDir
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean)
      : [path.join(os.homedir(), ".qwen")];

  return [...new Set(roots.map((root) => path.resolve(root)))];
}

async function walkJsonl(directory, depth = 0) {
  if (depth > 10) return [];
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkJsonl(fullPath, depth + 1)));
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      files.push(fullPath);
    }
  }

  return files;
}

async function resolveQwenSessionFiles(env = process.env) {
  const files = [];
  for (const root of resolveQwenRoots(env)) {
    const projectsRoot = path.join(root, "projects");
    files.push(...(await walkJsonl(projectsRoot)));
  }

  return [...new Set(files)].sort((a, b) => a.localeCompare(b));
}

function qwenUsageToTotals(usage) {
  if (!usage || typeof usage !== "object") return null;
  const prompt = toNonNegativeInt(usage.promptTokenCount);
  const cached = toNonNegativeInt(usage.cachedContentTokenCount);
  const candidates = toNonNegativeInt(usage.candidatesTokenCount);
  const thoughts = toNonNegativeInt(usage.thoughtsTokenCount);
  const input = Math.max(0, prompt - cached);
  const output = candidates + thoughts;
  const total = input + cached + output;
  if (total === 0) return null;

  return {
    input_tokens: input,
    cached_input_tokens: cached,
    cache_creation_input_tokens: 0,
    output_tokens: output,
    reasoning_output_tokens: thoughts,
    total_tokens: total,
    billable_total_tokens: total,
    total_cost_usd: 0,
    conversation_count: 1,
  };
}

function extractQwenRecord(entry) {
  const totals = qwenUsageToTotals(entry?.usageMetadata || entry?.usage);
  if (!totals) return null;
  const timestamp = entry.timestamp || entry.createdAt || entry.time;
  const model = entry.model || entry.message?.model || entry.modelId;
  const id =
    entry.uuid ||
    entry.id ||
    `${entry.sessionId || ""}:${timestamp}:${model || ""}`;
  if (!timestamp || !id) return null;

  return { id, timestamp, model: model || "unknown", totals };
}

function createQwenParser(deps) {
  return createJsonlSourceParser({
    source: QWEN_SOURCE,
    cursorKey: QWEN_CURSOR_KEY,
    discoverFiles: resolveQwenSessionFiles,
    extractRecord: extractQwenRecord,
    deps,
  });
}

module.exports = {
  QWEN_SOURCE,
  createQwenParser,
  extractQwenRecord,
  qwenUsageToTotals,
  resolveQwenRoots,
  resolveQwenSessionFiles,
};
