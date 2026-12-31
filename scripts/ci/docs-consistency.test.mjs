import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function readRepo(relativePath) {
  return fs.readFileSync(path.join(REPO_ROOT, relativePath), "utf8").replace(/\r\n/g, "\n");
}

function listMigrationFiles() {
  return fs
    .readdirSync(path.join(REPO_ROOT, "supabase", "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

test("deploy-guide migration table matches supabase/migrations 1:1 and states exact count", () => {
  const files = listMigrationFiles();
  assert.ok(files.length > 0, "supabase/migrations must not be empty");
  const guide = readRepo("docs/deploy-guide.md");

  const tableRows = guide
    .split("\n")
    .map((line) => line.match(/^\| `(\d{14}_[^`]+\.sql)` \|/))
    .filter(Boolean)
    .map((match) => match[1]);
  assert.deepEqual(tableRows, files, "docs/deploy-guide.md §2 migration table must list every migration file in filename order");

  const countMatch = guide.match(/全新库共 (\d+) 个/);
  assert.ok(countMatch, "docs/deploy-guide.md must state the fresh-database migration count as 全新库共 N 个");
  assert.equal(Number(countMatch[1]), files.length, "docs/deploy-guide.md migration count drifted from supabase/migrations");
});

test("runbook and demo docs state migration counts matching supabase/migrations", () => {
  const count = listMigrationFiles().length;
  const runbookMatch = readRepo("docs/launch-runbook.md").match(/当前目录共 (\d+) 个迁移文件/);
  assert.ok(runbookMatch, "launch-runbook.md must state 当前目录共 N 个迁移文件");
  assert.equal(Number(runbookMatch[1]), count, "docs/launch-runbook.md migration count drifted");

  const demoMatch = readRepo("docs/demo-instance.md").match(/当前共 (\d+) 个文件/);
  assert.ok(demoMatch, "demo-instance.md must state 当前共 N 个文件");
  assert.equal(Number(demoMatch[1]), count, "docs/demo-instance.md migration count drifted");
});

test("user-facing deploy/upgrade docs never claim blanket migration idempotency and link the recovery runbook", () => {
  const forbiddenClaims = [
    /幂等，可重复跑/,
    /幂等，可重复执行/,
    /迁移幂等、按文件名顺序补跑/,
    /迁移幂等，共/,
    /unapplied migration\*\* \(idempotent\)/i,
  ];
  const guardedDocs = [
    "AGENTS.md",
    "README.md",
    "README.zh-CN.md",
    "docs/deploy-guide.md",
    "docs/launch-runbook.md",
    "docs/demo-instance.md",
    "docs/rewrite-plan.md",
    "apps/landing/src/content/docs/start.mdx",
    "apps/landing/src/content/docs/agent.mdx",
  ];
  for (const rel of guardedDocs) {
    const text = readRepo(rel);
    for (const pattern of forbiddenClaims) {
      assert.doesNotMatch(text, pattern, `${rel} contains misleading blanket-idempotency claim matching ${pattern}`);
    }
  }

  for (const rel of ["docs/deploy-guide.md", "docs/launch-runbook.md", "docs/demo-instance.md", "docs/rewrite-plan.md", "AGENTS.md"]) {
    assert.match(readRepo(rel), /migration-recovery\.md/, `${rel} must link docs/migration-recovery.md`);
  }
});

test("migration-recovery.md relative links resolve and referenced section anchors exist", () => {
  const runbook = readRepo("docs/migration-recovery.md");
  for (const section of ["## §1 ", "## §2 ", "## §3 ", "## §4 ", "## §5 ", "## §6 "]) {
    assert.ok(runbook.includes(section), `docs/migration-recovery.md missing heading starting with ${section.trim()}`);
  }

  const linkPattern = /\]\(([^)#\s]+)(?:#[^)]*)?\)/g;
  for (const match of runbook.matchAll(linkPattern)) {
    const target = match[1];
    if (/^(https?:|mailto:)/.test(target)) continue;
    const resolved = path.resolve(REPO_ROOT, "docs", target);
    assert.ok(fs.existsSync(resolved), `docs/migration-recovery.md has broken relative link: ${target}`);
  }

  for (const script of [
    "scripts/admin/preflight-migrations.mjs",
    "scripts/admin/migration-rehearsal.mjs",
    "supabase/checks/pre-migration-preflight.sql",
  ]) {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, script)), `runbook-referenced file missing: ${script}`);
    assert.ok(runbook.includes(script), `docs/migration-recovery.md should reference ${script}`);
  }
});

test("package.json verify runs test:ci so script regressions gate every build", () => {
  const pkg = JSON.parse(readRepo("package.json"));
  assert.equal(pkg.scripts["test:ci"], "node --test scripts/ci/*.test.mjs");
  assert.ok(pkg.scripts.verify.includes("pnpm test:ci"), "pnpm verify must run pnpm test:ci");
});
