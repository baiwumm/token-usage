#!/usr/bin/env node
// Read-only pre-migration preflight runner (docs/migration-recovery.md §2).
//
// Runs supabase/checks/pre-migration-preflight.sql through `supabase db query`
// against an explicitly named remote target. Never connects implicitly, never
// runs DDL/DML, and exits non-zero when the SQL raises its aggregated P0001
// BLOCK exception (or when the CLI fails to connect).
//
// `--read-only` is deliberately NOT passed: `supabase db query --read-only`
// only allows SELECT/WITH/VALUES/TABLE/SHOW/EXPLAIN (verified on 3.4.0 and
// 3.8.0) and rejects the preflight's single read-only DO block. Read-only
// safety comes from the SQL file itself (SELECT-only DO block, locked by
// scripts/ci/migration-safety.test.mjs); `--yes` lets a hosted target run
// non-interactively. `db query` does not surface RAISE NOTICE, so the exit
// code is the only CLI signal (0 = no BLOCK, non-zero = BLOCK or failure);
// per-check INFO/WARN output is read in the Dashboard SQL Editor (§2.2).
//
// Usage:
//   node scripts/admin/preflight-migrations.mjs --remote <20-char-ref> --print-command
//   node scripts/admin/preflight-migrations.mjs --remote postgresql://postgres.<ref>:<url-encoded-pw>@aws-0-<region>.pooler.supabase.com:5432/postgres
//   node scripts/admin/preflight-migrations.mjs --linked          # uses supabase/.temp/project-ref
//   node scripts/admin/preflight-migrations.mjs --help
//
// Password hygiene: pass the DB password via SUPABASE_DB_PASSWORD in the environment
// (read natively by the Supabase CLI when --remote is a ref/linked project and no
// --password flag is given), or embed a URL-encoded password inside a pooler URL.
// This wrapper never adds `--password` to argv, so secrets stay out of command lines.
// Note: when `--remote=<url>` is used, the Supabase CLI ignores `--password` and reads
// the password from the URL itself (verified against supabase@3.4.0 --help).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_SUPABASE_VERSION = "3.4.0";
export const SQL_FILE_RELATIVE = path.join("supabase", "checks", "pre-migration-preflight.sql");
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const REF_RE = /^[a-z]{20}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
// Restrict shell-significant characters when Windows falls back to `shell: true` for npx.cmd.
const UNSAFE_SHELL_CHARS = /[\r\n;&|<>^"'`]/;

function isPoolerUrl(value) {
  if (typeof value !== "string" || /\s/.test(value)) return false;
  if (!value.startsWith("postgresql://") && !value.startsWith("postgres://")) return false;
  try {
    const u = new URL(value);
    return Boolean(u.hostname && u.pathname.length > 1);
  } catch {
    return false;
  }
}

export function redactUrlCredentials(text) {
  return String(text).replace(/(postgres(?:ql)?:\/\/[^:/@\s]+:)[^@\s]+(@)/gi, "$1****$2");
}

export function parsePreflightArgs(argv) {
  const opts = {
    help: false,
    printCommand: false,
    linked: false,
    remote: null,
    supabaseVersion: DEFAULT_SUPABASE_VERSION,
    supabaseBin: process.env.SUPABASE_BIN || null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[i];
    };
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--print-command" || arg === "--dry-run") {
      opts.printCommand = true;
    } else if (arg === "--linked") {
      opts.linked = true;
    } else if (arg === "--remote") {
      opts.remote = next();
    } else if (arg.startsWith("--remote=")) {
      opts.remote = arg.slice("--remote=".length);
    } else if (arg === "--supabase-version") {
      opts.supabaseVersion = next();
    } else if (arg.startsWith("--supabase-version=")) {
      opts.supabaseVersion = arg.slice("--supabase-version=".length);
    } else if (arg === "--supabase-bin") {
      opts.supabaseBin = next();
    } else if (arg.startsWith("--supabase-bin=")) {
      opts.supabaseBin = arg.slice("--supabase-bin=".length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (opts.help) return opts;

  if (opts.linked && opts.remote !== null) {
    throw new Error("Choose either --linked or --remote <target>, not both.");
  }
  if (!opts.linked && !opts.remote) {
    throw new Error("Refusing to guess a target. Pass --remote <project-ref|pooler-url> or --linked (or --help).");
  }
  if (opts.remote !== null) {
    if (UNSAFE_SHELL_CHARS.test(opts.remote)) {
      throw new Error("--remote contains unsafe shell characters. URL-encode special characters in passwords.");
    }
    if (!REF_RE.test(opts.remote) && !isPoolerUrl(opts.remote)) {
      throw new Error(
        "--remote must be a 20-character Supabase project ref or a postgresql:// pooler URL. " +
          "For a named ref without pooler URL, put it in --linked after linking in an isolated worktree.",
      );
    }
  }
  if (!SEMVER_RE.test(opts.supabaseVersion)) {
    throw new Error(`--supabase-version must be x.y.z (got ${opts.supabaseVersion}).`);
  }
  if (opts.supabaseBin && UNSAFE_SHELL_CHARS.test(opts.supabaseBin)) {
    throw new Error("--supabase-bin contains unsafe shell characters.");
  }
  return opts;
}

export function buildPreflightCommand(opts, { cwd = REPO_ROOT } = {}) {
  const sqlPath = path.join(cwd, SQL_FILE_RELATIVE);
  // `--log-level info` keeps CLI diagnostics; `supabase db query` does not print RAISE
  // NOTICE (3.4.0/3.8.0), so the exit code is the gate: SQLSTATE P0001 BLOCK -> non-zero.
  // `--yes` replaces `--read-only` (which rejects the DO block) for non-interactive hosted runs.
  const queryArgs = ["--log-level", "info", "db", "query", "--yes", "--file", sqlPath];
  if (opts.linked) {
    // Bare --remote selects the linked project recorded in supabase/.temp/project-ref.
    queryArgs.push("--remote");
  } else {
    // Always use `--remote=<value>`: `--remote[=<ref>]` is an optional-value flag and
    // does not reliably consume a space-separated positional token.
    queryArgs.push(`--remote=${opts.remote}`);
  }

  let command;
  let args;
  let shell = false;
  if (opts.supabaseBin) {
    command = opts.supabaseBin;
    args = queryArgs;
    shell = process.platform === "win32" && !command.toLowerCase().endsWith(".exe");
  } else {
    command = process.platform === "win32" ? "npx.cmd" : "npx";
    args = ["--yes", `supabase@${opts.supabaseVersion}`, ...queryArgs];
    // Windows cannot spawn .cmd shims without a shell (Node EINVAL).
    shell = process.platform === "win32";
  }

  return {
    command,
    args,
    shell,
    sqlPath,
    displayCommand: redactUrlCredentials(
      [command, ...args.map((a) => (/[\s]/.test(a) ? JSON.stringify(a) : a))].join(" "),
    ),
  };
}

const USAGE = `Read-only pre-migration preflight (supabase/checks/pre-migration-preflight.sql)

Usage:
  node scripts/admin/preflight-migrations.mjs (--remote <target> | --linked) [options]

Target (exactly one required; never defaults silently):
  --remote <target>          20-character Supabase project ref or pooler URL — executed as
                             --remote=<target> (bare --remote= is required by Supabase CLI)
  --remote-url <url>         Synonym for --remote <pooler-url> (explicit URL in shell history).
                             Password in URL must be percent-encoded; redacted in output.
  --linked                   Use the project linked in supabase/.temp/project-ref (bare --remote)

Options:
  --print-command            Print the redacted command and exit 0 WITHOUT running anything
  --dry-run                  Alias for --print-command
  --supabase-version <x.y.z> Supabase CLI version via npx (default ${DEFAULT_SUPABASE_VERSION})
  --supabase-bin <path>      Use a local supabase binary instead of npx (or env SUPABASE_BIN)
  -h, --help                 Show this help

Password:
  Preferred for refs / --linked: export SUPABASE_DB_PASSWORD (read natively by Supabase CLI;
  never placed on the command line). For --remote-url / pooler URL targets, the CLI reads the
  password from the URL itself (its --password flag is ignored for URLs).

Read-only guarantee:
  The SQL file is a single SELECT-only DO block with no DDL/DML (asserted by
  scripts/ci/migration-safety.test.mjs). The runner passes --yes and never --read-only:
  supabase db query --read-only only allows SELECT/WITH/VALUES/TABLE/SHOW/EXPLAIN and
  rejects the DO block. db query does not print RAISE NOTICE, so this wrapper reports only
  the exit code; run the same SQL in the Dashboard SQL Editor for per-check INFO/WARN.

Exit codes: 0 = preflight passed (no BLOCK items); non-zero = blocked or CLI/connection error.
Remediation: docs/migration-recovery.md §2, §4, §5.
`;

// Support --remote-url <url> as an explicit synonym so callers can see in their shell history
// that they passed a URL rather than a bare ref (validated identically).
export function parseWithRemoteUrl(argv) {
  const normalized = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--remote-url") {
      i += 1;
      if (i >= argv.length) throw new Error("Missing value for --remote-url");
      normalized.push("--remote", argv[i]);
    } else if (argv[i].startsWith("--remote-url=")) {
      normalized.push("--remote", argv[i].slice("--remote-url=".length));
    } else {
      normalized.push(argv[i]);
    }
  }
  return parsePreflightArgs(normalized);
}

