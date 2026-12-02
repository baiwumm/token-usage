const os = require("node:os");
const path = require("node:path");

const { readJsonStrict, writeFileAtomic, chmod600IfPossible } = require("../lib/fs");
const { resolveTrackerPaths } = require("../lib/tracker-paths");
const { collectTrackerDiagnostics } = require("../lib/diagnostics");
const { resolveRuntimeConfig } = require("../lib/runtime-config");
const { resolveDeviceTokenPresence } = require("../lib/cloud-device-token");
const { resolveLocalDeviceIdentity } = require("../lib/device-identity");
const { buildDoctorReport } = require("../lib/doctor");
const { collectContextHealth } = require("../lib/context-health");
const { inspectAutoSyncSchedule } = require("../lib/scheduled-task");
const { parseFlags } = require("../lib/cli-flags");

async function cmdDoctor(argv = []) {
  const opts = parseArgs(argv);
  const home = os.homedir();
  const { trackerDir } = await resolveTrackerPaths({ home });
  const configPath = path.join(trackerDir, "config.json");

  const configStatus = await readJsonStrict(configPath);
  const config =
    configStatus.status === "ok" && isPlainObject(configStatus.value) ? configStatus.value : {};
  let runtime = resolveRuntimeConfig({
    cli: { baseUrl: opts.baseUrl },
    config,
    env: process.env,
  });
  const deviceTokenPresence = resolveDeviceTokenPresence({
    trackerDir,
    config,
    runtime,
  });
  if (deviceTokenPresence.set && !(typeof runtime.deviceToken === "string" && runtime.deviceToken.trim())) {
    // Sentinel only — doctor reports set/unset and never uses the value for auth.
    runtime = {
      ...runtime,
      deviceToken: "present",
      sources: { ...(runtime.sources || {}), deviceToken: deviceTokenPresence.source },
    };
  }
  const diagnostics = await collectTrackerDiagnostics({ home });
  const cliPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
  const deviceIdentity = resolveLocalDeviceIdentity({ config, home });
  // Never let a scheduler probe failure take the whole report down: a broken
  // schedule is exactly the state doctor should be able to describe.
  let schedule = null;
  try {
    schedule = inspectAutoSyncSchedule({ home });
  } catch (error) {
    schedule = {
      platform: process.platform,
      label: "Scheduled sync",
      state: "missing",
      detail: String(error?.message || error),
    };
  }

  const contextHealth = opts.contextHealth
    ? await collectContextHealth({ home, cwd: process.cwd() })
    : null;
  const report = await buildDoctorReport({
    runtime,
    diagnostics,
    fetch: globalThis.fetch,
    deviceIdentity,
    schedule,
    contextHealth,
    paths: {
      trackerDir,
      configPath,
      cliPath,
    },
  });

  const jsonOutput = opts.json || Boolean(opts.out);
  const payload = JSON.stringify(report, null, jsonOutput ? 2 : 0) + "\n";

  if (opts.out) {
    const outPath = path.resolve(process.cwd(), opts.out);
    await writeFileAtomic(outPath, payload);
    await chmod600IfPossible(outPath);
    process.stderr.write(`Wrote doctor report to: ${outPath}\n`);
  }

  if (jsonOutput) {
    process.stdout.write(payload);
  } else {
    process.stdout.write(renderHumanReport(report));
  }

  if (report.summary.critical > 0) {
    process.exitCode = 1;
  }
}

const DOCTOR_FLAGS = {
  command: "doctor",
  defaults: { json: false, out: null, baseUrl: null, contextHealth: false },
  flags: [
    { flag: "--json", key: "json" },
    { flag: "--out", key: "out", kind: "value" },
    { flag: "--base-url", key: "baseUrl", kind: "value" },
    { flag: "--context-health", key: "contextHealth" },
  ],
};

function parseArgs(argv = []) {
  return parseFlags(argv, DOCTOR_FLAGS);
}

function renderHumanReport(report) {
  const lines = [];
  lines.push("Doctor report");
  lines.push("");
  for (const check of report.checks || []) {
    lines.push(formatCheckLine(check));
  }
  lines.push("");
  lines.push(
    `Summary: ok ${report.summary.ok} | warn ${report.summary.warn} | fail ${report.summary.fail} | critical ${report.summary.critical}`,
  );
  lines.push("");
  if (report.context_health) {
    const health = report.context_health;
    lines.push("Context health");
    lines.push(
      `- Fixed overhead: ~${health.fixed_tokens_per_round} tokens/round ` +
        `(memory ${health.totals.memory_tokens}, skills ${health.totals.skill_tokens}, MCP ${health.totals.mcp_tokens})`,
    );
    lines.push(
      `- Scanned: ${health.totals.memory_files} memory files, ${health.totals.skills} skills, ${health.totals.mcp_servers} MCP servers`,
    );
    if (health.truncated) lines.push("- Scan truncated by safety limits");
    for (const file of health.top_files || []) {
      lines.push(`- ${file.path} (${file.bytes} bytes, ~${file.estimated_tokens} tokens)`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function formatCheckLine(check = {}) {
  const status = String(check.status || "unknown").toUpperCase();
  const detail = check.detail ? ` - ${check.detail}` : "";
  return `- [${status}] ${check.id || "unknown"}${detail}`;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

module.exports = { cmdDoctor, parseArgs, flagSpec: DOCTOR_FLAGS };
