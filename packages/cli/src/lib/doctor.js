const fs = require("node:fs/promises");
const path = require("node:path");
const { constants } = require("node:fs");

const { readJsonStrict } = require("./fs");
const { collectPricingCoverage, readLastWinsBuckets } = require("./pricing-coverage");
// Safe to require eagerly: runtime-refresh only pulls commands/init in when
// it actually has to re-install a copy.
const { runtimeCopyDrift } = require("./runtime-refresh");

async function buildDoctorReport({
  runtime = {},
  diagnostics = null,
  fetch = globalThis.fetch,
  now = () => new Date(),
  deviceIdentity = null,
  schedule = null,
  contextHealth = null,
  paths = {},
} = {}) {
  const checks = [];

  checks.push(...buildRuntimeChecks(runtime));
  checks.push(...buildDeviceIdentityChecks(deviceIdentity));

  if (paths.trackerDir) {
    checks.push(await checkTrackerDir(paths.trackerDir));
    checks.push(await checkRuntimeCopy(paths.trackerDir));
    checks.push(await checkPricingCoverage(paths.trackerDir));
    checks.push(await checkSourceCoverage(paths.trackerDir, now));
  }
  if (paths.configPath) {
    checks.push(await checkConfigJson(paths.configPath));
  }
  if (paths.cliPath) {
    checks.push(await checkCliEntrypoint(paths.cliPath));
  }
  if (schedule) {
    checks.push(buildScheduleCheck(schedule));
  }

  checks.push(await checkNetwork({ baseUrl: runtime?.baseUrl || null, fetch }));

  if (diagnostics) {
    checks.push(...buildDiagnosticsChecks(diagnostics));
  }
  if (contextHealth) {
    checks.push(buildContextHealthCheck(contextHealth));
  }

  const summary = summarizeChecks(checks);

  return {
    version: 1,
    generated_at: now().toISOString(),
    ok: summary.critical === 0,
    summary,
    checks,
    diagnostics,
    ...(contextHealth ? { context_health: contextHealth } : {}),
  };
}

function buildContextHealthCheck(health = {}) {
  const fixed = Number(health.fixed_tokens_per_round) || 0;
  const totals = health.totals || {};

  return {
    id: "context.health",
    status: health.truncated ? "warn" : "ok",
    critical: false,
    detail:
      `fixed ~${fixed} tokens/round; ` +
      `${totals.memory_files || 0} memory files, ${totals.skills || 0} skills, ` +
      `${totals.mcp_servers || 0} MCP servers`,
    meta: {
      fixed_tokens_per_round: fixed,
      memory_tokens: totals.memory_tokens || 0,
      skill_tokens: totals.skill_tokens || 0,
      mcp_tokens: totals.mcp_tokens || 0,
      files_scanned: totals.files_scanned || 0,
      mcp_servers: totals.mcp_servers || 0,
      truncated: health.truncated === true,
    },
  };
}

