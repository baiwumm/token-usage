const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const MAX_FILES = 500;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_MCP_BYTES = 1024 * 1024;
const MAX_DEPTH = 8;
const MCP_SERVER_TOKENS = 200;
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "target",
  "vendor",
]);

function estimateTokens(bytes) {
  return Math.ceil(Math.max(0, bytes) / 4);
}

function isWithin(parent, child) {
  const relative = path.relative(parent, child);

  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function displayPath(filePath, home, projectRoot) {
  if (isWithin(home, filePath)) {
    const relative = path.relative(home, filePath).split(path.sep).join("/");

    return relative ? `~/${relative}` : "~";
  }
  if (isWithin(projectRoot, filePath)) {
    return path.relative(projectRoot, filePath).split(path.sep).join("/") || ".";
  }

  return path.basename(filePath);
}

async function findProjectRoot(cwd) {
  let cursor = path.resolve(cwd);
  for (let index = 0; index < 12; index += 1) {
    try {
      const stat = await fs.stat(path.join(cursor, ".git"));
      if (stat.isDirectory() || stat.isFile()) return cursor;
    } catch {
      // Keep walking; a project without .git still uses cwd as its display root.
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  return path.resolve(cwd);
}

function memoryCandidates(home, cwd) {
  const files = [
    path.join(home, "CLAUDE.md"),
    path.join(home, "AGENTS.md"),
    path.join(home, ".claude", "CLAUDE.md"),
  ];
  let cursor = path.resolve(cwd);
  for (let index = 0; index < 8; index += 1) {
    files.push(path.join(cursor, "CLAUDE.md"), path.join(cursor, "AGENTS.md"));
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  return files;
}

function skillRoots(home, projectRoot, cwd) {
  return [
    path.join(home, ".claude", "skills"),
    path.join(home, ".agents", "skills"),
    path.join(projectRoot, ".claude", "skills"),
    path.join(projectRoot, ".agents", "skills"),
    path.join(cwd, ".claude", "skills"),
    path.join(cwd, ".agents", "skills"),
  ];
}

function mcpCandidates(home, projectRoot, cwd) {
  return [
    path.join(home, ".claude.json"),
    path.join(home, ".cursor", "mcp.json"),
    path.join(home, ".config", "Code", "User", "mcp.json"),
    path.join(projectRoot, ".mcp.json"),
    path.join(projectRoot, ".vscode", "mcp.json"),
    path.join(cwd, ".mcp.json"),
  ];
}

async function measureFile(filePath, kind, state, home, projectRoot, extraTokens = 0) {
  const absolute = path.resolve(filePath);
  if (state.seen.has(absolute)) return;
  if (state.files.length >= MAX_FILES) {
    state.truncated = true;

    return;
  }
  state.seen.add(absolute);
  let stat;
  try {
    stat = await fs.lstat(absolute);
  } catch {
    return;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return;
  if (stat.size > MAX_FILE_BYTES) state.truncated = true;
  state.totalBytes += stat.size;
  if (state.totalBytes > MAX_TOTAL_BYTES) state.truncated = true;
  state.files.push({
    path: displayPath(absolute, home, projectRoot),
    kind,
    bytes: stat.size,
    estimated_tokens: estimateTokens(stat.size) + extraTokens,
  });
}

async function walkSkills(root, state, home, projectRoot, depth = 0) {
  if (depth > MAX_DEPTH || state.files.length >= MAX_FILES) return;
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (state.files.length >= MAX_FILES) {
      state.truncated = true;
      break;
    }
    const fullPath = path.join(root, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walkSkills(fullPath, state, home, projectRoot, depth + 1);
    } else if (entry.isFile() && entry.name.toLowerCase() === "skill.md") {
      await measureFile(fullPath, "skill", state, home, projectRoot);
    }
  }
}

function mcpServerCount(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return 0;
  const servers = value.mcpServers ?? value.servers;

  return servers && typeof servers === "object" && !Array.isArray(servers)
    ? Object.keys(servers).length
    : 0;
}

async function inspectMcpConfig(filePath, state, home, projectRoot) {
  const absolute = path.resolve(filePath);
  if (state.seen.has(absolute)) return;
  let stat;
  try {
    stat = await fs.lstat(absolute);
  } catch {
    return;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return;
  if (stat.size > MAX_MCP_BYTES) {
    state.truncated = true;
    state.invalidMcpConfigs += 1;
    await measureFile(absolute, "mcp", state, home, projectRoot);

    return;
  }
  let raw;
  try {
    raw = await fs.readFile(absolute, "utf8");
  } catch {
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    state.invalidMcpConfigs += 1;
  }
  const count = parsed ? mcpServerCount(parsed) : 0;
  state.mcpServers += count;
  await measureFile(absolute, "mcp", state, home, projectRoot, count * MCP_SERVER_TOKENS);
}

/**
 * Read-only, local-only context overhead estimate. Text files are measured with
 * stat only; their contents never leave this process. MCP JSON is parsed solely
 * to count configured servers and is never returned.
 */
async function collectContextHealth({
  home = os.homedir(),
  cwd = process.cwd(),
  now = () => new Date(),
} = {}) {
  const resolvedHome = path.resolve(home);
  const resolvedCwd = path.resolve(cwd);
  const projectRoot = await findProjectRoot(resolvedCwd);
  const state = {
    files: [],
    seen: new Set(),
    totalBytes: 0,
    truncated: false,
    mcpServers: 0,
    invalidMcpConfigs: 0,
  };

  for (const file of memoryCandidates(resolvedHome, resolvedCwd)) {
    await measureFile(file, "memory", state, resolvedHome, projectRoot);
  }
  for (const root of skillRoots(resolvedHome, projectRoot, resolvedCwd)) {
    await walkSkills(root, state, resolvedHome, projectRoot);
  }
  for (const file of mcpCandidates(resolvedHome, projectRoot, resolvedCwd)) {
    await inspectMcpConfig(file, state, resolvedHome, projectRoot);
  }

  const totals = { memory_tokens: 0, skill_tokens: 0, mcp_tokens: 0 };
  for (const file of state.files) {
    if (file.kind === "memory") totals.memory_tokens += file.estimated_tokens;
    else if (file.kind === "skill") totals.skill_tokens += file.estimated_tokens;
    else totals.mcp_tokens += file.estimated_tokens;
  }
  const topFiles = [...state.files]
    .sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path))
    .slice(0, 10)
    .map((file) => ({ ...file }));

  return {
    generated_at: now().toISOString(),
    fixed_tokens_per_round: totals.memory_tokens + totals.skill_tokens + totals.mcp_tokens,
    totals: {
      ...totals,
      files_scanned: state.files.length,
      memory_files: state.files.filter((file) => file.kind === "memory").length,
      skills: state.files.filter((file) => file.kind === "skill").length,
      mcp_servers: state.mcpServers,
      invalid_mcp_configs: state.invalidMcpConfigs,
    },
    top_files: topFiles,
    truncated: state.truncated,
    notes: [
      "Token counts are estimates based on UTF-8 bytes / 4.",
      `MCP configurations add an estimated ${MCP_SERVER_TOKENS} tokens per configured server.`,
      "File contents are never returned or uploaded.",
    ],
  };
}

module.exports = {
  collectContextHealth,
  estimateTokens,
  MAX_CONTEXT_HEALTH_FILES: MAX_FILES,
  MAX_CONTEXT_HEALTH_FILE_BYTES: MAX_FILE_BYTES,
  MAX_CONTEXT_HEALTH_TOTAL_BYTES: MAX_TOTAL_BYTES,
};
