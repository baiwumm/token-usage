#!/usr/bin/env node
"use strict";

/**
 * Admin user provisioning for a Token Usage deployment (M2).
 *
 * Two modes:
 *   --password  create the account directly with a temporary password
 *               (email_confirm=true — works without reachable mail)
 *   --invite    (default) send a Supabase invite email; the user completes
 *               signup through the link
 *
 *   node scripts/admin/create-user.cjs --email user@example.com
 *   node scripts/admin/create-user.cjs --email user@example.com --password
 *   node scripts/admin/create-user.cjs --email user@example.com --password \
 *     --password-value 'temp-pass-123'
 *
 * Environment (new Supabase key system, legacy names accepted):
 *   NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL)
 *   SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)
 * via env or --env-file (defaults to apps/web/.env.local, then repo root).
 *
 * Fail-closed guards:
 *   - --password and --invite are mutually exclusive;
 *   - --password-value is only valid together with --password (never silently
 *     ignored into sending an invite email);
 *   - a value-taking flag followed by another --flag (or nothing) is a missing
 *     value error, never interpreted as the literal string "--flag".
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const USAGE = "Usage: node scripts/admin/create-user.cjs --email <address> [--password [--password-value <pw>]]";
const VALUED_FLAGS = ["--email", "--password-value", "--redirect-to", "--env-file"];

function defaultBaseDir() {
  return path.resolve(__dirname, "..", "..");
}

function readArg(name, argv = process.argv) {
  const index = argv.indexOf(name);
  if (index < 0 || index + 1 >= argv.length) return null;
  const value = argv[index + 1];
  if (typeof value !== "string" || value.startsWith("--")) return null;
  return value;
}

const hasFlag = (name, argv = process.argv) => argv.includes(name);

function parseEnvFile(text) {
  const values = {};
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) values[key] = value;
  }
  return values;
}

function loadEnv({
  argv = process.argv,
  env = process.env,
  readFileSync = fs.readFileSync,
  existsSync = fs.existsSync,
  baseDir = defaultBaseDir(),
} = {}) {
  const webEnv = path.join(baseDir, "apps", "web", ".env.local");
  const rootEnv = path.join(baseDir, ".env.local");
  const envFile = readArg("--env-file", argv) || (existsSync(webEnv) ? webEnv : rootEnv);
  const merged = {};
  if (existsSync(envFile)) {
    Object.assign(merged, parseEnvFile(readFileSync(envFile, "utf8")));
  }
  // Explicit environment variables win per key over .env file values; never
  // write back into process.env (or a caller-supplied env object).
  for (const [key, value] of Object.entries(env || {})) {
    if (value !== undefined) merged[key] = value;
  }
  const url = String(merged.NEXT_PUBLIC_SUPABASE_URL || merged.SUPABASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const secret = String(merged.SUPABASE_SECRET_KEY || merged.SUPABASE_SERVICE_ROLE_KEY || "")
    .trim()
    .replace(/^["']|["']$/g, "");
  if (!url || !secret) {
    throw new Error(
      "Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (legacy names accepted) via env or --env-file",
    );
  }
  return { url, secret };
}

function parseCreateUserArgs(argv = process.argv) {
  const errors = [];
  for (const flag of VALUED_FLAGS) {
    if (argv.includes(flag) && readArg(flag, argv) === null) {
      errors.push(`Missing value for ${flag}.`);
    }
  }
  const rawEmail = readArg("--email", argv);
  const email = rawEmail ? rawEmail.trim() : null;
  const usePassword = hasFlag("--password", argv);
  const useInvite = hasFlag("--invite", argv);
  const passwordValue = readArg("--password-value", argv);
  const redirectTo = readArg("--redirect-to", argv);
  const envFile = readArg("--env-file", argv);

  if (!email) {
    errors.push(USAGE);
  } else if (!email.includes("@")) {
    errors.push(`Invalid --email address: ${email}`);
  }
  if (usePassword && useInvite) {
    errors.push("Pick one mode: --password OR --invite (default).");
  }
  if (!usePassword && (argv.includes("--password-value") || passwordValue !== null)) {
    errors.push("--password-value requires --password (it is ignored in invite mode).");
  }

  return { email, usePassword, useInvite, passwordValue, redirectTo, envFile, errors };
}

function generateTempPassword(randomBytes = crypto.randomBytes) {
  // 20 chars from an unambiguous 54-char alphabet, prefixed so password policy
  // minimums (length / class mix) never reject it. Rejection sampling: the
  // 54-char alphabet does not divide 256, so bytes >= 54 * 4 (216) are redrawn.
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const limit = 256 - (256 % alphabet.length);
  let suffix = "";
  while (suffix.length < 20) {
    for (const byte of randomBytes(20 - suffix.length)) {
      if (byte >= limit) continue;
      suffix += alphabet[byte % alphabet.length];
      if (suffix.length === 20) break;
    }
  }
  return `tu-${suffix}`;
}

async function supabaseAuth(url, secret, method, endpoint, body, fetchImpl = fetch) {
  const response = await fetchImpl(`${url}/auth/v1/${endpoint}`, {
    method,
    headers: {
      apikey: secret,
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 300) };
  }
  return { status: response.status, data };
}

async function runCreateUser({
  argv = process.argv,
  env = process.env,
  fetchImpl = fetch,
  readFileSync = fs.readFileSync,
  existsSync = fs.existsSync,
  randomBytes = crypto.randomBytes,
  log = console.log,
  error = console.error,
  baseDir = defaultBaseDir(),
} = {}) {
  const args = parseCreateUserArgs(argv);
  if (args.errors.length) {
    for (const message of args.errors) error(message);
    return 1;
  }

  let target;
  try {
    target = loadEnv({ argv, env, readFileSync, existsSync, baseDir });
  } catch (err) {
    error(err.message);
    return 1;
  }
  const { url, secret } = target;
  const { email, usePassword, passwordValue, redirectTo } = args;

  log(`Project: ${url}`);

  try {
    if (usePassword) {
      const password = passwordValue || generateTempPassword(randomBytes);
      const created = await supabaseAuth(
        url,
        secret,
        "POST",
        "admin/users",
        { email, password, email_confirm: true },
        fetchImpl,
      );
      if (created.status === 200 && created.data?.id) {
        log(`Created user ${email} (id ${created.data.id})`);
        log(`Temporary password: ${password}`);
        log("The user can sign in with email+password and should change it later.");
        return 0;
      }
      error(`Failed to create user: HTTP ${created.status} ${JSON.stringify(created.data)}`);
      return 1;
    }

    const invited = await supabaseAuth(
      url,
      secret,
      "POST",
      "invite",
      { email, ...(redirectTo ? { redirect_to: redirectTo } : {}) },
      fetchImpl,
    );
    if (invited.status === 200) {
      log(`Invite email sent to ${email}.`);
      log("The recipient finishes signup through the link in the email.");
      return 0;
    }
    error(`Failed to send invite: HTTP ${invited.status} ${JSON.stringify(invited.data)}`);
    return 1;
  } catch (err) {
    error(err.message);
    return 1;
  }
}

async function main() {
  process.exitCode = await runCreateUser();
}

module.exports = {
  generateTempPassword,
  loadEnv,
  parseCreateUserArgs,
  parseEnvFile,
  runCreateUser,
  supabaseAuth,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  });
}