function buildRuntimeChecks(runtime = {}) {
  const checks = [];
  const baseUrl =
    typeof runtime.baseUrl === "string" && runtime.baseUrl.trim() ? runtime.baseUrl.trim() : null;
  const deviceToken =
    typeof runtime.deviceToken === "string" && runtime.deviceToken.trim() ? "set" : "unset";
  const dashboardUrl =
    typeof runtime.dashboardUrl === "string" && runtime.dashboardUrl.trim()
      ? runtime.dashboardUrl.trim()
      : null;
  const httpTimeoutMs = Number.isFinite(Number(runtime.httpTimeoutMs))
    ? Number(runtime.httpTimeoutMs)
    : null;
  const debug = Boolean(runtime.debug);
  const autoRetryNoSpawn = Boolean(runtime.autoRetryNoSpawn);

  checks.push({
    id: "runtime.base_url",
    status: baseUrl ? "ok" : "fail",
    detail: baseUrl ? "base_url set" : "base_url missing",
    critical: false,
    meta: {
      base_url: baseUrl,
      source: runtime?.sources?.baseUrl || null,
    },
  });

  checks.push({
    id: "runtime.device_token",
    status: deviceToken === "set" ? "ok" : "warn",
    detail: deviceToken === "set" ? "device token set" : "device token missing",
    critical: false,
    meta: {
      device_token: deviceToken,
      source: runtime?.sources?.deviceToken || null,
    },
  });

  checks.push({
    id: "runtime.dashboard_url",
    status: "ok",
    detail: dashboardUrl ? "dashboard_url set" : "dashboard_url unset",
    critical: false,
    meta: {
      dashboard_url: dashboardUrl,
      source: runtime?.sources?.dashboardUrl || null,
    },
  });

  checks.push({
    id: "runtime.http_timeout_ms",
    status: "ok",
    detail: "http timeout resolved",
    critical: false,
    meta: {
      http_timeout_ms: httpTimeoutMs,
      source: runtime?.sources?.httpTimeoutMs || null,
    },
  });

  checks.push({
    id: "runtime.debug",
    status: "ok",
    detail: debug ? "debug enabled" : "debug disabled",
    critical: false,
    meta: {
      debug,
      source: runtime?.sources?.debug || null,
    },
  });

  checks.push({
    id: "runtime.auto_retry_no_spawn",
    status: "ok",
    detail: autoRetryNoSpawn ? "auto retry spawn disabled" : "auto retry spawn enabled",
    critical: false,
    meta: {
      auto_retry_no_spawn: autoRetryNoSpawn,
      source: runtime?.sources?.autoRetryNoSpawn || null,
    },
  });

  return checks;
}

/**
 * Which collector machine is this? The account has two of them, and every
 * doctor report gets pasted into release checklists — without the device
 * identity in the report, a reader cannot tell the two apart.
 */
function buildDeviceIdentityChecks(deviceIdentity) {
  const checks = [];
  if (!deviceIdentity) return checks;

  const machineId = deviceIdentity.machine_id || null;
  checks.push({
    id: "runtime.device_identity",
    status: machineId ? "ok" : "warn",
    detail: machineId
      ? `device ${deviceIdentity.name} (id ${deviceIdentity.device_id || "unpaired"})`
      : `device ${deviceIdentity.name} (machine_id missing)`,
    critical: false,
    meta: {
      name: deviceIdentity.name || null,
      hostname: deviceIdentity.hostname || null,
      machine_id: machineId,
      device_id: deviceIdentity.device_id || null,
    },
  });

  return checks;
}

// 0.5.0 registered the plain hourly task on every non-elevated Windows
// install and only mentioned it once, in the `init` summary. A later `doctor`
// has to name the loss (no catch-up after sleep, no logon pass, no retry) or
// the only symptom is silently missing hours.
function buildScheduleCheck(schedule = {}) {
  const label = schedule.label || "Scheduled sync";
  const meta = {
    platform: schedule.platform || null,
    label: schedule.label || null,
    state: schedule.state || null,
    enhanced: schedule.enhanced ?? null,
  };
  if (schedule.state === "unsupported") {
    return {
      id: "schedule.registered",
      status: "ok",
      critical: false,
      detail: `${label}: unsupported platform (the pause flag covers manual runs)`,
      meta,
    };
  }
  if (schedule.state === "missing") {
    const why = schedule.detail ? ` — ${schedule.detail}` : "";
    return {
      id: "schedule.registered",
      status: "warn",
      critical: false,
      detail: `${label} not registered${why}; run \`tokenusage init\` for hourly collection`,
      meta,
    };
  }
  if (schedule.enhanced) {
    return {
      id: "schedule.registered",
      status: "ok",
      critical: false,
      detail: `${label}: ${schedule.detail || "registered"}`,
      meta,
    };
  }
  return {
    id: "schedule.registered",
    status: "warn",
    critical: false,
    detail:
      `${label} is ${schedule.detail || "a reduced definition"}; ` +
      "re-run `tokenusage init` to restore catch-up/retry (0.5.1 and later register the full definition)",
    meta: { ...meta, missing: schedule.missing || [] },
  };
}

