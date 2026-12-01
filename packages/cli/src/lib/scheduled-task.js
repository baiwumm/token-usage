"use strict";

// Auto-sync schedule registration. init "takes over" the schedule that the
// 0.1.0 runbook left to a manual cron entry; three platforms, one contract:
//
//   Windows   Task Scheduler task "TokenUsageSync"  → wscript + hidden VBS runner
//   macOS     LaunchAgent com.token-usage.sync      → /bin/sh launcher script
//   Linux     systemd --user timer token-usage-sync → /bin/sh launcher script
//
// The schedule only decides *when* sync runs. Every generated action runs
// `sync --from-scheduled`, which reports trigger=scheduled, self-logs into
// <trackerDir>/logs/sync.log and uploads without consulting the cloud-sync
// preference (the registered schedule is the default collection path, not an
// opt-in flavor). pause/resume toggle the schedule AND write the pause flag;
// the flag is the source of truth, so a machine whose schedule could not be
// registered still behaves.
//
// Windows specifics: the action launches the VBS wrapper (GUI subsystem → no
// conhost flash), which runs node fully hidden and propagates the exit code.
// The task definition is registered from XML (not `-SC HOURLY`) so it can carry
// StartWhenAvailable (catch up after a missed hour), a logon trigger (a reboot
// resumes collection immediately) and RestartOnFailure (retry a crashed pass)
// — those three are the reason the upstream CLI shelled out to PowerShell.
//
// Everything here is best-effort: a missing schtasks/launchctl/systemctl or an
// access error must never fail init/pause/resume/uninstall.

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { buildSyncEntryScript } = require("./runtime-launch");

const TASK_NAME = "TokenUsageSync";
const VBS_FILE = "run-sync-hidden.vbs";
const LAUNCHER_FILE = "run-sync-scheduled.sh";
const TASK_XML_FILE = "TokenUsageSync.xml";
// Every platform's runner is a thin wrapper around this generated resolver,
// which is what keeps the six spawn points on one launcher contract.
const SYNC_ENTRY_FILE = "sync-entry.js";
const LAUNCH_AGENT_LABEL = "com.token-usage.sync";
const SYSTEMD_SERVICE_UNIT = "token-usage-sync.service";
const SYSTEMD_TIMER_UNIT = "token-usage-sync.timer";
const SCHEDULE_INTERVAL_SECONDS = 3600;

function isWindows() {
  return process.platform === "win32";
}

// "windows" | "macos" | "linux" | "unknown" — the single platform switch every
// dispatcher below reads, and the only thing tests have to override.
function schedulePlatform(platform = process.platform) {
  if (platform === "win32") return "windows";
  if (platform === "darwin") return "macos";
  if (platform === "linux") return "linux";
  return "unknown";
}

function vbsPathFor(binDir) {
  return path.join(binDir, VBS_FILE);
}

function launcherPathFor(binDir) {
  return path.join(binDir, LAUNCHER_FILE);
}

function taskXmlPathFor(binDir) {
  return path.join(binDir, TASK_XML_FILE);
}

