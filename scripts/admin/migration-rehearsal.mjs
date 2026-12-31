#!/usr/bin/env node
// Migration rehearsal helper for disposable LOCAL databases (docs/migration-recovery.md §3).
//
// Purpose:
//   1. Compute the exact incremental migration set-difference from a ledger (versions) and
//      supabase/migrations/*.sql, always separating 20261113000000_token_public_badges_reset.sql
//      so it is never replayed implicitly on an existing database.
//   2. On an explicitly confirmed loopback disposable database (e.g. `supabase db start` or a
//      throwaway local Postgres), apply pending files with `psql --single-transaction
//      -v ON_ERROR_STOP=1` and record versions into `supabase_migrations.schema_migrations`
//      so a second pass proves incremental no-op behavior and non-replay of the reset.
//
// Hard safety boundaries:
//   - NEVER targets remote / hosted hosts (refuses any non-loopback hostname unconditionally,
//     even with --yes), and refuses pooler usernames of the form `postgres.<project-ref>`.
//   - Requires `--url` AND `--yes` for any execution. `--dry-run` (default when `--yes` is absent)
//     prints the plan without connecting.
//   - Runs `psql` with argv arrays (no shell interpolation).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const MIGRATIONS_DIR = "supabase/migrations";
export const RESET_MIGRATION_PREFIX = "20261113000000_";
export const RESET_MIGRATION_NAME = "20261113000000_token_public_badges_reset.sql";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "host.docker.internal"]);
const VERSION_FILE_RE = /^(\d{14})_.+\.sql$/;
const PROD_POOLER_USER_RE = /^postgres\.[a-z]{20}$/;

export function migrationVersion(filename) {
  const m = VERSION_FILE_RE.exec(path.basename(filename));
  if (!m) throw new Error(`Invalid migration filename (expected YYYYMMDDHHMMSS_name.sql): ${filename}`);
  return m[1];
}

export function listMigrationFiles(dir = path.join(REPO_ROOT, MIGRATIONS_DIR)) {
  const names = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => path.basename(name));
  for (const name of names) migrationVersion(name);
  return names.sort();
}

/**
 * Incremental set-difference policy:
 * - pending = migration files whose 14-digit version is NOT in appliedVersions, sorted by filename.
 * - The 20261113000000 badge-reset migration is NEVER returned in `pending` automatically:
 *   - includeResetOnFresh=true is allowed ONLY when appliedVersions is empty AND caller explicitly
 *     opts in for a clean bootstrap from scratch (and even then requires the caller to pass
 *     allowBadgeResetOnEmptyDatabase=true after confirming there are no badge tables to preserve).
 */
export function selectPendingMigrations({
  allFiles,
  appliedVersions = [],
  includeResetOnFresh = false,
  allowBadgeResetOnEmptyDatabase = false,
}) {
  const applied = new Set(appliedVersions.map(String));
  const sorted = [...allFiles].sort();
  const pending = [];
  const skippedReset = [];
  const pendingVersions = new Set();

  for (const file of sorted) {
    const version = migrationVersion(file);
    if (applied.has(version)) continue;
    const isReset = path.basename(file).startsWith(RESET_MIGRATION_PREFIX);
    if (isReset && pendingVersions.has(version)) {
      skippedReset.push(file);
      continue;
    }
    if (isReset) {
      // Timestamp uniqueness check: refuse a second migration sharing the same version prefix.
      const dup = sorted.filter((other) => migrationVersion(other) === version);
      if (dup.length > 1) {
        throw new Error(`Duplicate migration version ${version}: ${dup.join(", ")}`);
      }
      if (includeResetOnFresh && applied.size === 0 && allowBadgeResetOnEmptyDatabase) {
        pending.push(file);
        pendingVersions.add(version);
      } else {
        skippedReset.push(file);
      }
      continue;
    }
    if (pendingVersions.has(version)) {
      throw new Error(`Duplicate migration version ${version}`);
    }
    pending.push(file);
    pendingVersions.add(version);
  }

  return { pending, skippedReset };
}