async function checkTrackerDir(trackerDir) {
  try {
    const st = await fs.stat(trackerDir);
    if (!st.isDirectory()) {
      return {
        id: "fs.tracker_dir",
        status: "fail",
        detail: "tracker dir is not a directory",
        critical: true,
        meta: { path: trackerDir },
      };
    }
    await fs.access(trackerDir, constants.R_OK);
    return {
      id: "fs.tracker_dir",
      status: "ok",
      detail: "tracker dir readable",
      critical: false,
      meta: { path: trackerDir },
    };
  } catch (err) {
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
      return {
        id: "fs.tracker_dir",
        status: "warn",
        detail: "tracker dir missing",
        critical: false,
        meta: { path: trackerDir },
      };
    }
    if (err && (err.code === "EACCES" || err.code === "EPERM")) {
      return {
        id: "fs.tracker_dir",
        status: "fail",
        detail: "tracker dir permission denied",
        critical: true,
        meta: { path: trackerDir, code: err.code },
      };
    }
    return {
      id: "fs.tracker_dir",
      status: "fail",
      detail: "tracker dir error",
      critical: true,
      meta: { path: trackerDir, code: err?.code || "error" },
    };
  }
}

// B3 (docs/archive/upstream-2026-11-03.md): pricing coverage of the local
// last-wins queue over the trailing 7 days, plus the C2 unknown-alignment
// dry-run preview. Informational only — never critical, never writes.
async function checkPricingCoverage(trackerDir) {
  const queuePath = path.join(trackerDir, "queue.jsonl");
  try {
    const report = await collectPricingCoverage({ queuePath });
    const { coverage, unknown_alignment_preview: alignment } = report;
    if (coverage.buckets === 0) {
      return {
        id: "pricing.coverage",
        status: "ok",
        critical: false,
        detail: `no local buckets in the last ${report.window.days}d`,
        meta: report,
      };
    }
    const parts = [
      `last ${report.window.days}d: ${(coverage.token_coverage * 100).toFixed(1)}% of tokens priced ` +
        `(${coverage.covered_buckets}/${coverage.buckets} buckets covered)`,
    ];
    const top = coverage.top_unpriced[0];
    if (top) {
      parts.push(`top unpriced: ${top.model} (${top.sources.join("/")}, ${top.total_tokens} tokens)`);
    }
    if (alignment.alignable_buckets > 0) {
      parts.push(
        `unknown dry-run: ${alignment.alignable_buckets} bucket(s) / ${alignment.alignable_tokens} token(s) would re-attribute to a dominant known model`,
      );
    }
    return {
      id: "pricing.coverage",
      status: coverage.token_coverage >= 0.95 ? "ok" : "warn",
      critical: false,
      detail: parts.join("; "),
      meta: report,
    };
  } catch (error) {
    return {
      id: "pricing.coverage",
      status: "warn",
      critical: false,
      detail: `coverage check failed: ${error?.message || error}`,
    };
  }
}

// "No new rows for a week" is the point where an idle-but-installed tool and a
// broken parser look identical to a reader — sources.coverage names both.
const STALE_SOURCE_MS = 7 * 86_400_000;

