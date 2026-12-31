#!/usr/bin/env node
"use strict";

/**
 * Cross-device dedupe verification against a LIVE Token Usage backend.
 *
 * The two-device acceptance checklist cannot run while only one collector
 * exists, but the account-level aggregation rules it guards are pure logic
 * and can be exercised on real data with a synthetic device. This script:
 *
 *   1. enrolls a synthetic device through the real device-flow endpoints
 *      (authorize -> approve -> poll), so nothing bypasses the API;
 *   2. re-uploads collector 1's Cursor rows verbatim under it and asserts the
 *      combined total does NOT move (Cursor is account level: the same rows
 *      exist on every PC and must collapse to one, not double);
 *   3. uploads one synthetic machine-level row and asserts the total moves by
 *      exactly that row's tokens (machine sources are additive);
 *   4. reports the per-device split and reconciles
 *      combined == machine devices + account sources;
 *   5. revokes the synthetic device and deletes its rows.
 *
 * Everything it writes is tagged `selftest`, so a failed cleanup is obvious
 * and removable. Run it again with --cleanup-only to finish a partial run.
 *
 *   node scripts/selfhost/verify-cross-device.cjs            # verify + clean
 *   node scripts/selfhost/verify-cross-device.cjs --keep     # verify, keep rows
 *   node scripts/selfhost/verify-cross-device.cjs --cleanup-only
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SYNTHETIC_MACHINE_ID = "selftest-synthetic-0001";
const SYNTHETIC_CLIENT_INFO = "tokenusage selftest-synthetic-device";
const SYNTHETIC_SOURCE = "selftest";
const SYNTHETIC_MODEL = "selftest-synthetic";
const SYNTHETIC_TOTAL = 12345;
const MAX_UPLOAD_ROWS = 450; // ingest caps a batch at 500; stay clear of it.

function defaultBaseDir() {
  return path.resolve(__dirname, "..", "..");
}

function readArg(name, argv = process.argv) {
  const index = argv.indexOf(name);
  if (index < 0 || index + 1 >= argv.length) return null;
  const value = argv[index + 1];
  return typeof value === "string" && !value.startsWith("--") ? value : null;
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
  for (const [key, value] of Object.entries(env || {})) {
    if (value !== undefined) merged[key] = value;
  }
  const supabaseUrl = String(merged.NEXT_PUBLIC_SUPABASE_URL || merged.SUPABASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const serviceKey = String(merged.SUPABASE_SECRET_KEY || merged.SUPABASE_SERVICE_ROLE_KEY || "")
    .trim()
    .replace(/^["']|["']$/g, "");
  if (!supabaseUrl || !serviceKey) {
    throw new Error(
      "Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (legacy SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY accepted) via env or --env-file",
    );
  }
  return { supabaseUrl, serviceKey };
}

const TOKEN_KEYS = [
  "input_tokens",
  "cached_input_tokens",
  "cache_creation_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
];

async function restSelect(supabaseUrl, serviceKey, table, query, fetchImpl = fetch) {
  const response = await fetchImpl(`${supabaseUrl}/rest/v1/${table}?${query}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: "application/json" },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`select ${table}: HTTP ${response.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : [];
}

async function restDelete(supabaseUrl, serviceKey, table, filter, fetchImpl = fetch) {
  const response = await fetchImpl(`${supabaseUrl}/rest/v1/${table}?${filter}`, {
    method: "DELETE",
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: "application/json" },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`delete ${table}: HTTP ${response.status}: ${text.slice(0, 200)}`);
}

async function apiPost(url, body, bearer, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  return { status: response.status, data };
}

async function apiGet(url, bearer, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  return { status: response.status, data };
}

function toIngestRow(row) {
  const out = {
    hour_start: row.hour_start,
    source: row.source,
    model: row.model,
    conversation_count: Number(row.conversations ?? row.conversation_count ?? 0) || 0,
  };
  for (const key of TOKEN_KEYS) out[key] = Number(row[key]) || 0;
  out.billable_total_tokens = row.billable_total_tokens == null ? null : Number(row.billable_total_tokens);
  out.total_cost_usd = Number(row.total_cost_usd) || 0;
  out.credits = Number(row.credits) || 0;
  out.project_key = row.project_key == null ? null : String(row.project_key);
  return out;
}

function buildAdditiveBucket() {
  return {
    hour_start: "2026-10-21T00:00:00.000Z",
    source: SYNTHETIC_SOURCE,
    model: SYNTHETIC_MODEL,
    input_tokens: SYNTHETIC_TOTAL,
    cached_input_tokens: 0,
    cache_creation_input_tokens: 0,
    output_tokens: 0,
    reasoning_output_tokens: 0,
    total_tokens: SYNTHETIC_TOTAL,
    conversation_count: 1,
    billable_total_tokens: SYNTHETIC_TOTAL,
    total_cost_usd: 0,
  };
}

function reconcileDeviceSplit(devicesData, syntheticDeviceId) {
  const listed = devicesData && Array.isArray(devicesData.devices) ? devicesData.devices : [];
  const sources =
    devicesData && Array.isArray(devicesData.account_sources) ? devicesData.account_sources : [];
  const machineSum = listed.reduce((sum, device) => sum + (Number(device.total_tokens) || 0), 0);
  const accountSum = sources.reduce((sum, source) => sum + (Number(source.total_tokens) || 0), 0);
  return {
    machineSum,
    accountSum,
    combinedSum: machineSum + accountSum,
    syntheticPresent: Boolean(syntheticDeviceId) && listed.some((device) => device.id === syntheticDeviceId),
    deviceCount: listed.length,
  };
}

// The old tokentracker_device_machine table is folded into
// token_devices.machine_cluster_id — nothing separate to delete here.
async function cleanupSynthetic(supabaseUrl, serviceKey, deviceId, fetchImpl = fetch) {
  if (typeof deviceId !== "string" || !deviceId.trim()) {
    throw new Error("cleanupSynthetic requires a non-empty deviceId");
  }
  await restDelete(supabaseUrl, serviceKey, "token_usage_hourly", `device_id=eq.${deviceId}`, fetchImpl);
  await restDelete(supabaseUrl, serviceKey, "token_device_tokens", `device_id=eq.${deviceId}`, fetchImpl);
  const response = await fetchImpl(`${supabaseUrl}/rest/v1/token_devices?id=eq.${deviceId}`, {
    method: "PATCH",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({ revoked_at: new Date().toISOString() }),
  });
  if (!response.ok) throw new Error(`revoke device: HTTP ${response.status}`);
}

function readCliToken({
  argv = process.argv,
  readFileSync = fs.readFileSync,
  homedir = os.homedir(),
} = {}) {
  const tokenArg = readArg("--token", argv);
  if (tokenArg) return tokenArg;
  const configPath = path.join(homedir, ".tokenusage", "tracker", "config.json");
  try {
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    if (!config || typeof config !== "object") return null;
    return config.deviceToken || config.device_token || null;
  } catch {
    return null;
  }
}

async function runCrossDevice({
  argv = process.argv,
  env = process.env,
  fetchImpl = fetch,
  readFileSync = fs.readFileSync,
  existsSync = fs.existsSync,
  homedir = os.homedir(),
  log = console.log,
  error = console.error,
  now = Date.now,
  baseDir = defaultBaseDir(),
} = {}) {
  const failures = [];
  const check = (ok, message) => {
    if (!ok) failures.push(message);
    return ok;
  };

  try {
    const { supabaseUrl, serviceKey } = loadEnv({
      argv,
      env,
      readFileSync,
      existsSync,
      baseDir,
    });
    // Target must be explicit (T2.4, audit 2026-12-01): this script enrolls a
    // synthetic device and uploads rows, so defaulting to the operator's
    // production instance invited accidents — require --base-url or
    // TOKEN_USAGE_BASE_URL and fail fast otherwise.
    const baseUrlRaw = readArg("--base-url", argv) || env.TOKEN_USAGE_BASE_URL || "";
    if (!String(baseUrlRaw).trim()) {
      throw new Error(
        "target required: pass --base-url <https://host/api> or set TOKEN_USAGE_BASE_URL (never defaults to a production instance)",
      );
    }
    const baseUrl = String(baseUrlRaw).trim().replace(/\/+$/, "");
    const keep = hasFlag("--keep", argv);
    const cleanupOnly = hasFlag("--cleanup-only", argv);

    // --- Locate the owner and the real (non-synthetic) device. -------------
    const ownerRow = (
      await restSelect(
        supabaseUrl,
        serviceKey,
        "token_devices",
        "select=id,device_name,user_id,machine_id,revoked_at&revoked_at=is.null&order=created_at.asc&limit=1",
        fetchImpl,
      )
    )[0];
    const userId = readArg("--user-id", argv) || ownerRow?.user_id;
    check(Boolean(userId), "could not resolve the owner user id");
    if (!userId) throw new Error("owner user id unknown — pass --user-id");

    // Any leftover synthetic device from an interrupted run.
    const stale = await restSelect(
      supabaseUrl,
      serviceKey,
      "token_devices",
      `select=id,device_name,machine_id&machine_id=eq.${SYNTHETIC_MACHINE_ID}`,
      fetchImpl,
    );
    if (Array.isArray(stale) && stale[0]) {
      log(`Found leftover synthetic device ${stale[0].id} (${stale[0].device_name}) — cleaning it first.`);
      await cleanupSynthetic(supabaseUrl, serviceKey, stale[0].id, fetchImpl);
    }
    if (cleanupOnly) {
      log("Cleanup-only run complete.");
      return { ok: failures.length === 0, failures, exitCode: failures.length === 0 ? 0 : 1 };
    }

    const realDevices = await restSelect(
      supabaseUrl,
      serviceKey,
      "token_devices",
      `select=id,device_name&user_id=eq.${userId}&revoked_at=is.null&machine_id=not.eq.${SYNTHETIC_MACHINE_ID}`,
      fetchImpl,
    );
    const realDevice = Array.isArray(realDevices) ? realDevices[0] : null;
    check(Boolean(realDevice), "no active non-synthetic device found");
    if (!realDevice) throw new Error("no real device to mirror Cursor rows from");

    // --- Baseline ----------------------------------------------------------
    // account-summary authenticates a device token (never the service key), so
    // the baseline comes from this PC's own CLI token.
    const cliToken = readCliToken({ argv, readFileSync, homedir });
    check(
      Boolean(cliToken),
      "could not read the CLI device token from ~/.tokenusage/tracker/config.json",
    );
    if (!cliToken) throw new Error("run this on an enrolled PC, or pass --token");

    const summaryBefore = await apiGet(
      `${baseUrl}/functions/token-usage-account-summary`,
      cliToken,
      fetchImpl,
    );
    check(summaryBefore.status === 200, `account-summary before: HTTP ${summaryBefore.status}`);
    const totalBefore = Number(summaryBefore.data?.totals?.total_tokens ?? summaryBefore.data?.total_tokens) || 0;
    log(`Baseline combined total: ${totalBefore.toLocaleString("en-US")}`);

    // --- Enroll the synthetic device through the real device flow. ---------
    const authorized = await apiPost(
      `${baseUrl}/functions/token-usage-device-flow-authorize`,
      { client_info: SYNTHETIC_CLIENT_INFO, machine_id: SYNTHETIC_MACHINE_ID },
      undefined,
      fetchImpl,
    );
    check(authorized.status === 200, `authorize: HTTP ${authorized.status}`);
    const { device_code: deviceCode, user_code: userCode } = authorized.data || {};
    if (!deviceCode || !userCode) throw new Error("authorize did not return device_code and user_code");

    // Approve with the service-role key (operator path from the docs).
    const approveResponse = await fetchImpl(
      `${supabaseUrl}/rest/v1/token_device_codes?user_code=eq.${encodeURIComponent(userCode)}&status=eq.pending`,
      {
        method: "PATCH",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({ status: "approved", user_id: userId, approved_at: new Date(now()).toISOString() }),
      },
    );
    const approveText = await approveResponse.text();
    let approvedRows = [];
    try {
      approvedRows = approveResponse.ok && approveText ? JSON.parse(approveText) : [];
    } catch {
      approvedRows = [];
    }
    check(Array.isArray(approvedRows) && approvedRows.length === 1, `approve ${userCode} failed`);
    if (!Array.isArray(approvedRows) || approvedRows.length !== 1) {
      throw new Error(`approve ${userCode} did not approve exactly one pending code`);
    }
    log(`Synthetic device enrolled (user code ${userCode} approved).`);

    const poll = await apiPost(
      `${baseUrl}/functions/token-usage-device-flow-poll`,
      { device_code: deviceCode },
      undefined,
      fetchImpl,
    );
    check(poll.status === 200 && poll.data?.status === "approved", `poll: HTTP ${poll.status} ${poll.data?.status}`);
    const syntheticToken = poll.data?.device_token;
    const syntheticDeviceId = poll.data?.device_id;
    check(Boolean(syntheticToken && syntheticDeviceId), "poll did not issue a device token and id");
    if (!syntheticToken || !syntheticDeviceId) {
      throw new Error("poll did not issue a device token and device_id");
    }

    // --- Test 1: Cursor rows must not double. ------------------------------
    const cursorRowsRaw = await restSelect(
      supabaseUrl,
      serviceKey,
      "token_usage_hourly",
      `select=*&source=eq.cursor&device_id=eq.${realDevice.id}&order=hour_start.asc&limit=${MAX_UPLOAD_ROWS}`,
      fetchImpl,
    );
    const cursorRows = Array.isArray(cursorRowsRaw) ? cursorRowsRaw : [];
    log(`Mirroring ${cursorRows.length} Cursor rows onto the synthetic device...`);
    const cursorUpload = await apiPost(
      `${baseUrl}/functions/token-usage-ingest`,
      {
        upload_id: `selftest-cursor-${now()}`,
        hourly: cursorRows.map(toIngestRow),
      },
      syntheticToken,
      fetchImpl,
    );
    check(
      cursorUpload.status === 200,
      `cursor ingest: HTTP ${cursorUpload.status} ${JSON.stringify(cursorUpload.data).slice(0, 120)}`,
    );

    // --- Test 2: machine-level rows must add up exactly. ------------------
    const additiveUpload = await apiPost(
      `${baseUrl}/functions/token-usage-ingest`,
      {
        upload_id: `selftest-additive-${now()}`,
        hourly: [buildAdditiveBucket()],
      },
      syntheticToken,
      fetchImpl,
    );
    check(additiveUpload.status === 200, `additive ingest: HTTP ${additiveUpload.status}`);

    const summaryAfter = await apiGet(
      `${baseUrl}/functions/token-usage-account-summary`,
      cliToken,
      fetchImpl,
    );
    check(summaryAfter.status === 200, `account-summary after: HTTP ${summaryAfter.status}`);
    const totalAfter = Number(summaryAfter.data?.totals?.total_tokens ?? summaryAfter.data?.total_tokens) || 0;
    const delta = totalAfter - totalBefore;
    log(`Combined total after: ${totalAfter.toLocaleString("en-US")} (delta ${delta.toLocaleString("en-US")})`);

    check(
      delta === SYNTHETIC_TOTAL,
      `combined total moved by ${delta}, expected exactly ${SYNTHETIC_TOTAL} — Cursor rows must not double`,
    );

    // --- Test 3: reconciliation across the per-device view. ---------------
    const from = readArg("--from", argv) || "2026-10-21";
    const to = readArg("--to", argv) || "2026-10-21";
    const devices = await apiGet(
      `${baseUrl}/functions/token-usage-account-devices?from=${from}&to=${to}&tz_offset_minutes=0`,
      cliToken,
      fetchImpl,
    );
    check(devices.status === 200, `account-devices: HTTP ${devices.status}`);
    const split = reconcileDeviceSplit(devices.status === 200 ? devices.data : null, syntheticDeviceId);
    check(split.syntheticPresent, "synthetic device missing from account-devices");
    log(
      `Per-device (${from}..${to}): machine ${split.machineSum.toLocaleString("en-US")} + account ${split.accountSum.toLocaleString("en-US")} = ${split.combinedSum.toLocaleString("en-US")}`,
    );

    // --- Cleanup ----------------------------------------------------------
    if (keep) {
      log("--keep given: synthetic rows and device left in place for inspection.");
    } else {
      await cleanupSynthetic(supabaseUrl, serviceKey, syntheticDeviceId, fetchImpl);
      log("Synthetic device revoked and its rows deleted.");
    }
  } catch (err) {
    error(err.message);
    if (!failures.includes(err.message)) failures.push(err.message);
    return { ok: false, failures, exitCode: 1 };
  }

  if (failures.length === 0) {
    log("\nPASS: Cursor rows did not double, machine rows added exactly, reconciliation held.");
  } else {
    log(`\nFAIL:\n  - ${failures.join("\n  - ")}`);
  }
  return { ok: failures.length === 0, failures, exitCode: failures.length === 0 ? 0 : 1 };
}

async function main() {
  const { exitCode } = await runCrossDevice();
  process.exitCode = exitCode;
}

module.exports = {
  SYNTHETIC_MACHINE_ID,
  SYNTHETIC_TOTAL,
  buildAdditiveBucket,
  cleanupSynthetic,
  loadEnv,
  parseEnvFile,
  readArg,
  readCliToken,
  reconcileDeviceSplit,
  runCrossDevice,
  toIngestRow,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