export function assertDisposableTarget(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) {
    throw new Error("Missing --url <postgres-url> for the disposable local database.");
  }
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error("--url is not a valid URL.");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") {
    throw new Error(`Refusing protocol ${u.protocol}: expected postgresql://`);
  }
  const host = u.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `Refusing non-loopback host "${u.hostname}". Rehearsal only runs against a disposable local database ` +
        `(127.0.0.1 / localhost / host.docker.internal), never a hosted or remote instance.`,
    );
  }
  if (PROD_POOLER_USER_RE.test(decodeURIComponent(u.username))) {
    throw new Error("Refusing pooler user `postgres.<project-ref>`: that is a hosted pooler identity.");
  }
  const dbName = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (!dbName || /[\s;"'`\\]/.test(dbName)) {
    throw new Error(`Unsafe or missing database name in --url: "${dbName}"`);
  }
  return { host, database: dbName, redactedUrl: u.toString().replace(/:\/\/([^:/@]+):[^@]+@/, "://$1:****@") };
}

export function buildPsqlArgs({ rawUrl, file, singleTransaction = true, extra = [] }) {
  const args = ["--no-psqlrc", "--no-password", "-v", "ON_ERROR_STOP=1"];
  if (singleTransaction) args.push("--single-transaction");
  args.push(...extra, "--dbname", rawUrl);
  if (file) args.push("-f", file);
  return args;
}

export function parseRehearsalArgs(argv) {
  const opts = {
    help: false,
    url: null,
    yes: false,
    dryRun: false,
    skipReset: true,
    includeResetOnFresh: false,
    bootstrapReset: false,
    psqlBin: process.env.PSQL_BIN || "psql",
    seedFile: null,
    cleanupFile: null,
    verifyFile: null,
    existingThrough: null,
    exclude: [],
    expectFailureOn: [],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`Missing value for ${a}`);
      return argv[i];
    };
    if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--url") opts.url = next();
    else if (a.startsWith("--url=")) opts.url = a.slice(6);
    else if (a === "--yes") opts.yes = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--include-reset-on-fresh") opts.includeResetOnFresh = true;
    else if (a === "--allow-reset-bootstrap") opts.bootstrapReset = true;
    else if (a === "--psql") opts.psqlBin = next();
    else if (a === "--seed-sql") opts.seedFile = next();
    else if (a === "--cleanup-sql") opts.cleanupFile = next();
    else if (a === "--verify-sql") opts.verifyFile = next();
    else if (a === "--existing-through") opts.existingThrough = next();
    else if (a === "--exclude") opts.exclude.push(...next().split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--expect-failure-on") opts.expectFailureOn.push(...next().split(",").map((s) => s.trim()).filter(Boolean));
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (opts.existingThrough !== null && !/^\d{14}$/.test(opts.existingThrough)) {
    throw new Error("--existing-through must be a 14-digit migration version (YYYYMMDDHHMMSS).");
  }
  for (const v of [...opts.exclude, ...opts.expectFailureOn]) {
    if (!/^\d{14}$/.test(v)) throw new Error(`Expected 14-digit version in filter, got ${v}`);
  }
  if (opts.expectFailureOn.includes(RESET_MIGRATION_PREFIX.slice(0, 14))) {
    throw new Error(
      `Refusing --expect-failure-on for ${RESET_MIGRATION_PREFIX.slice(0, 14)} (badge reset DROPs token_public_badges): ` +
        "a reset script that succeeds on replay destroys rehearsal data even on a local DB.",
    );
  }
  if (!opts.yes) opts.dryRun = true;
  return opts;
}

function runPsql(psqlBin, args, { stdio = "pipe" } = {}) {
  const res = spawnSync(psqlBin, args, { encoding: "utf8", stdio, shell: false, timeout: 120_000 });
  if (res.error) {
    throw new Error(
      `Failed to run ${psqlBin}: ${res.error.message}. Install PostgreSQL client (psql) or pass --psql <path>.`,
    );
  }
  if (res.status !== 0) {
    throw new Error(`psql exited ${res.status}:\n${(res.stderr || res.stdout || "").trim()}`);
  }
  return (res.stdout || "").trim();
}

export function ensureLedgerSql() {
  return [
    "CREATE SCHEMA IF NOT EXISTS supabase_migrations;",
    "CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (",
    "  version text PRIMARY KEY,",
    "  statements text[],",
    "  name text",
    ");",
  ].join("\n");
}

export function recordAppliedSql(file) {
  const version = migrationVersion(file);
  const name = path.basename(file).replace(/\.sql$/, "").replace(/^(\d{14})_/, "");
  return `INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('${version}', '${name}') ON CONFLICT (version) DO NOTHING;`;
}