// Every collection audit ends up asking the same question — "is this source
// actually landing rows, or did its parser quietly stop finding data?" — and
// the only way to answer it used to be an ad-hoc queue scan. Report the newest
// bucket per source over a 30-day window so a silent source is visible in one
// line; a queue whose newest bucket is over a week old is a warning, not a
// disease, because idle tools legitimately stop writing.
async function checkSourceCoverage(trackerDir, now = () => new Date()) {
  const queuePath = path.join(trackerDir, "queue.jsonl");
  const windowDays = 30;
  const toMs = now().getTime();
  const fromMs = toMs - windowDays * 86_400_000;
  try {
    const buckets = await readLastWinsBuckets({ queuePath, fromMs, toMs });
    if (buckets.length === 0) {
      return {
        id: "sources.coverage",
        status: "ok",
        critical: false,
        detail: `no local buckets in the last ${windowDays}d`,
        meta: { window_days: windowDays, sources: [] },
      };
    }

    const bySource = new Map();
    for (const bucket of buckets) {
      const entry = bySource.get(bucket.source) || {
        source: bucket.source,
        buckets: 0,
        tokens: 0,
        last_hour_start: bucket.hour_start,
      };
      entry.buckets += 1;
      entry.tokens += bucket.total_tokens;
      if (bucket.hour_start > entry.last_hour_start) entry.last_hour_start = bucket.hour_start;
      bySource.set(bucket.source, entry);
    }
    const sources = [...bySource.values()].sort(
      (a, b) => b.last_hour_start.localeCompare(a.last_hour_start) || a.source.localeCompare(b.source),
    );

    const newestMs = Date.parse(sources[0].last_hour_start);
    const newestAgeMs = Number.isFinite(newestMs) ? Math.max(0, toMs - newestMs) : null;
    const stale = sources.filter((entry) => {
      const ms = Date.parse(entry.last_hour_start);
      return Number.isFinite(ms) && toMs - ms > STALE_SOURCE_MS;
    });

    const parts = [
      `${sources.length} source(s) in the last ${windowDays}d; newest ${sources[0].source}` +
        (newestAgeMs === null ? "" : ` ${formatAge(newestAgeMs)} ago`),
    ];
    if (stale.length > 0) {
      const shown = stale.slice(0, 5).map((entry) => {
        const ms = Date.parse(entry.last_hour_start);
        return `${entry.source} ${formatAge(Math.max(0, toMs - ms))}`;
      });
      parts.push(
        `${stale.length} silent over ${STALE_SOURCE_MS / 86_400_000}d: ${shown.join(", ")}` +
          (stale.length > shown.length ? ` (+${stale.length - shown.length} more)` : ""),
      );
    }

    return {
      id: "sources.coverage",
      status: newestAgeMs !== null && newestAgeMs > STALE_SOURCE_MS ? "warn" : "ok",
      critical: false,
      detail: parts.join("; "),
      meta: { window_days: windowDays, sources },
    };
  } catch (error) {
    return {
      id: "sources.coverage",
      status: "warn",
      critical: false,
      detail: `source coverage check failed: ${error?.message || error}`,
    };
  }
}

function formatAge(ms) {
  if (ms >= 86_400_000) return `${Math.floor(ms / 86_400_000)}d`;
  if (ms >= 3_600_000) return `${Math.floor(ms / 3_600_000)}h`;
  return `${Math.max(1, Math.floor(ms / 60_000))}m`;
}

// The init-copied runtime (`<trackerDir>/app`) is what notify hooks and the
// hidden task prefer; without its readiness marker they fall back to the
// installed CLI. Surface that state instead of leaving it invisible.
//
// A copy that is merely *older* than the CLI is critical, not a warn: it is the
// launcher of last resort and it pins whatever the old build baked in — the
// retired dashboard domain, the pre-repair legacy-host table. It used to be a
// non-critical warn, so the only way to learn your scheduled task was running
// stale code was to run `doctor` and read the line. Auto syncs now refresh the
// copy themselves, so a critical here means the refresh did not happen.
async function checkRuntimeCopy(trackerDir) {
  const { runtimeAppDir, runtimeBinPath, runtimeReadyMarkerPath } = require("./runtime-entry");
  const appDir = runtimeAppDir(trackerDir);
  const binPath = runtimeBinPath(trackerDir);
  const markerPath = runtimeReadyMarkerPath(appDir);

  if (!(await isDirectory(appDir))) {
    return {
      id: "runtime.copy",
      status: "ok",
      detail: "no runtime copy (hooks use the installed CLI)",
      critical: false,
      meta: { path: appDir },
    };
  }

  const marker = await readJsonStrict(markerPath);
  const cliVersion = require("../../package.json").version;
  if (!(await isFile(binPath)) || marker.status !== "ok") {
    return {
      id: "runtime.copy",
      status: "warn",
      detail: "runtime copy incomplete; re-run `tokenusage init` (hooks currently use the installed CLI)",
      critical: false,
      meta: { path: appDir, marker: marker.status },
    };
  }
  const version = marker.value && typeof marker.value.version === "string" ? marker.value.version : null;
  // One definition of drift, shared with the auto-sync self-heal: a copy newer
  // than the running CLI is not stale (refreshing would downgrade it).
  const drift = runtimeCopyDrift({ exists: true, ready: true, version, cli_version: cliVersion });
  if (drift === "stale") {
    return {
      id: "runtime.copy",
      status: "fail",
      detail: `runtime copy v${version} is older than the CLI v${cliVersion}; the next auto sync refreshes it, or re-run \`tokenusage init\``,
      critical: true,
      meta: { path: appDir, version, cli_version: cliVersion, drift },
    };
  }
  if (drift === "unknown-version") {
    return {
      id: "runtime.copy",
      status: "warn",
      detail: "runtime copy marker carries no version; the next auto sync refreshes it, or re-run `tokenusage init`",
      critical: false,
      meta: { path: appDir, version: null, cli_version: cliVersion, drift },
    };
  }
  return {
    id: "runtime.copy",
    status: "ok",
    detail: `runtime copy ready${version ? ` (v${version})` : ""}`,
    critical: false,
    meta: {
      path: appDir,
      version,
      installed_at: marker.value && typeof marker.value.installedAt === "string" ? marker.value.installedAt : null,
    },
  };
}