export function runPreflight(opts, { cwd = REPO_ROOT } = {}) {
  const built = buildPreflightCommand(opts, { cwd });
  if (opts.printCommand) {
    process.stdout.write(`${built.displayCommand}\n`);
    return 0;
  }
  if (!fs.existsSync(built.sqlPath)) {
    process.stderr.write(`Preflight SQL file not found: ${built.sqlPath}\n`);
    return 2;
  }
  process.stderr.write(`[preflight] Running read-only migration preflight on target: ${opts.linked ? "linked project (supabase/.temp/project-ref)" : redactUrlCredentials(opts.remote)}\n`);
  const result = spawnSync(built.command, built.args, {
    cwd,
    stdio: "inherit",
    shell: built.shell,
    env: process.env,
  });
  if (result.error) {
    process.stderr.write(`[preflight] Failed to start Supabase CLI: ${result.error.message}\n`);
    return 1;
  }
  const code = typeof result.status === "number" ? result.status : 1;
  if (code === 0) {
    process.stdout.write("[preflight] PASS: read-only preflight completed with exit code 0 (zero BLOCK items).\n");
  } else {
    process.stderr.write(
      `\n[preflight] BLOCKED or failed (exit code ${code}). Do NOT run migrations yet.\n` +
        `Non-zero means a BLOCK (SQLSTATE P0001) or a CLI/connection error; for per-check ` +
        `[PREFLIGHT ...] lines run the SQL in the Dashboard SQL Editor (docs/migration-recovery.md §2.2).\n` +
        `See docs/migration-recovery.md §2 (inspection SQL) and §5 (remediation). If connection failed, check project ref / SUPABASE_DB_PASSWORD / pooler IPv4 endpoint.\n`,
    );
  }
  return code;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  try {
    const opts = parseWithRemoteUrl(process.argv.slice(2));
    if (opts.help) {
      process.stdout.write(USAGE);
      process.exit(0);
    }
    process.exit(runPreflight(opts));
  } catch (err) {
    process.stderr.write(`[preflight] Argument error: ${err.message}\n\n${USAGE}`);
    process.exit(2);
  }
}
