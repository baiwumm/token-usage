import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DEFAULT_SUPABASE_VERSION,
  buildPreflightCommand,
  parsePreflightArgs,
  parseWithRemoteUrl,
  redactUrlCredentials,
} from "../admin/preflight-migrations.mjs";
import {
  RESET_MIGRATION_NAME,
  assertDisposableTarget,
  buildPsqlArgs,
  listMigrationFiles,
  migrationVersion,
  parseRehearsalArgs,
  selectPendingMigrations,
} from "../admin/migration-rehearsal.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIGRATIONS_DIR = join(REPO_ROOT, "supabase", "migrations");
const PREFLIGHT_SQL_PATH = join(REPO_ROOT, "supabase", "checks", "pre-migration-preflight.sql");
const PREFLIGHT_SCRIPT = join(REPO_ROOT, "scripts", "admin", "preflight-migrations.mjs");
const REHEARSAL_SCRIPT = join(REPO_ROOT, "scripts", "admin", "migration-rehearsal.mjs");

function runNode(script, args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 30_000,
  });
}

function stripSqlCommentsAndLiterals(sql) {
  // Remove line comments, block comments, dollar-quoted bodies' inner strings first via state machine:
  // We only want to prove no top-level DDL/DML is executed inside the DO block's PL/pgSQL statements.
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ")
    .replace(/'(?:[^']|'')*'/g, "''");
}

test("migrations have unique 14-digit prefixes and consistent ordering", () => {
  const files = readdirSync(MIGRATIONS_DIR).filter((n) => n.endsWith(".sql")).sort();
  assert.ok(files.length >= 26, `expected at least 26 migrations, got ${files.length}`);
  const versions = files.map(migrationVersion);
  assert.equal(new Set(versions).size, versions.length, "duplicate migration timestamp prefix");
  assert.deepEqual(files, [...files].sort(), "migrations not sorted lexicographically");
});

test("migrations never wipe usage tables unconditionally", () => {
  for (const file of readdirSync(MIGRATIONS_DIR).filter((n) => n.endsWith(".sql"))) {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    assert.doesNotMatch(sql, /\btruncate\s+(table\s+)?(public\.)?token_usage_hourly\b/i, `${file} truncates usage`);
    assert.doesNotMatch(sql, /\bdelete\s+from\s+(public\.)?token_usage_hourly\s*;/i, `${file} deletes usage without predicate`);
  }
});

test("destructive reset and non-idempotent hourly PK migration are documented non-replay hazards", () => {
  const resetSql = readFileSync(join(MIGRATIONS_DIR, RESET_MIGRATION_NAME), "utf8");
  assert.match(resetSql, /drop\s+table\s+if\s+exists\s+public\.token_public_badges\s*;/i);

  const hourlyPkSql = readFileSync(
    join(MIGRATIONS_DIR, "20261103000000_token_hourly_project_key.sql"),
    "utf8",
  );
  assert.match(hourlyPkSql, /drop\s+constraint\s+token_usage_hourly_pkey\s*;/i);
  assert.doesNotMatch(hourlyPkSql, /drop\s+constraint\s+if\s+exists\s+token_usage_hourly_pkey/i);
});

test("preflight SQL performs no DDL/DML and fails closed with P0001", () => {
  const sql = readFileSync(PREFLIGHT_SQL_PATH, "utf8");
  const stripped = stripSqlCommentsAndLiterals(sql);
  assert.doesNotMatch(stripped, /\b(create|alter|drop|truncate)\s+(table|schema|index|policy|function|trigger)\b/i);
  assert.doesNotMatch(stripped, /\b(insert\s+into|update\s+\w+\s+set|delete\s+from)\b/i);
  assert.match(sql, /errcode\s*=\s*'P0001'/i);
  assert.match(sql, /\[PREFLIGHT BLOCK\]/);
  assert.match(sql, /\[PREFLIGHT PASS\]/);
  for (const id of [
    "badge_reset_replay_guard",
    "badge_reset_schema_drift",
    "hourly_pk_state",
    "hourly_baseline",
    "devices_machine_unique",
    "devices_active_unique",
    "badge_token_last4_length",
    "badge_display_name_length",
    "badge_label_length",
    "badge_page_token",
    "sessions_account_level_source",
    "badge_label_unique_per_user",
    "rls_disabled",
    "avatars_bucket",
  ]) {
    assert.ok(sql.includes(id), `preflight SQL missing check_id ${id}`);
  }
});