async function isDirectory(p) {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch (_err) {
    return false;
  }
}

async function isFile(p) {
  try {
    return (await fs.stat(p)).isFile();
  } catch (_err) {
    return false;
  }
}

async function checkConfigJson(configPath) {
  const res = await readJsonStrict(configPath);
  if (res.status === "ok") {
    return {
      id: "fs.config_json",
      status: "ok",
      detail: "config.json readable",
      critical: false,
      meta: { path: configPath },
    };
  }
  if (res.status === "missing") {
    return {
      id: "fs.config_json",
      status: "warn",
      detail: "config.json missing",
      critical: false,
      meta: { path: configPath },
    };
  }
  if (res.status === "invalid") {
    return {
      id: "fs.config_json",
      status: "fail",
      detail: "config.json invalid",
      critical: true,
      meta: { path: configPath },
    };
  }
  return {
    id: "fs.config_json",
    status: "fail",
    detail: "config.json read error",
    critical: true,
    meta: { path: configPath },
  };
}

async function checkCliEntrypoint(cliPath) {
  try {
    const st = await fs.stat(cliPath);
    if (!st.isFile()) {
      return {
        id: "cli.entrypoint",
        status: "fail",
        detail: "cli entrypoint is not a file",
        critical: false,
        meta: { path: cliPath },
      };
    }
    await fs.access(cliPath, constants.R_OK);
    if (process.platform !== "win32") {
      await fs.access(cliPath, constants.X_OK);
    }
    return {
      id: "cli.entrypoint",
      status: "ok",
      detail: "cli entrypoint readable",
      critical: false,
      meta: { path: cliPath },
    };
  } catch (err) {
    return {
      id: "cli.entrypoint",
      status: "fail",
      detail: "cli entrypoint not accessible",
      critical: false,
      meta: { path: cliPath, code: err?.code || "error" },
    };
  }
}

async function checkNetwork({ baseUrl, fetch }) {
  if (!baseUrl) {
    return {
      id: "network.base_url",
      status: "warn",
      detail: "base_url missing (skipped)",
      critical: false,
      meta: { base_url: null },
    };
  }

  const start = Date.now();
  try {
    if (typeof fetch !== "function") throw new Error("Missing fetch");
    const res = await fetch(baseUrl, { method: "GET" });
    const latency = Date.now() - start;
    return {
      id: "network.base_url",
      status: "ok",
      detail: `HTTP ${res.status} (reachable)`,
      critical: false,
      meta: {
        status_code: res.status,
        latency_ms: latency,
        base_url: baseUrl,
      },
    };
  } catch (err) {
    const latency = Date.now() - start;
    return {
      id: "network.base_url",
      status: "fail",
      detail: "Network error",
      critical: false,
      meta: {
        error: err?.message || String(err),
        latency_ms: latency,
        base_url: baseUrl,
      },
    };
  }
}