export function readAppliedVersionsFromDb(psqlBin, rawUrl) {
  const exists = runPsql(psqlBin, buildPsqlArgs({
    rawUrl,
    file: null,
    extra: ["-t", "-A", "-c", "SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL;"],
  })).trim();
  if (exists !== "t") return [];
  const out = runPsql(psqlBin, buildPsqlArgs({
    rawUrl,
    file: null,
    extra: ["-t", "-A", "-c", "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;"],
  }));
  return out ? out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
}

const USAGE = `Disposable local migration rehearsal (never touches hosted databases)

Usage:
  node scripts/admin/migration-rehearsal.mjs --url postgresql://postgres:postgres@127.0.0.1:5432/postgres
  node scripts/admin/migration-rehearsal.mjs --url ... --yes [--seed-sql seed.sql] [--expect-failure-on <ver,...>] [--cleanup-sql cleanup.sql] [--verify-sql assert.sql] [--include-reset-on-fresh --allow-reset-bootstrap]

Safety:
  - Without --yes (or with --dry-run), prints only the computed plan (set-difference).
  - With --yes, refuses ANY non-loopback host or hosted pooler username unconditionally.
  - 20261113000000_token_public_badges_reset.sql is NEVER applied implicitly on existing DBs.
  - Pass --include-reset-on-fresh --allow-reset-bootstrap ONLY for a brand-new empty DB bootstrap.
`;