test("preflight runner refuses implicit targets and ambiguous combinations", () => {
  assert.throws(() => parsePreflightArgs([]), /--remote|--linked/i);
  assert.throws(() => parsePreflightArgs(["--remote", "a".repeat(20), "--linked"]), /either|not both/i);
  assert.throws(() => parsePreflightArgs(["--remote", "short"]), /--remote must be/i);
  assert.throws(() => parsePreflightArgs(["--remote", "abcdefghijklmnopqrs;drop"]), /unsafe shell|must be/i);
  assert.throws(() => parsePreflightArgs(["--remote", "a".repeat(20), "--supabase-version", "latest"]), /x\.y\.z/i);
  assert.throws(() => parsePreflightArgs(["--unknown-flag"]), /Unknown argument/i);
});

test("preflight command uses --remote=<target>, --yes (not --read-only), never --password, and redacts URLs", () => {
  const ref = "abcdefghijklmnopqrst";
  assert.equal(ref.length, 20);
  const opts = parsePreflightArgs(["--remote", ref]);
  const built = buildPreflightCommand(opts, { cwd: REPO_ROOT });
  assert.ok(built.args.includes("--yes"));
  assert.ok(!built.args.includes("--read-only"), "db query --read-only rejects the preflight DO block");
  const logIdx = built.args.indexOf("--log-level");
  assert.ok(logIdx >= 0 && built.args[logIdx + 1] === "info");
  assert.ok(built.args.includes(`--remote=${ref}`), `expected --remote=${ref} in ${built.args.join(" ")}`);
  assert.ok(!built.args.some((a) => a.startsWith("--password")));
  assert.ok(built.args.includes(`supabase@${DEFAULT_SUPABASE_VERSION}`));

  const secretPw = "Sup3rSecret%40pw";
  const url = `postgresql://postgres.${ref}:${secretPw}@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`;
  const urlOpts = parseWithRemoteUrl(["--remote-url", url, "--print-command"]);
  const urlBuilt = buildPreflightCommand(urlOpts, { cwd: REPO_ROOT });
  assert.ok(urlBuilt.args.includes(`--remote=${url}`));
  assert.ok(urlBuilt.displayCommand.includes("****"));
  assert.ok(!urlBuilt.displayCommand.includes(secretPw), "displayCommand must not leak password");
  assert.equal(redactUrlCredentials("postgresql://u:pass123@localhost:5432/db"), "postgresql://u:****@localhost:5432/db");

  const linkedBuilt = buildPreflightCommand(parsePreflightArgs(["--linked"]), { cwd: REPO_ROOT });
  assert.ok(linkedBuilt.args.includes("--remote"));
  assert.ok(!linkedBuilt.args.some((a) => a.startsWith("--remote=")));
});

test("preflight CLI --print-command and --help never execute the Supabase CLI", () => {
  const ref = "abcdefghijklmnopqrst";
  const dry = runNode(PREFLIGHT_SCRIPT, [
    "--remote",
    ref,
    "--supabase-bin",
    "definitely-missing-supabase-binary-xyz",
    "--print-command",
  ]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.ok(dry.stdout.includes("--yes"));
  assert.ok(!dry.stdout.includes("--read-only"));
  assert.ok(dry.stdout.includes("--remote=" + ref));

  const bad = runNode(PREFLIGHT_SCRIPT, ["--remote", "bad-ref", "--print-command"]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Argument error/i);

  const help = runNode(PREFLIGHT_SCRIPT, ["--help"]);
  assert.equal(help.status, 0);
  assert.ok(help.stdout.includes("SUPABASE_DB_PASSWORD"));
});

test("selectPendingMigrations computes set-difference and never auto-replays reset", () => {
  const all = listMigrationFiles(MIGRATIONS_DIR);
  const fresh = selectPendingMigrations({ allFiles: all, appliedVersions: [] });
  assert.equal(fresh.pending.length, all.length - 1);
  assert.deepEqual(fresh.skippedReset, [RESET_MIGRATION_NAME]);

  const appliedSubset = all
    .map(migrationVersion)
    .filter((v) => v < "20261201000000" && v !== "20261103000000");
  const partial = selectPendingMigrations({ allFiles: all, appliedVersions: appliedSubset });
  assert.deepEqual(
    partial.pending.map((f) => f.slice(0, 14)),
    all
      .map(migrationVersion)
      .filter((v) => v === "20261103000000" || v >= "20261201000000"),
  );

  // Even on a database whose ledger never recorded 20261113000000, incremental runs skip it.
  const ledgerWithoutReset = all.map(migrationVersion).filter((v) => v !== "20261113000000");
  const inc = selectPendingMigrations({ allFiles: all, appliedVersions: ledgerWithoutReset });
  assert.deepEqual(inc.pending, []);
  assert.deepEqual(inc.skippedReset, [RESET_MIGRATION_NAME]);

  // Fresh bootstrap opt-in requires BOTH flags and an empty ledger.
  const oneFlag = selectPendingMigrations({ allFiles: all, appliedVersions: [], includeResetOnFresh: true });
  assert.ok(!oneFlag.pending.includes(RESET_MIGRATION_NAME));
  const bothFlagsDirty = selectPendingMigrations({
    allFiles: all,
    appliedVersions: ["20261024000000"],
    includeResetOnFresh: true,
    allowBadgeResetOnEmptyDatabase: true,
  });
  assert.ok(!bothFlagsDirty.pending.includes(RESET_MIGRATION_NAME));
  const bothFlagsFresh = selectPendingMigrations({
    allFiles: all,
    appliedVersions: [],
    includeResetOnFresh: true,
    allowBadgeResetOnEmptyDatabase: true,
  });
  assert.ok(bothFlagsFresh.pending.includes(RESET_MIGRATION_NAME));
});

test("selectPendingMigrations rejects duplicate versions", () => {
  const dir = mkdtempSync(join(tmpdir(), "mig-dup-"));
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "20261101000000_a.sql"), "select 1;");
    writeFileSync(join(dir, "20261101000000_b.sql"), "select 2;");
    const allFiles = listMigrationFiles(dir);
    assert.throws(() => selectPendingMigrations({ allFiles, appliedVersions: [] }), /Duplicate migration version/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rehearsal target guard hard-refuses hosted hosts, pooler usernames, and non-postgres URLs", () => {
  for (const ok of [
    "postgresql://postgres:pw@127.0.0.1:5432/postgres",
    "postgres://postgres:pw@localhost:5432/postgres",
    "postgresql://postgres:pw@[::1]:5432/postgres",
    "postgresql://postgres:pw@host.docker.internal:5432/rehearsal_a",
  ]) {
    assert.ok(assertDisposableTarget(ok).database);
  }
  for (const bad of [
    "postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres",
    "postgresql://postgres.abcdefghijklmnopqrst:pw@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres",
    "postgresql://postgres.abcdefghijklmnopqrst:pw@127.0.0.1:5432/postgres",
    "https://db.abcdefghijklmnopqr.supabase.co/rest/v1/",
    "postgresql://postgres:pw@192.168.1.50:5432/postgres",
    "",
  ]) {
    assert.throws(() => assertDisposableTarget(bad), /Refusing|Missing|Unsafe/i);
  }
});