function launchAgentPath(home = os.homedir()) {
  return path.join(home, "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`);
}

function systemdUserDir(home = os.homedir()) {
  return path.join(home, ".config", "systemd", "user");
}

function systemdServicePath(home = os.homedir()) {
  return path.join(systemdUserDir(home), SYSTEMD_SERVICE_UNIT);
}

function systemdTimerPath(home = os.homedir()) {
  return path.join(systemdUserDir(home), SYSTEMD_TIMER_UNIT);
}

function scheduleLogDir(home = os.homedir()) {
  return path.join(home, ".tokenusage", "tracker", "logs");
}

// Label a user sees in the platform's own control panel / unit list.
function scheduleLabel(platform = process.platform) {
  switch (schedulePlatform(platform)) {
    case "windows":
      return TASK_NAME;
    case "macos":
      return LAUNCH_AGENT_LABEL;
    case "linux":
      return SYSTEMD_TIMER_UNIT;
    default:
      return TASK_NAME;
  }
}

// The schedule must launch the package's CLI entry, not src/cli.js: the latter
// is a library that only exports run(), so a hidden `node src/cli.js sync ...`
// exits 0 having collected nothing (the schedule then looks successful forever).
function cliEntryPath() {
  return path.resolve(__dirname, "..", "..", "bin", "tokenusage.js");
}

// The scheduled runners do not choose a CLI entry themselves: they run
// `sync-entry.js`, which resolves "whoever is newer wins" at run time. Baking a
// single winner at init time cannot work — nvm-windows keeps npm globals in a
// version-specific prefix, and every auto sync refreshes the init-copied
// runtime, so both candidates can move after the file is written.
function syncEntryPathFor(binDir) {
  return path.join(binDir, SYNC_ENTRY_FILE);
}

function writeSyncEntry({ binDir, trackerDir, packageEntry = cliEntryPath() }) {
  fs.mkdirSync(binDir, { recursive: true });
  const syncEntryPath = syncEntryPathFor(binDir);
  fs.writeFileSync(
    syncEntryPath,
    buildSyncEntryScript({ trackerDir, packageEntry }),
    { mode: 0o700 },
  );
  return syncEntryPath;
}

/**
 * The Windows hidden-runner wrapper. Paths are quoted individually (via
 * Chr(34), so the VBS has no quote-escaping puzzles) and cmd is NOT involved:
 * wscript runs node directly, so the cmd /c outer-quote-stripping pitfall
 * (paths with spaces) never applies.
 *
 * `syncEntryJs` is the resolver described above. It is a plain .js file, so the
 * VBS has no readiness probe of its own to drift out of sync with the JS spawn
 * points: a half-copied runtime, a missing global prefix and an npx-less
 * machine are all resolved in one place and surface as a non-zero exit code.
 */
// VBScript string literal (T3.11, audit 2026-12-01): a double quote doubles,
// and a CR/LF would break the generated .vbs line structure outright — a
// profile path can never legally contain one, so reject instead of mangling.
function vbsQuote(value) {
  const text = String(value);
  if (/[\r\n]/.test(text)) {
    throw new Error(`path contains a newline and cannot be embedded: ${JSON.stringify(text)}`);
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function buildHiddenRunnerVbs({ nodeExe, syncEntryJs }) {
  // --from-scheduled: the run reports trigger=scheduled, self-logs via autoLog
  // and uploads without consulting the cloud-sync preference.
  const lines = [
    "' Token Usage — hidden sync runner.",
    "' The scheduled task launches this script (GUI subsystem: no conhost",
    "' flash); it runs the sync fully hidden and returns its exit code so the",
    "' task's LastTaskResult stays meaningful. Sync output lands in the CLI's",
    "' own rolling logs/sync.log — no shell redirect involved.",
    "' The entry is resolved per run (installed package vs init-copied runtime,",
    "' newest wins) by the generated sync-entry.js below.",
    "Dim shell, nodeExe, syncEntryJs, cmd, q",
    "Set shell = CreateObject(\"WScript.Shell\")",
    "q = Chr(34)",
    `nodeExe = ${vbsQuote(nodeExe)}`,
    `syncEntryJs = ${vbsQuote(syncEntryJs)}`,
    "cmd = q & nodeExe & q & \" \" & q & syncEntryJs & q & \" sync --from-scheduled\"",
    "WScript.Quit shell.Run(cmd, 0, True)",
    "",
  ];
  return lines.join("\n");
}

function writeHiddenRunner({ binDir, nodeExe = process.execPath, syncEntryJs }) {
  fs.mkdirSync(binDir, { recursive: true });
  const vbsPath = vbsPathFor(binDir);
  // wscript.exe reads a BOM-less .vbs with the system ANSI code page (GBK on
  // Chinese Windows), so a UTF-8 path containing a non-ASCII username turns
  // into mojibake and the hourly run cannot find node. UTF-16LE + BOM is what
  // Windows Script Host expects; the XML definition already follows the same
  // rule.
  const body = buildHiddenRunnerVbs({ nodeExe, syncEntryJs });
  fs.writeFileSync(vbsPath, Buffer.from(`\uFEFF${body}`, "utf16le"), { mode: 0o600 });
  return vbsPath;
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shSingleQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/**
 * POSIX launcher shared by macOS (launchd) and Linux (systemd --user). Keeping
 * the fallback logic inside a script file — instead of inline in ProgramArguments
 * or ExecStart — avoids two different quoting grammars (launchd XML vs systemd
 * unit parsing) for the same paths.
 */
function buildSyncLauncherScript({ nodeExe = process.execPath, syncEntryJs }) {
  const lines = [
    "#!/bin/sh",
    "# Token Usage — scheduled sync launcher (generated by `tokenusage init`).",
    "# Edited by hand? Re-run `tokenusage init` instead: it rewrites this file.",
    "# The entry itself is resolved per run by sync-entry.js (installed package vs",
    "# init-copied runtime, newest wins), so an nvm/homebrew upgrade never leaves",
    "# this launcher pointing at a path that no longer exists.",
    `NODE=${shSingleQuote(nodeExe)}`,
    `SYNC_ENTRY=${shSingleQuote(syncEntryJs)}`,
    'exec "$NODE" "$SYNC_ENTRY" sync --from-scheduled',
    "",
  ];
  return lines.join("\n");
}

function writeSyncLauncher({ binDir, nodeExe, syncEntryJs }) {
  fs.mkdirSync(binDir, { recursive: true });
  const launcherPath = launcherPathFor(binDir);
  fs.writeFileSync(launcherPath, buildSyncLauncherScript({ nodeExe, syncEntryJs }), { mode: 0o700 });
  return launcherPath;
}

// Task Scheduler start boundary: local time, top of the next hour. A past
// boundary with a 1-hour repetition makes the scheduler fire immediately-ish
// and then hourly; a future one would delay the first pass by up to an hour.
function formatTaskStartBoundary(now = new Date()) {
  const next = new Date(now.getTime());
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  const pad = (n) => String(n).padStart(2, "0");
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}T${pad(next.getHours())}:00:00`;
}

/**
 * The user a logon trigger fires for. `schtasks` resolves a `<LogonTrigger>`
 * without `<UserId>` to "any user" and then refuses the definition with
 * "Access is denied" unless the caller is elevated — which turned the whole
 * definition into a plain hourly task on a normal install (2026-11-06,
 * DESKTOP-MHFON1J). Naming the current user keeps the catch-up/retry
 * definition registrable without admin.
 */
function windowsUserId({ env = process.env } = {}) {
  if (env.USERDOMAIN && env.USERNAME) return `${env.USERDOMAIN}\\${env.USERNAME}`;
  try {
    const name = os.userInfo().username;
    return name ? `${os.hostname()}\\${name}` : "";
  } catch {
    return "";
  }
}

/**
 * Task definition registered with `schtasks /Create /XML`. Compared to the
 * plain `-SC HOURLY` registration this adds:
 *   StartWhenAvailable  — a missed hour (machine asleep) runs as soon as it can
 *   LogonTrigger        — a reboot/logon resumes collection without waiting an hour
 *   RestartOnFailure    — a crashed/erroring pass is retried up to 3 times
 *   ExecutionTimeLimit 0 — a long backlog drain is never killed mid-upload
 * MultipleInstancesPolicy=IgnoreNew keeps a second pass from racing the first
 * (the CLI also holds sync.lock; this is the outer guard).
 */
function buildWindowsTaskXml({ vbsPath, startBoundary = formatTaskStartBoundary(), userId, logonTrigger = true }) {
  // Element order mirrors what `schtasks /Query /XML` exports, so the
  // definition passes the scheduler's validation on every Windows build.
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    "  <RegistrationInfo>",
    `    <URI>\\${TASK_NAME}</URI>`,
    "    <Author>Token Usage</Author>",
    "    <Description>Hourly Token Usage sync (hidden). Registered by `tokenusage init`.</Description>",
    "  </RegistrationInfo>",
    "  <Triggers>",
    "    <CalendarTrigger>",
    "      <Repetition>",
    "        <Interval>PT1H</Interval>",
    "        <StopAtDurationEnd>false</StopAtDurationEnd>",
    "      </Repetition>",
    `      <StartBoundary>${startBoundary}</StartBoundary>`,
    "      <Enabled>true</Enabled>",
    "      <ScheduleByDay>",
    "        <DaysInterval>1</DaysInterval>",
    "      </ScheduleByDay>",
    "    </CalendarTrigger>",
    ...(logonTrigger
      ? [
          "    <LogonTrigger>",
          ...(userId ? [`      <UserId>${xmlEscape(userId)}</UserId>`] : []),
          "      <Enabled>true</Enabled>",
          "    </LogonTrigger>",
        ]
      : []),
    "  </Triggers>",
    "  <Principals>",
    '    <Principal id="Author">',
    "      <LogonType>InteractiveToken</LogonType>",
    "      <RunLevel>LeastPrivilege</RunLevel>",
    "    </Principal>",
    "  </Principals>",
    "  <Settings>",
    "    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>",
    "    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>",
    "    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>",
    "    <AllowHardTerminate>true</AllowHardTerminate>",
    "    <StartWhenAvailable>true</StartWhenAvailable>",
    "    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>",
    "    <IdleSettings>",
    "      <StopOnIdleEnd>false</StopOnIdleEnd>",
    "      <RestartOnIdle>false</RestartOnIdle>",
    "    </IdleSettings>",
    "    <AllowStartOnDemand>true</AllowStartOnDemand>",
    "    <Enabled>true</Enabled>",
    "    <Hidden>false</Hidden>",
    "    <RunOnlyIfIdle>false</RunOnlyIfIdle>",
    "    <WakeToRun>false</WakeToRun>",
    "    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>",
    "    <Priority>7</Priority>",
    "    <RestartOnFailure>",
    "      <Interval>PT5M</Interval>",
    "      <Count>3</Count>",
    "    </RestartOnFailure>",
    "  </Settings>",
    '  <Actions Context="Author">',
    "    <Exec>",
    "      <Command>wscript.exe</Command>",
    `      <Arguments>"${xmlEscape(vbsPath)}"</Arguments>`,
    "    </Exec>",
    "  </Actions>",
    "</Task>",
    "",
  ].join("\n");
}

function buildLaunchAgentPlist({
  launcherPath,
  logDir = scheduleLogDir(),
  label = LAUNCH_AGENT_LABEL,
  intervalSeconds = SCHEDULE_INTERVAL_SECONDS,
}) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${xmlEscape(label)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    "    <string>/bin/sh</string>",
    `    <string>${xmlEscape(launcherPath)}</string>`,
    "  </array>",
    "  <key>StartInterval</key>",
    `  <integer>${intervalSeconds}</integer>`,
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>ProcessType</key>",
    "  <string>Background</string>",
    "  <key>StandardOutPath</key>",
    `  <string>${xmlEscape(path.join(logDir, "scheduled.out.log"))}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${xmlEscape(path.join(logDir, "scheduled.err.log"))}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

// systemd treats `%` as a specifier, so a path containing one must be doubled
// inside a unit file.
function systemdLiteral(value) {
  return String(value).replace(/%/g, "%%");
}

function buildSystemdService({ launcherPath }) {
  return [
    "[Unit]",
    "Description=Token Usage hourly sync",
    "Wants=network-online.target",
    "After=network-online.target",
    "",
    "[Service]",
    "Type=oneshot",
    // Single-quoted for systemd's argument splitter (T3.11, audit
    // 2026-12-01): a $HOME with spaces used to tokenize into a broken path
    // plus extra arguments. %% doubling stays INSIDE the quotes (% specifiers
    // expand at unit-file level regardless of quoting); shSingleQuote handles
    // an embedded apostrophe.
    `ExecStart=/bin/sh ${shSingleQuote(systemdLiteral(launcherPath))}`,
    "Nice=10",
    "",
  ].join("\n");
}

function buildSystemdTimer({ intervalSeconds = SCHEDULE_INTERVAL_SECONDS } = {}) {
  const minutes = Math.round(intervalSeconds / 60);
  return [
    "[Unit]",
    "Description=Run the Token Usage sync hourly",
    "",
    "[Timer]",
    `OnBootSec=${minutes}min`,
    `OnUnitInactiveSec=${minutes}min`,
    "Persistent=true",
    "AccuracySec=1min",
    "",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n");
}

function runCapture(command, args) {
  return execFileSync(command, args, { stdio: "pipe", windowsHide: true });
}

function run(command, args) {
  runCapture(command, args);
}

// `stdio: "pipe"` keeps the child's own output on `error.stderr` / `stdout`,
// while `error.message` starts with a command echo ("Command failed: schtasks
// /Create /XML C:\Users\me\..."). Reading the message first buried the real
// reason — the non-elevated Windows rejection "ERROR: Access is denied."
// lands on the *second* line and was clipped away. Child output wins; the
// command echo is the last resort.
//
// Windows console tools also write their message in the console codepage, not
// UTF-8: a zh-CN "schtasks" prints "错误: 拒绝访问。" as GBK bytes, which decode
// to replacement characters and reached the user as mojibake. decodeStream()
// retries with the active codepage before giving up on the original text.
const CONSOLE_CODEPAGE_DECODERS = {
  932: "shift_jis",
  936: "gbk",
  949: "euc-kr",
  950: "big5",
};

// UTF-8 itself (65001) and the legacy single-byte pages need no decoder here.
function consoleEncoding(codepage) {
  return CONSOLE_CODEPAGE_DECODERS[codepage] || null;
}

let cachedConsoleDecoder;

function consoleDecoder() {
  if (cachedConsoleDecoder !== undefined) return cachedConsoleDecoder;
  cachedConsoleDecoder = null;
  if (process.platform !== "win32") return null;
  try {
    // "Active code page: 936" — digits survive any localisation.
    const output = execFileSync("chcp.com", [], { stdio: "pipe", windowsHide: true })
      .toString("latin1");
    const codepage = Number((output.match(/\d{3,5}/) || [])[0]);
    const encoding = consoleEncoding(codepage);
    if (encoding) cachedConsoleDecoder = new TextDecoder(encoding);
  } catch (_error) {
    cachedConsoleDecoder = null;
  }
  return cachedConsoleDecoder;
}

function decodeStream(value, fallbackDecoder) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const utf8 = bytes.toString("utf8");
  if (!utf8.includes("\uFFFD")) return utf8;
  const decoder = fallbackDecoder || consoleDecoder();
  if (!decoder) return utf8;
  const decoded = decoder.decode(bytes);
  return decoded.includes("\uFFFD") ? utf8 : decoded;
}

function firstLine(value) {
  return (
    String(value ?? "")
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find(Boolean) ?? ""
  );
}

function clipLine(line, max) {
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function errorText(error, max = 200) {
  for (const stream of [error?.stderr, error?.stdout]) {
    const line = firstLine(decodeStream(stream));
    if (line) return clipLine(line, max);
  }
  return clipLine(firstLine(decodeStream(error?.message)), max);
}

/**
 * Register (idempotently) the hourly hidden schedule. Returns
 * {registered, platform, label, reason, degraded} instead of throwing.
 */
function registerAutoSyncSchedule({
  binDir,
  trackerDir,
  home = os.homedir(),
  nodeExe = process.execPath,
  platform = process.platform,
  now = new Date(),
} = {}) {
  const kind = schedulePlatform(platform);
  const label = scheduleLabel(platform);
  // The resolver is written first: every platform's runner is a thin wrapper
  // around it, so a failure here has to abort the whole registration.
  const syncEntryJs = writeSyncEntry({ binDir, trackerDir });
  if (kind === "windows") {
    const outcome = registerWindowsScheduledTask({ binDir, nodeExe, syncEntryJs, now });
    return { ...outcome, platform: kind, label };
  }
  if (kind === "macos") {
    return { ...registerLaunchAgent({ binDir, home, nodeExe, syncEntryJs }), platform: kind, label };
  }
  if (kind === "linux") {
    return { ...registerSystemdTimer({ binDir, home, nodeExe, syncEntryJs }), platform: kind, label };
  }
  return { registered: false, platform: kind, label, reason: "unsupported_platform" };
}

function registerWindowsScheduledTask({ binDir, nodeExe = process.execPath, syncEntryJs, now = new Date(), userId = windowsUserId() }) {
  if (!isWindows()) return { registered: false, reason: "not_windows" };
  try {
    const vbsPath = writeHiddenRunner({ binDir, nodeExe, syncEntryJs });
    const xmlPath = taskXmlPathFor(binDir);
    const startBoundary = formatTaskStartBoundary(now);
    // schtasks only accepts a Unicode (UTF-16) definition file.
    const createFromXml = (options) => {
      const xml = buildWindowsTaskXml({ vbsPath, startBoundary, ...options });
      fs.writeFileSync(xmlPath, `\uFEFF${xml}`, { encoding: "utf16le", mode: 0o600 });
      run("schtasks", ["/Create", "/F", "/TN", TASK_NAME, "/XML", xmlPath]);
    };
    try {
      createFromXml({ userId });
      return { registered: true, vbsPath, xmlPath };
    } catch (logonError) {
      // A policy or older build can still refuse the logon trigger outright.
      // Retry with the hourly definition alone: catch-up and retry survive,
      // only the logon pass is gone — better than the plain hourly task.
      try {
        createFromXml({ userId, logonTrigger: false });
        return {
          registered: true,
          degraded: true,
          reason: "logon_trigger_rejected",
          detail: errorText(logonError),
          vbsPath,
          xmlPath,
        };
      } catch (xmlError) {
        // Locked-down policies and older builds can reject a custom definition;
        // fall back to the plain hourly trigger (loses catch-up/retry but still
        // collects), and say so instead of reporting a clean install.
        run("schtasks", [
          "/Create", "/F",
          "/SC", "HOURLY", "/MO", "1",
          "/TN", TASK_NAME,
          "/TR", `wscript.exe "${vbsPath}"`,
        ]);
        return {
          registered: true,
          degraded: true,
          reason: "xml_rejected",
          detail: errorText(xmlError),
          vbsPath,
          xmlPath,
        };
      }
    }
  } catch (error) {
    return { registered: false, reason: errorText(error) };
  }
}

function registerLaunchAgent({ binDir, home = os.homedir(), nodeExe = process.execPath, syncEntryJs }) {
  try {
    const launcherPath = writeSyncLauncher({ binDir, nodeExe, syncEntryJs });
    const plistPath = launchAgentPath(home);
    fs.mkdirSync(path.dirname(plistPath), { recursive: true });
    const logDir = scheduleLogDir(home);
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(plistPath, buildLaunchAgentPlist({ launcherPath, logDir }), { mode: 0o644 });
    const uid = typeof process.getuid === "function" ? process.getuid() : 501;
    // bootout first: bootstrap fails when the label is already loaded, and a
    // re-run of init must be able to overwrite its own agent.
    try {
      run("launchctl", ["bootout", `gui/${uid}/${LAUNCH_AGENT_LABEL}`]);
    } catch {
      /* not loaded yet — expected on a first install */
    }
    try {
      run("launchctl", ["bootstrap", `gui/${uid}`, plistPath]);
    } catch (error) {
      // Older macOS releases have no bootstrap subcommand.
      run("launchctl", ["load", "-w", plistPath]);
      return { registered: true, launcherPath, plistPath, degraded: true, reason: "legacy_launchctl", detail: errorText(error) };
    }
    return { registered: true, launcherPath, plistPath };
  } catch (error) {
    return { registered: false, reason: errorText(error) };
  }
}

function registerSystemdTimer({ binDir, home = os.homedir(), nodeExe = process.execPath, syncEntryJs }) {
  try {
    const launcherPath = writeSyncLauncher({ binDir, nodeExe, syncEntryJs });
    const servicePath = systemdServicePath(home);
    const timerPath = systemdTimerPath(home);
    fs.mkdirSync(path.dirname(servicePath), { recursive: true });
    fs.writeFileSync(servicePath, buildSystemdService({ launcherPath }), { mode: 0o644 });
    fs.writeFileSync(timerPath, buildSystemdTimer(), { mode: 0o644 });
    run("systemctl", ["--user", "daemon-reload"]);
    run("systemctl", ["--user", "enable", "--now", SYSTEMD_TIMER_UNIT]);
    return { registered: true, launcherPath, servicePath, timerPath };
  } catch (error) {
    return { registered: false, reason: errorText(error) };
  }
}

// Existence probe so pause/resume can report "not registered" (expected on
// machines that never ran init with a schedule) distinctly from a real toggle
// failure. Files first (cheap, non-fatal); platform tools only confirm.
function scheduleState({ home = os.homedir(), platform = process.platform } = {}) {
  const kind = schedulePlatform(platform);
  if (kind === "windows") {
    if (!isWindows()) return "unknown";
    try {
      run("schtasks", ["/Query", "/TN", TASK_NAME]);
      return "registered";
    } catch {
      return "missing";
    }
  }
  if (kind === "macos") {
    return fs.existsSync(launchAgentPath(home)) ? "registered" : "missing";
  }
  if (kind === "linux") {
    return fs.existsSync(systemdTimerPath(home)) ? "registered" : "missing";
  }
  return "unknown";
}

/**
 * What the *registered* schedule actually does. `init` prints the summary once,
 * but a downgraded definition only shows up later as a missed catch-up after
 * sleep — 0.5.0 silently fell back to the plain hourly task on every
 * non-elevated Windows install, and `doctor` had no way to say so. Read the
 * live definition (not the on-disk copy, which a later `init` may have
 * rewritten) and report the reduced feature set.
 */
function inspectAutoSyncSchedule({
  home = os.homedir(),
  platform = process.platform,
  exec = runCapture,
  exists = fs.existsSync,
  readFile = (file) => fs.readFileSync(file, "utf8"),
} = {}) {
  const kind = schedulePlatform(platform);
  const label = scheduleLabel(platform);
  if (kind === "windows") {
    let xml;
    try {
      xml = decodeStream(exec("schtasks", ["/Query", "/TN", TASK_NAME, "/XML"]));
    } catch (error) {
      return { platform: kind, label, state: "missing", detail: errorText(error) };
    }
    const features = {
      catchUp: /<StartWhenAvailable>\s*true\s*</i.test(xml),
      logon: /<LogonTrigger>/.test(xml),
      retry: /<RestartOnFailure>/.test(xml),
      unlimited: /<ExecutionTimeLimit>\s*PT0S\s*</i.test(xml),
    };
    const missing = [];
    if (!features.catchUp) missing.push("catch-up");
    if (!features.logon) missing.push("logon trigger");
    if (!features.retry) missing.push("retry");
    if (!features.unlimited) missing.push("unlimited runtime");
    return {
      platform: kind,
      label,
      state: "registered",
      enhanced: missing.length === 0,
      missing,
      detail: missing.length
        ? `reduced definition (no ${missing.join(", ")})`
        : "enhanced definition (catch-up, logon, retry)",
    };
  }
  if (kind === "macos") {
    const plistPath = launchAgentPath(home);
    if (!exists(plistPath)) return { platform: kind, label, state: "missing", path: plistPath };
    return {
      platform: kind,
      label,
      state: "registered",
      enhanced: true,
      missing: [],
      path: plistPath,
      detail: "launchd agent installed",
    };
  }
  if (kind === "linux") {
    const timerPath = systemdTimerPath(home);
    if (!exists(timerPath)) return { platform: kind, label, state: "missing", path: timerPath };
    let timer = "";
    try {
      timer = readFile(timerPath);
    } catch {
      /* unreadable is reported below as the reduced state */
    }
    const persistent = /Persistent\s*=\s*true/i.test(timer);
    return {
      platform: kind,
      label,
      state: "registered",
      enhanced: persistent,
      missing: persistent ? [] : ["persistent timer"],
      path: timerPath,
      detail: persistent ? "user timer (Persistent=true)" : "user timer (no Persistent=true)",
    };
  }
  return { platform: kind, label, state: "unsupported" };
}

/**
 * Best-effort enable/disable of the registered schedule (pause/resume).
 * "Not registered" is an expected, non-fatal state: the pause flag still
 * guards every auto flavor.
 */
function setAutoSyncEnabled(enabled, { home = os.homedir(), platform = process.platform } = {}) {
  const kind = schedulePlatform(platform);
  const label = scheduleLabel(platform);
  if (kind === "windows") {
    if (!isWindows()) return { changed: false, platform: kind, label, reason: "unsupported_platform" };
    try {
      run("schtasks", ["/Change", "/TN", TASK_NAME, enabled ? "/ENABLE" : "/DISABLE"]);
      return { changed: true, platform: kind, label };
    } catch (error) {
      return { changed: false, platform: kind, label, reason: errorText(error) };
    }
  }
  if (kind === "macos") {
    const plistPath = launchAgentPath(home);
    if (!fs.existsSync(plistPath)) {
      return { changed: false, platform: kind, label, reason: "schedule_missing" };
    }
    const uid = typeof process.getuid === "function" ? process.getuid() : 501;
    const domain = `gui/${uid}/${LAUNCH_AGENT_LABEL}`;
    try {
      if (enabled) run("launchctl", ["bootstrap", `gui/${uid}`, plistPath]);
      else run("launchctl", ["bootout", domain]);
    } catch (error) {
      // Already loaded (resume) or already unloaded (pause) are both no-ops.
      if (isBenignLaunchctlFailure(error)) {
        return { changed: true, platform: kind, label };
      }
      return { changed: false, platform: kind, label, reason: errorText(error) };
    }
    return { changed: true, platform: kind, label };
  }
  if (kind === "linux") {
    if (!fs.existsSync(systemdTimerPath(home))) {
      return { changed: false, platform: kind, label, reason: "schedule_missing" };
    }
    try {
      if (enabled) run("systemctl", ["--user", "enable", "--now", SYSTEMD_TIMER_UNIT]);
      else run("systemctl", ["--user", "disable", "--now", SYSTEMD_TIMER_UNIT]);
      return { changed: true, platform: kind, label };
    } catch (error) {
      return { changed: false, platform: kind, label, reason: errorText(error) };
    }
  }
  return { changed: false, platform: kind, label, reason: "unsupported_platform" };
}

function isBenignLaunchctlFailure(error) {
  const text = String(error?.stderr || error?.message || error);
  // launchd says "already bootstrapped" / "service not found"; neither is a
  // real failure for our purpose (resume when loaded, pause when absent).
  return /already (bootstrapped|loaded)/i.test(text) ||
    /service not found|no such (process|service)|not find service/i.test(text);
}

// uninstall teardown: delete the task/agent/timer and the generated runner
// files (best-effort, idempotent).
function deleteAutoSyncSchedule({ home = os.homedir(), binDir, platform = process.platform } = {}) {
  const kind = schedulePlatform(platform);
  const label = scheduleLabel(platform);
  const removals = [];
  if (binDir) {
    for (const file of [VBS_FILE, LAUNCHER_FILE, TASK_XML_FILE, SYNC_ENTRY_FILE]) {
      try {
        fs.unlinkSync(path.join(binDir, file));
        removals.push(file);
      } catch {
        /* never installed on this platform */
      }
    }
  }
  if (kind === "windows") {
    if (!isWindows()) return { deleted: false, platform: kind, label, reason: "unsupported_platform" };
    try {
      run("schtasks", ["/Delete", "/F", "/TN", TASK_NAME]);
      return { deleted: true, platform: kind, label };
    } catch (error) {
      return { deleted: false, platform: kind, label, reason: errorText(error) };
    }
  }
  if (kind === "macos") {
    const plistPath = launchAgentPath(home);
    const uid = typeof process.getuid === "function" ? process.getuid() : 501;
    try {
      run("launchctl", ["bootout", `gui/${uid}/${LAUNCH_AGENT_LABEL}`]);
    } catch {
      /* not loaded — still remove the file below */
    }
    try {
      fs.unlinkSync(plistPath);
      return { deleted: true, platform: kind, label };
    } catch (error) {
      return { deleted: false, platform: kind, label, reason: errorText(error) };
    }
  }
  if (kind === "linux") {
    try {
      run("systemctl", ["--user", "disable", "--now", SYSTEMD_TIMER_UNIT]);
    } catch {
      /* unit not loaded or systemd unavailable — remove the files below */
    }
    let deleted = false;
    for (const unitPath of [systemdServicePath(home), systemdTimerPath(home)]) {
      try {
        fs.unlinkSync(unitPath);
        deleted = true;
      } catch {
        /* not installed */
      }
    }
    try {
      run("systemctl", ["--user", "daemon-reload"]);
    } catch {
      /* systemd unavailable */
    }
    return deleted
      ? { deleted: true, platform: kind, label }
      : { deleted: false, platform: kind, label, reason: "schedule_missing" };
  }
  return { deleted: false, platform: kind, label, reason: "unsupported_platform" };
}

// One place for the init summary copy so Windows/macOS/Linux cannot drift.
//
// Degraded registrations carry the raw rejection in `detail`. On a normal
// (non-elevated) Windows install `schtasks /Create /XML` always fails with
// "Access is denied", so showing that first line lets the user tell "re-run as
// administrator" apart from a genuinely malformed definition. Clip it to one
// short line so the summary table stays readable.
function scheduleDetailLine(value, max = 100) {
  return clipLine(firstLine(value), max);
}

// What each degraded registration actually lost, so the summary names the
// real cost instead of one blanket "no catch-up/retry".
const DEGRADED_NOTES = {
  xml_rejected: "no catch-up/retry settings",
  logon_trigger_rejected: "catch-up/retry kept, no logon trigger",
};

function formatScheduleRegistration(outcome) {
  if (!outcome) return "not registered";
  if (outcome.registered) {
    const when = "hourly, hidden window";
    if (outcome.degraded) {
      const why = scheduleDetailLine(outcome.detail);
      const note = DEGRADED_NOTES[outcome.reason] || "reduced scheduling settings";
      return `${outcome.label}: ${when} (degraded: ${outcome.reason}${why ? ` — ${why}` : ""}; ${note})`;
    }
    return `${outcome.label}: ${when} (pause/resume toggles it)`;
  }
  if (outcome.reason === "unsupported_platform") {
    return "Unsupported platform; schedule `tokenusage sync` yourself (cron/launchd)";
  }
  return `Not registered: ${outcome.reason}`;
}

function formatScheduleToggle(outcome, enabled) {
  const action = enabled ? "enabled" : "disabled";
  if (outcome?.changed) return `${outcome.label} ${action}.`;
  if (outcome?.reason === "unsupported_platform") {
    return `(Scheduled sync: not supported on this platform — the pause flag covers manual/cron runs).`;
  }
  if (outcome?.reason === "schedule_missing") {
    return `${outcome.label} not found (nothing to ${action}) — the pause flag still guards all auto syncs.`;
  }
  return `${outcome?.label || TASK_NAME} could not be ${action} (${outcome?.reason || "unknown error"}) — the pause flag still guards all auto syncs.`;
}

function formatScheduleDelete(outcome) {
  if (outcome?.deleted) return `- Scheduled sync deleted: ${outcome.label}`;
  if (outcome?.reason === "unsupported_platform") return "- Scheduled sync: none (unsupported platform)";
  return "- Scheduled sync: none";
}

module.exports = {
  TASK_NAME,
  VBS_FILE,
  LAUNCHER_FILE,
  TASK_XML_FILE,
  LAUNCH_AGENT_LABEL,
  SYSTEMD_SERVICE_UNIT,
  SYSTEMD_TIMER_UNIT,
  SCHEDULE_INTERVAL_SECONDS,
  isWindows,
  schedulePlatform,
  vbsPathFor,
  launcherPathFor,
  taskXmlPathFor,
  launchAgentPath,
  systemdUserDir,
  systemdServicePath,
  systemdTimerPath,
  cliEntryPath,
  syncEntryPathFor,
  writeSyncEntry,
  buildSyncEntryScript,
  buildHiddenRunnerVbs,
  writeHiddenRunner,
  buildSyncLauncherScript,
  writeSyncLauncher,
  buildWindowsTaskXml,
  buildLaunchAgentPlist,
  buildSystemdService,
  buildSystemdTimer,
  formatTaskStartBoundary,
  windowsUserId,
  registerAutoSyncSchedule,
  registerWindowsScheduledTask,
  registerLaunchAgent,
  registerSystemdTimer,
  scheduleState,
  inspectAutoSyncSchedule,
  scheduleLabel,
  setAutoSyncEnabled,
  deleteAutoSyncSchedule,
  formatScheduleRegistration,
  formatScheduleToggle,
  formatScheduleDelete,
  consoleEncoding,
  decodeStream,
  errorText,
};