export function main(argv = process.argv.slice(2)) {
  const opts = parseRehearsalArgs(argv);
  if (opts.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!opts.url) throw new Error("Pass --url for a disposable local database (see --help).");

  const target = assertDisposableTarget(opts.url);
  const allFiles = listMigrationFiles();
  const sqlFilePath = (f) => path.join(REPO_ROOT, MIGRATIONS_DIR, path.basename(f));

  for (const [label, file] of [
    ["--seed-sql", opts.seedFile],
    ["--cleanup-sql", opts.cleanupFile],
    ["--verify-sql", opts.verifyFile],
  ]) {
    if (file && !fs.existsSync(path.resolve(file))) {
      throw new Error(`${label} file not found: ${file}`);
    }
  }

  if (opts.dryRun) {
    // Best-effort ledger read only when ledger table exists and psql is reachable; never writes.
    let applied = [];
    try {
      applied = readAppliedVersionsFromDb(opts.psqlBin, opts.url);
    } catch {
      applied = [];
    }
    const plan = selectPendingMigrations({
      allFiles,
      appliedVersions: applied,
      includeResetOnFresh: opts.includeResetOnFresh,
      allowBadgeResetOnEmptyDatabase: opts.bootstrapReset,
    });
    process.stdout.write(
      JSON.stringify(
        {
          dryRun: true,
          target: { host: target.host, database: target.database },
          totalMigrationFiles: allFiles.length,
          appliedInLedger: applied.length,
          pending: plan.pending,
          excludedResetFiles: plan.skippedReset,
        },
        null,
        2,
      ) + "\n",
    );
    process.stderr.write("\nDry run (no SQL executed). Re-run with --yes to execute on this disposable loopback DB.\n");
    return 0;
  }

  const excludeSet = new Set(opts.exclude);
  const applyOne = (f) => {
    process.stdout.write(`[rehearsal] Applying ${f} ...\n`);
    runPsql(opts.psqlBin, buildPsqlArgs({ rawUrl: opts.url, file: sqlFilePath(f) }), { stdio: "inherit" });
    runPsql(opts.psqlBin, buildPsqlArgs({
      rawUrl: opts.url,
      file: null,
      extra: ["-c", recordAppliedSql(f)],
    }));
  };

  process.stdout.write(`[rehearsal] Target verified disposable loopback DB: ${target.database} on ${target.host}\n`);
  runPsql(opts.psqlBin, buildPsqlArgs({
    rawUrl: opts.url,
    file: null,
    extra: ["-c", ensureLedgerSql()],
  }));

  // Optional baseline: mark migrations already present in an existing instance as applied
  // so we rehearse ONLY the incremental delta from `existingThrough` onward.
  if (opts.existingThrough !== null) {
    for (const f of allFiles) {
      if (migrationVersion(f) <= opts.existingThrough) {
        runPsql(opts.psqlBin, buildPsqlArgs({
          rawUrl: opts.url,
          file: null,
          extra: ["-c", recordAppliedSql(f)],
        }));
      }
    }
    // Note: `--existing-through` assumes the schema state at that version is ALREADY present
    // on the target DB (e.g. restored from a backup taken at that version). It does NOT build
    // an earlier schema by skipping files on an empty database.
  }

  let applied = readAppliedVersionsFromDb(opts.psqlBin, opts.url);
  const plan1 = selectPendingMigrations({
    allFiles,
    appliedVersions: applied,
    includeResetOnFresh: opts.includeResetOnFresh,
    allowBadgeResetOnEmptyDatabase: opts.bootstrapReset,
  });

  for (const f of plan1.pending) {
    if (!excludeSet.has(migrationVersion(f))) applyOne(f);
  }

  if (opts.seedFile) {
    process.stdout.write(`[rehearsal] Seeding staged pre-upgrade state from ${opts.seedFile}\n`);
    runPsql(opts.psqlBin, buildPsqlArgs({
      rawUrl: opts.url,
      file: path.resolve(opts.seedFile),
      // Seed runs with ON_ERROR_STOP=1 + --single-transaction: valid staged state must commit cleanly,
      // or an error rolls back and aborts the rehearsal.
    }), { stdio: "inherit" });
  }

  if (opts.expectFailureOn.length > 0) {
    for (const v of opts.expectFailureOn) {
      const f = allFiles.find((name) => migrationVersion(name) === v);
      if (!f) throw new Error(`--expect-failure-on version not found: ${v}`);
      process.stdout.write(`[rehearsal] Expecting ${f} to FAIL and roll back atomically ...\n`);
      const res = spawnSync(opts.psqlBin, buildPsqlArgs({ rawUrl: opts.url, file: sqlFilePath(f) }), {
        encoding: "utf8",
        shell: false,
        timeout: 120_000,
      });
      if (res.status === 0) {
        throw new Error(`Expected ${f} to fail, but it exited 0!`);
      }
      process.stdout.write(`[rehearsal] Observed expected failure (exit ${res.status}): ${(res.stderr || "").split(/\r?\n/).find((l) => l.includes("ERROR:")) || "migration aborted"}\n`);
      // Do NOT record failed version into ledger — matches Supabase transactional migration behavior.
    }
  }

  // Optional operator-approved remediation step (only after proving the dirty-data failure above).
  if (opts.cleanupFile) {
    process.stdout.write(`[rehearsal] Applying staged cleanup/remediation from ${opts.cleanupFile}\n`);
    runPsql(opts.psqlBin, buildPsqlArgs({
      rawUrl: opts.url,
      file: path.resolve(opts.cleanupFile),
    }), { stdio: "inherit" });
  }

  // Pass 2: apply remaining held-back / incremental migrations.
  applied = readAppliedVersionsFromDb(opts.psqlBin, opts.url);
  const plan2 = selectPendingMigrations({
    allFiles,
    appliedVersions: applied,
    includeResetOnFresh: false,
    allowBadgeResetOnEmptyDatabase: false,
  });
  for (const f of plan2.pending) applyOne(f);

  if (opts.verifyFile) {
    process.stdout.write(`[rehearsal] Running verification assertions ${opts.verifyFile}\n`);
    runPsql(opts.psqlBin, buildPsqlArgs({ rawUrl: opts.url, file: path.resolve(opts.verifyFile) }), { stdio: "inherit" });
  }

  // Pass 3: confirm steady-state no-op plan is empty.
  applied = readAppliedVersionsFromDb(opts.psqlBin, opts.url);
  const plan3 = selectPendingMigrations({
    allFiles,
    appliedVersions: applied,
    includeResetOnFresh: false,
    allowBadgeResetOnEmptyDatabase: false,
  });
  if (plan3.pending.length > 0) {
    // Only allowed when the caller intentionally held versions back and did not clean/re-run.
    process.stderr.write(`[rehearsal] WARN: versions still pending after pass 2: ${plan3.pending.join(", ")}\n`);
  }
  process.stdout.write(`[rehearsal] DONE: reset guard active (${plan1.skippedReset.length} file(s) excluded from automatic incremental set).\n`);
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  try {
    process.exit(main());
  } catch (err) {
    process.stderr.write(`[rehearsal] FAILED: ${err.message}\n`);
    process.exit(1);
  }
}