function buildDiagnosticsChecks(diagnostics) {
  const checks = [];
  const notify = diagnostics?.notify || {};
  const notifyConfigured = Boolean(
    notify.codex_notify_configured ||
    notify.every_code_notify_configured ||
    notify.claude_hook_configured ||
    notify.gemini_hook_configured ||
    notify.opencode_plugin_configured ||
    notify.openclaw_hook_configured,
  );

  checks.push({
    id: "notify.configured",
    status: notifyConfigured ? "ok" : "warn",
    detail: notifyConfigured ? "notify configured" : "notify not configured",
    critical: false,
    meta: { configured: notifyConfigured },
  });

  const uploadError = diagnostics?.upload?.last_error || null;
  checks.push({
    id: "upload.last_error",
    status: uploadError ? "warn" : "ok",
    detail: uploadError ? "last upload error present" : "no upload errors",
    critical: false,
    meta: { last_error: uploadError ? uploadError.message || null : null },
  });

  // Dual-install visibility (#306): surface resolved Kiro installs in the
  // human-readable doctor output, not just the embedded diagnostics JSON.
  const kiro = diagnostics?.kiro;
  if (kiro && typeof kiro.wsl_mode === "string") {
    const fmt = (present) => (present ? "yes" : "no");
    const wslPart = kiro.wsl_installs
      ? `wsl ide=${fmt(kiro.wsl_installs.ide_present)} cli=${fmt(kiro.wsl_installs.cli_present)}`
      : "wsl not detected";
    checks.push({
      id: "kiro.installs",
      status: "ok",
      detail: `native ide=${fmt(kiro.ide_present)} cli=${fmt(kiro.cli_present)}; ${wslPart} (mode ${kiro.wsl_mode})`,
      critical: false,
      meta: { wsl_mode: kiro.wsl_mode, wsl_installs: kiro.wsl_installs || null },
    });
  }

  // Extra scan roots (#657): surface CODEX_HOME / CLAUDE_CONFIG_DIR / config
  // roots in the human-readable report and warn when a configured root is not
  // on disk — a silently missing root is the difference between "no usage"
  // and "not scanned". Installs without extras get no additional line.
  const scanRoots = diagnostics?.scan_roots;
  if (scanRoots && typeof scanRoots === "object") {
    const extras = [];
    for (const provider of ["codex", "claude"]) {
      for (const entry of Array.isArray(scanRoots[provider]) ? scanRoots[provider] : []) {
        if (!entry || entry.origin === "native") continue;
        extras.push({ provider, ...entry });
      }
    }
    if (extras.length > 0) {
      const missing = extras.filter((entry) => !entry.exists);
      const describe = (list) => list
        .map((entry) => `${entry.provider} ${entry.path}${entry.error ? ` (unreadable: ${entry.error})` : ""}`)
        .join(", ");
      checks.push({
        id: "scan_roots.extra",
        status: missing.length > 0 ? "warn" : "ok",
        detail: missing.length > 0
          ? `${missing.length} of ${extras.length} extra scan root(s) unavailable: ${describe(missing)}`
          : `${extras.length} extra scan root(s) present: ${describe(extras)}`,
        critical: false,
        meta: { roots: extras },
      });
    }
  }

  return checks;
}

function summarizeChecks(checks = []) {
  const summary = { ok: 0, warn: 0, fail: 0, critical: 0 };
  for (const check of checks) {
    if (!check || typeof check.status !== "string") continue;
    if (check.status === "ok") summary.ok += 1;
    else if (check.status === "warn") summary.warn += 1;
    else if (check.status === "fail") summary.fail += 1;
    if (check.status === "fail" && check.critical) summary.critical += 1;
  }
  return summary;
}

module.exports = { buildDoctorReport, buildDeviceIdentityChecks };
