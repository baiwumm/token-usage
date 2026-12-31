#!/usr/bin/env node
"use strict";

/**
 * Two-device acceptance check for a Token Usage deployment.
 *
 * Run this on any enrolled PC (its device token authorizes account reads):
 *
 *   node scripts/selfhost/verify-two-device.cjs
 *   node scripts/selfhost/verify-two-device.cjs --expect-total 13161295868
 *   node scripts/selfhost/verify-two-device.cjs --expect-device pc-one=8500000000
 *
 * It prints the combined total, per-device totals and the account-level
 * source split, then enforces the cutover acceptance rules:
 *   1. both endpoints answer 200 for the device token (auth + deployment);
 *   2. at least two active devices have usage;
 *   3. the combined total equals the sum of the per-device totals;
 *   4. (with --expect-total) the combined total matches the queue's
 *      last-wins baseline captured before the second collector joined;
 *   5. (with --expect-device name=total) a specific device matches its
 *      recorded baseline. Re-run after a manual `sync --drain` on each PC —
 *      the total must not move (ingest is an upsert).
 *
 * Expectations fail closed: a non-numeric / negative / empty --expect-total or
 * malformed --expect-device is reported as a failed check (exit code 1), never
 * silently skipped.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function readArg(name, argv = process.argv) {
  const index = argv.indexOf(name);
  if (index < 0 || index + 1 >= argv.length) return null;
  const value = argv[index + 1];
  return typeof value === "string" && !value.startsWith("--") ? value : null;
}

function readJsonArgList(name, argv = process.argv) {
  const values = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === name && argv[i + 1] && !argv[i + 1].startsWith("--")) {
      values.push(String(argv[i + 1]));
    }
  }
  return values;
}

function loadToken(configPath, { readFileSync = fs.readFileSync } = {}) {
  const parsed = JSON.parse(readFileSync(configPath, "utf8"));
  const raw = parsed && typeof parsed === "object" ? parsed : {};
  const token = raw.deviceToken || raw.device_token;
  const baseUrl = raw.deviceTokenBaseUrl || raw.baseUrl || "";
  if (!token || !String(token).trim()) {
    throw new Error(`no deviceToken in ${configPath} — run \`tokenusage device-login\` first`);
  }
  if (!String(baseUrl).trim()) {
    throw new Error(`no baseUrl in ${configPath}`);
  }
  return { token: String(token).trim(), baseUrl: String(baseUrl).trim().replace(/\/+$/, "") };
}

async function fetchJson(url, token, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 300) };
  }
  return { status: response.status, body };
}

function dayOffsetFromToday(days, nowMs = Date.now()) {
  const date = new Date(nowMs + days * 86400000);
  return date.toISOString().slice(0, 10);
}

function parseExpectations(entries) {
  const expected = new Map();
  for (const entry of entries) {
    const text = String(entry);
    const eq = text.lastIndexOf("=");
    if (eq <= 0) throw new Error(`--expect-device expects name=total, got: ${entry}`);
    const name = text.slice(0, eq).trim();
    const rawTotal = text.slice(eq + 1).trim();
    const total = Number(rawTotal);
    if (!name || rawTotal === "" || !Number.isFinite(total) || total < 0) {
      throw new Error(`--expect-device expects name=total, got: ${entry}`);
    }
    expected.set(name, total);
  }
  return expected;
}

function buildReport(summary, deviceView) {
  // Per-device list: the summary's own device array when the deployment
  // exposes one, else the account-devices view. The view lists machine rows
  // only (account-level sources come separately), so a view-derived
  // device_sum reconciles through machine_plus_account_sum — the flat
  // combined == Σ devices check applies only to a summary-carried list.
  const summaryObj = summary && typeof summary === "object" ? summary : {};
  const viewObj = deviceView && typeof deviceView === "object" ? deviceView : null;
  const summaryDevices = Array.isArray(summaryObj.devices) ? summaryObj.devices : null;
  const viewDevices = viewObj && Array.isArray(viewObj.devices) ? viewObj.devices : [];
  const devices =
    summaryDevices ||
    viewDevices.map((device) => ({
      device_name: device.device_name,
      device_id: device.id,
      total_tokens: Number(device.total_tokens) || 0,
      last_hour: device.last_hour || null,
    }));
  const active = devices.filter(
    (device) => device.active ?? (Number(device.total_tokens) || 0) > 0,
  );
  const deviceSum = devices.reduce((sum, device) => sum + (Number(device.total_tokens) || 0), 0);
  const combined = Number(summaryObj.totals?.total_tokens ?? summaryObj.total_tokens) || 0;
  const accountSources = viewObj
    ? Array.isArray(viewObj.account_sources)
      ? viewObj.account_sources
      : []
    : null;
  const report = {
    combined_total: combined,
    device_sum_source: summaryDevices ? "summary" : "device_view",
    active_devices: active.map((device) => ({
      device_name: device.device_name,
      device_id: device.device_id,
      total_tokens: Number(device.total_tokens) || 0,
      last_hour: device.last_hour || null,
    })),
    device_sum: deviceSum,
    account_sources: accountSources,
  };
  if (viewObj) {
    const splitSum =
      viewDevices.reduce((sum, device) => sum + (Number(device.total_tokens) || 0), 0) +
      (accountSources || []).reduce((sum, source) => sum + (Number(source.total_tokens) || 0), 0);
    report.machine_plus_account_sum = splitSum;
  }
  return report;
}

function formatReport(report, baseUrl) {
  const lines = [];
  lines.push(`Backend: ${baseUrl}`);
  lines.push(`Combined total: ${report.combined_total?.toLocaleString("en-US")}`);
  for (const device of report.active_devices || []) {
    lines.push(
      `  ${device.device_name}: ${device.total_tokens.toLocaleString("en-US")} (last hour ${device.last_hour || "—"})`,
    );
  }
  if (report.account_sources?.length) {
    for (const source of report.account_sources) {
      lines.push(
        `  account-level ${source.source}: ${Number(source.total_tokens).toLocaleString("en-US")}`,
      );
    }
  }
  const failures = report.checks_failed || [];
  lines.push(
    failures.length === 0
      ? "All two-device checks passed. Re-run `sync --drain` on each PC and confirm the combined total does not move."
      : `FAILED:\n  - ${failures.join("\n  - ")}`,
  );
  return lines.join("\n");
}

async function runTwoDevice({
  argv = process.argv,
  fetchImpl = fetch,
  readFileSync = fs.readFileSync,
  homedir = os.homedir(),
  log = console.log,
  error = console.error,
} = {}) {
  const jsonOut = argv.includes("--json");
  const tokenArg = readArg("--token", argv);
  const baseArg = readArg("--base-url", argv);
  let target;
  if (tokenArg && baseArg) {
    target = { token: String(tokenArg).trim(), baseUrl: String(baseArg).trim().replace(/\/+$/, "") };
  } else {
    const configPath = path.resolve(
      readArg("--config", argv) || path.join(homedir, ".tokenusage", "tracker", "config.json"),
    );
    try {
      target = loadToken(configPath, { readFileSync });
    } catch (err) {
      error(err.message);
      return { report: null, exitCode: 1 };
    }
  }
  const { token, baseUrl } = target;

  const failures = [];
  const check = (ok, message) => {
    if (!ok) failures.push(message);
    return ok;
  };

  // Both endpoints receive the exact same window (and match the server's
  // 1095-day boundRangeStart clamp) so combined_total and machine + account
  // sum are comparable even when the operator passes custom --from/--to.
  const rawFrom = readArg("--from", argv) || dayOffsetFromToday(-1095);
  const to = readArg("--to", argv) || dayOffsetFromToday(0);
  const rawFromMs = Date.parse(`${rawFrom}T00:00:00.000Z`);
  const toMs = Date.parse(`${to}T00:00:00.000Z`);
  const from =
    Number.isFinite(rawFromMs) && Number.isFinite(toMs) && toMs - rawFromMs > 1095 * 86400000
      ? new Date(toMs - 1095 * 86400000).toISOString().slice(0, 10)
      : rawFrom;
  const rangeQuery = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

  const summaryResp = await fetchJson(
    `${baseUrl}/functions/token-usage-account-summary?${rangeQuery}`,
    token,
    fetchImpl,
  );
  check(summaryResp.status === 200, `account-summary returned HTTP ${summaryResp.status}`);

  const devicesResp = await fetchJson(
    `${baseUrl}/functions/token-usage-account-devices?${rangeQuery}`,
    token,
    fetchImpl,
  );
  check(devicesResp.status === 200, `account-devices returned HTTP ${devicesResp.status}`);

  const report =
    summaryResp.status === 200
      ? buildReport(summaryResp.body, devicesResp.status === 200 ? devicesResp.body : null)
      : { combined_total: null, active_devices: [], device_sum: 0 };

  check(
    report.active_devices.length >= 2,
    `expected at least 2 active devices, saw ${report.active_devices.length}`,
  );
  for (const device of report.active_devices) {
    check(device.total_tokens > 0, `device ${device.device_name} has zero usage`);
  }
  // account-summary totals sum canonical rows (machine + deduped account-level
  // sources). Reconcile against the machine+account view sum; only fall back
  // to summary.devices when no per-device view was available.
  if (report.machine_plus_account_sum != null && Number.isFinite(report.combined_total)) {
    check(
      report.combined_total === report.machine_plus_account_sum,
      `combined total ${report.combined_total} != machine + account sum ${report.machine_plus_account_sum}`,
    );
  } else if (Number.isFinite(report.combined_total) && report.device_sum_source === "summary") {
    check(
      report.combined_total === report.device_sum,
      `combined total ${report.combined_total} != sum of device totals ${report.device_sum}`,
    );
  }

  if (argv.includes("--expect-total")) {
    const raw = readArg("--expect-total", argv);
    const trimmed = raw == null ? "" : String(raw).trim();
    const value = Number(trimmed);
    if (!trimmed || !Number.isFinite(value) || value < 0) {
      check(false, `invalid --expect-total value: ${raw ?? "(missing)"} — expected a non-negative number`);
    } else {
      check(
        report.combined_total === value,
        `combined total ${report.combined_total} != expected ${value}`,
      );
    }
  }

  const expectedDevices = new Map();
  for (const entry of readJsonArgList("--expect-device", argv)) {
    try {
      for (const [name, value] of parseExpectations([entry])) expectedDevices.set(name, value);
    } catch (err) {
      check(false, err.message);
    }
  }
  for (const [name, expected] of expectedDevices) {
    const device = report.active_devices.find((entry) => entry.device_name === name);
    check(
      device && device.total_tokens === expected,
      device
        ? `device ${name} total ${device.total_tokens} != expected ${expected}`
        : `device ${name} not found among active devices`,
    );
  }

  report.checks_failed = failures;
  if (jsonOut) {
    log(JSON.stringify(report, null, 2));
  } else {
    log(formatReport(report, baseUrl));
  }
  return { report, exitCode: failures.length === 0 ? 0 : 1 };
}

async function main() {
  const { exitCode } = await runTwoDevice();
  process.exitCode = exitCode;
}

module.exports = {
  buildReport,
  dayOffsetFromToday,
  fetchJson,
  formatReport,
  loadToken,
  parseExpectations,
  readArg,
  readJsonArgList,
  runTwoDevice,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
