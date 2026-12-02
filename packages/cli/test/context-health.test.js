"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  collectContextHealth,
  estimateTokens,
} = require("../src/lib/context-health");
const { parseArgs } = require("../src/commands/doctor");
const { buildDoctorReport } = require("../src/lib/doctor");

async function withTempDir(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tokenusage-context-health-"));
  try {
    await run(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

test("doctor --context-health is opt-in and strictly parsed", () => {
  assert.equal(parseArgs([]).contextHealth, false);
  assert.equal(parseArgs(["--context-health"]).contextHealth, true);
  assert.equal(parseArgs(["--context-health", "--json"]).contextHealth, true);
  assert.throws(() => parseArgs(["--context-health=yes"]), /takes no value/);
});

test("estimates fixed context overhead without returning file contents", async () => {
  await withTempDir(async (root) => {
    const home = path.join(root, "home");
    const project = path.join(root, "project");
    await write(path.join(home, "CLAUDE.md"), "H".repeat(400));
    await write(path.join(project, "AGENTS.md"), "A".repeat(200));
    await write(path.join(project, ".claude", "skills", "one", "SKILL.md"), "S".repeat(800));
    await write(
      path.join(home, ".claude.json"),
      JSON.stringify({ mcpServers: { alpha: { command: "secret-command" }, beta: { command: "other" } } }),
    );

    const report = await collectContextHealth({
      home,
      cwd: project,
      now: () => new Date("2026-12-02T12:00:00.000Z"),
    });

    assert.equal(report.generated_at, "2026-12-02T12:00:00.000Z");
    assert.equal(report.totals.memory_files, 2);
    assert.equal(report.totals.skills, 1);
    assert.equal(report.totals.mcp_servers, 2);
    assert.equal(report.totals.memory_tokens, 150);
    assert.equal(report.totals.skill_tokens, 200);
    assert.equal(report.totals.mcp_tokens, estimateTokens(Buffer.byteLength(JSON.stringify({ mcpServers: { alpha: { command: "secret-command" }, beta: { command: "other" } } }))) + 400);
    assert.equal(report.fixed_tokens_per_round, report.totals.memory_tokens + report.totals.skill_tokens + report.totals.mcp_tokens);
    assert.equal(report.top_files.length, 4);
    assert.equal(report.top_files[0].path, ".claude/skills/one/SKILL.md");
    assert.equal(report.truncated, false);
    assert.equal(JSON.stringify(report).includes("secret-command"), false);
    assert.equal(JSON.stringify(report).includes(root), false);
    assert.equal("content" in report.top_files[0], false);
  });
});

test("keeps only the top ten files and reports invalid MCP configs", async () => {
  await withTempDir(async (root) => {
    const home = path.join(root, "home");
    const project = path.join(root, "project");
    for (let index = 0; index < 12; index += 1) {
      await write(path.join(project, ".agents", "skills", `skill-${index}`, "SKILL.md"), String(index).repeat(100 + index));
    }
    await write(path.join(project, ".mcp.json"), "{not-json");

    const report = await collectContextHealth({ home, cwd: project });

    assert.equal(report.totals.skills, 12);
    assert.equal(report.top_files.length, 10);
    assert.equal(report.totals.invalid_mcp_configs, 1);
    assert.equal(report.totals.mcp_servers, 0);
    for (let index = 1; index < report.top_files.length; index += 1) {
      assert.ok(report.top_files[index - 1].bytes >= report.top_files[index].bytes);
    }
  });
});

test("doctor report carries the context-health sidecar and check", async () => {
  const contextHealth = {
    generated_at: "2026-12-02T12:00:00.000Z",
    fixed_tokens_per_round: 1200,
    totals: {
      memory_tokens: 400,
      skill_tokens: 600,
      mcp_tokens: 200,
      files_scanned: 3,
      memory_files: 1,
      skills: 1,
      mcp_servers: 1,
      invalid_mcp_configs: 0,
    },
    top_files: [],
    truncated: false,
    notes: [],
  };
  const report = await buildDoctorReport({
    runtime: { baseUrl: "http://example.test" },
    fetch: async () => ({ status: 200 }),
    contextHealth,
  });

  assert.equal(report.context_health, contextHealth);
  assert.equal(report.checks.some((check) => check.id === "context.health"), true);
  assert.equal(report.summary.ok >= 1, true);
});

test("missing context files produce an empty report", async () => {
  await withTempDir(async (root) => {
    const report = await collectContextHealth({ home: path.join(root, "home"), cwd: path.join(root, "project") });

    assert.equal(report.fixed_tokens_per_round, 0);
    assert.equal(report.totals.files_scanned, 0);
    assert.deepEqual(report.top_files, []);
    assert.equal(report.truncated, false);
  });
});