test("buildPsqlArgs uses single transaction and ON_ERROR_STOP with safe argv array", () => {
  const url = "postgresql://postgres:pw@127.0.0.1:5432/postgres";
  const a = buildPsqlArgs({ rawUrl: url, file: "/tmp/x.sql" });
  assert.ok(a.includes("--single-transaction"));
  assert.ok(a.includes("ON_ERROR_STOP=1"));
  assert.ok(a.includes("--no-psqlrc"));
  const b = buildPsqlArgs({ rawUrl: url, file: null, singleTransaction: false });
  assert.ok(!b.includes("--single-transaction"));
});

test("rehearsal CLI refuses remote target BEFORE invoking psql even with --yes", () => {
  const res = runNode(REHEARSAL_SCRIPT, [
    "--url",
    "postgresql://postgres:pw@db.abcdefghijklmnopqr.supabase.co:5432/postgres",
    "--yes",
    "--psql",
    "nonexistent-psql-binary-999",
  ]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Refusing non-loopback host/i);
  assert.doesNotMatch(res.stderr, /Failed to run/i);

  const parseBad = () => parseRehearsalArgs(["--existing-through", "20261113"]);
  assert.throws(parseBad, /14-digit/);
  assert.throws(
    () => parseRehearsalArgs(["--url", "postgresql://postgres:pw@127.0.0.1:5432/postgres", "--expect-failure-on", "20261113000000"]),
    /Refusing --expect-failure-on for 20261113000000/,
  );

  const withCleanup = parseRehearsalArgs([
    "--url",
    "postgresql://postgres:pw@127.0.0.1:5432/postgres",
    "--yes",
    "--expect-failure-on",
    "20261126000000",
    "--cleanup-sql",
    "scripts/README.md",
  ]);
  assert.equal(withCleanup.cleanupFile, "scripts/README.md");
  assert.equal(withCleanup.dryRun, false);
});

test("rehearsal dry-run prints plan and never mutates when --yes is absent", () => {
  const res = runNode(REHEARSAL_SCRIPT, [
    "--url",
    "postgresql://postgres:pw@127.0.0.1:5432/postgres",
    "--psql",
    "nonexistent-psql-binary-999",
  ]);
  assert.equal(res.status, 0, res.stderr);
  const json = JSON.parse(res.stdout);
  assert.equal(json.dryRun, true);
  assert.ok(!json.pending.some((f) => f.startsWith("20261113000000_")));
  assert.ok(json.excludedResetFiles.includes(RESET_MIGRATION_NAME));
});
