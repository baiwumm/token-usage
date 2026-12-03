// Token Usage desktop companion (docs/desktop-plan.md).
//
// The Rust side owns only the system face: tray, window show/hide, quit, and
// a tightly scoped bridge to the CLI's local data. No business logic lives
// here — capture and upload stay in tokenusage-cli (D2 boundary 1); local
// files are read-only; the device token and anon key never leave this file's
// parsing (only whitelisted config fields are returned to the webview).
//
// Command surface (all invokable only by the `main` webview):
//   tracker_paths       — home / tracker dir / hostname for labels
//   read_tracker_file   — allowlisted read of ~/.tokenusage/tracker/<rel>
//                         (None if missing, 8 MiB cap, exact-file allowlist +
//                         canonicalized prefix check)
//   read_tracker_tail   — append-order tail for the queue.jsonl capacity wall
//                         (≤2 MiB, whole rows only, carries the file size so
//                         pending-byte math stays whole-file accurate)
//   read_tracker_head   — newest-first sidecar head (≤512 KiB, whole rows
//                         only)
//   read_instance_config— config.json filtered to baseUrl / dashboardUrl /
//                         machineId (never deviceToken / anonKey)
//   cli_info            — `tokenusage --version` presence probe
//   run_cli             — allowlisted CLI subcommand runner (strict arg
//                         allowlist, no shell on any platform)
//   open_in_browser     — http(s)-validated default-browser open
//   open_tracker_dir    — reveal the tracker data / logs folder in Explorer
//                         (whitelisted to those two, never an arbitrary path)
//   update_tray         — JS pushes tray label texts + pause state
//   device_login_start / _poll / _cancel — managed `device-login --json`
//                         child for the pairing wizard (D3); the CLI owns the
//                         whole flow, the bridge only shepherds the process

use std::collections::VecDeque;
use std::ffi::OsStr;
use std::io::{BufRead, BufReader, ErrorKind, Read};
use std::path::PathBuf;
use std::process::{Child, ChildStderr, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, State, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;

const TRAY_ID: &str = "main-tray";
// `device-login` is deliberately absent: the wizard drives it through the
// managed device_login_* commands below — a plain run_cli call would block
// on `.output()` for the whole 16-minute pairing window and a stray second
// spawn would race the first one for config.json.
const CLI_COMMANDS: [&str; 7] = [
    "sync",
    "status",
    "doctor",
    "reconcile",
    "pause",
    "resume",
    // Read-only project profiles (docs/cli-contract.md §2.13).
    "project-profiles",
];
const MAX_TRACKER_FILE_BYTES: u64 = 8 * 1024 * 1024;
const DEFAULT_DASHBOARD_URL: &str = "https://app.token-usage.cc";
// Dead InsForge URLs the CLI keeps persisted as migration markers but refuses
// to upload to; the desktop's config whitelist drops them at read time.
const RETIRED_CONFIG_HOSTS: [&str; 3] = [
    "example.invalid", // CLI test-isolation placeholder
    "b46ug8xu.us-east.insforge.app",
    "srctyff5.us-east.insforge.app",
];

/// Relative paths the webview may read through the tracker bridge (T1.1,
/// audit 2026-12-01). Canonical containment alone made every file under the
/// tracker dir readable — including `config.json` (device token),
/// `cloud-device-token.json` and `deepseek-api-key.json`, which all live
/// there. Enumerate exactly what the UI reads; a new file needs an explicit
/// entry here AND in the CLI viewer's twin allowlist (`guard.js`) before it
/// becomes reachable.
const TRACKER_READ_ALLOWLIST: [&str; 6] = [
    "queue.jsonl",
    "session.queue.jsonl",
    "queue.state.json",
    "pause.flag.json",
    "project.repos.state.json",
    "logs/sync.log",
];

/// Exact-match gate for the three tracker read commands. Pure — unit-tested.
fn is_tracker_read_allowed(rel_path: &str) -> bool {
    TRACKER_READ_ALLOWLIST.contains(&rel_path)
}

fn tracker_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    Ok(home.join(".tokenusage").join("tracker"))
}

/// Console-less child process on Windows: a GUI process spawning a console
/// program would otherwise flash a console window (the same conhost issue the
/// CLI's scheduled task had to hide).
fn gui_command(program: impl AsRef<OsStr>) -> Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut command = Command::new(program);
        command.creation_flags(CREATE_NO_WINDOW);
        command
    }
    #[cfg(not(target_os = "windows"))]
    {
        Command::new(program)
    }
}

/// Strict per-subcommand argument allowlist for the webview-driven runner.
/// The UI only ever sends the fixed shapes below (monitor-ui's
/// monitor-header / sync-status-card / use-pairing / use-monitor), and every
/// accepted token is a known literal or digits — so a compromised webview can
/// neither smuggle shell metacharacters nor reach dangerous CLI flags
/// (`--out`, `--base-url`, `--watch`, `--anon-key-file`) through this bridge.
/// `device-login` is deliberately absent: pairing is driven exclusively
/// through the managed device_login_start / _poll / _cancel commands.
fn validate_cli_args(args: &[String]) -> Result<(), String> {
    let command = match args.first() {
        Some(value) => value.as_str(),
        None => return Err("missing command".into()),
    };
    // Belt and suspenders before the allowlists: no control characters (NUL,
    // CR/LF, ESC, …) in any token.
    if args.iter().any(|arg| arg.chars().any(char::is_control)) {
        return Err("argument contains control characters".into());
    }
    if !CLI_COMMANDS.contains(&command) {
        return Err(format!("command not allowed: {command}"));
    }
    let flags = &args[1..];
    let allowed = match command {
        "sync" => flags.is_empty() || flags == ["--auto"],
        "status" => flags.is_empty() || flags == ["--json"],
        "doctor" => flags.is_empty(),
        "pause" | "resume" | "project-profiles" => flags.is_empty(),
        "reconcile" => {
            flags.len() == 2
                && flags[0] == "--days"
                && !flags[1].is_empty()
                && flags[1].len() <= 4
                && flags[1].bytes().all(|byte| byte.is_ascii_digit())
        }
        // A command added to CLI_COMMANDS without a flag rule here stays
        // zero-flag by default — new surface must opt in explicitly.
        _ => flags.is_empty(),
    };
    if !allowed {
        return Err(format!("arguments not allowed: {flags:?}"));
    }
    Ok(())
}

/// How to start `tokenusage` on Windows. npm installs the global binary as a
/// `.cmd` shim, which CreateProcess cannot exec directly — and routing
/// through `cmd /C` made the whole command line shell-interpretable (cmd.exe
/// parses `& | > ^ %VAR%` no matter how Rust quotes argv), turning
/// webview-supplied args into an OS command-injection surface. Resolve the
/// real launch target instead: a standalone `.exe` shim when one exists
/// (pnpm / scoop style), otherwise the package's entry JS run under `node`.
#[cfg(target_os = "windows")]
enum CliLauncher {
    Exe(PathBuf),
    NodeJs(PathBuf),
}

/// Volta installs shim-only bin dirs: `bin/tokenusage.cmd` is two lines
/// delegating to `volta run` — no package next to it — while the real
/// package lives in the image dir under VOLTA_HOME (default
/// `%LOCALAPPDATA%\Volta`). Returns the package roots to probe there.
#[cfg(target_os = "windows")]
fn volta_image_package_roots(volta_home: &std::path::Path) -> Vec<PathBuf> {
    const PACKAGE: &str = "tokenusage-cli";

    vec![volta_home
        .join("tools")
        .join("image")
        .join("packages")
        .join(PACKAGE)
        .join("node_modules")
        .join(PACKAGE)]
}

/// Find the launch target on PATH (covers custom npm prefixes and other
/// package managers' bin dirs), fall back to Volta's image dir (shim-only
/// bin layout, 0.6.1), then to npm's default global prefix. Returns an
/// error when no installation can be located.
#[cfg(target_os = "windows")]
fn resolve_windows_launcher() -> Result<CliLauncher, String> {
    const PACKAGE: &str = "tokenusage-cli";

    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            // A real executable shim can be spawned directly.
            let exe = dir.join("tokenusage.exe");
            if exe.is_file() {
                return Ok(CliLauncher::Exe(exe));
            }
            // npm's `.cmd` shim lives next to node_modules/<package>.
            if dir.join("tokenusage.cmd").is_file() {
                roots.push(dir.join("node_modules").join(PACKAGE));
            }
        }
    }
    // Volta's bin dir holds shim-only launchers whose sibling node_modules
    // does not exist — probe the image dir (0.6.1; Volta machines reported
    // the CLI as missing without this).
    let volta_home = std::env::var_os("VOLTA_HOME")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("LOCALAPPDATA").map(|local| PathBuf::from(local).join("Volta"))
        });
    if let Some(home) = volta_home {
        roots.extend(volta_image_package_roots(&home));
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        roots.push(
            PathBuf::from(appdata)
                .join("npm")
                .join("node_modules")
                .join(PACKAGE),
        );
    }

    for root in roots {
        match cli_entry_from_package_json(&root) {
            Ok(Some(entry)) => return Ok(CliLauncher::NodeJs(entry)),
            Ok(None) => continue,
            Err(err) => eprintln!("cli entry probe failed at {}: {err}", root.display()),
        }
    }
    Err("tokenusage CLI not found (install with: npm install -g tokenusage-cli)".into())
}

/// Read `bin.tokenusage` out of the package's package.json and resolve it to
/// an existing file. `Ok(None)` = package present but entry unresolvable, so
/// the caller can try the next root.
#[cfg(target_os = "windows")]
fn cli_entry_from_package_json(root: &std::path::Path) -> Result<Option<PathBuf>, String> {
    let text = std::fs::read_to_string(root.join("package.json")).map_err(|e| e.to_string())?;
    let json: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let relative = match json.get("bin") {
        Some(serde_json::Value::String(value)) => value.clone(),
        Some(serde_json::Value::Object(map)) => match map.get("tokenusage") {
            Some(serde_json::Value::String(value)) => value.clone(),
            _ => return Ok(None),
        },
        _ => return Ok(None),
    };
    let entry = root.join(relative);
    if entry.is_file() {
        Ok(Some(entry))
    } else {
        Ok(None)
    }
}

/// `tokenusage` launcher. Windows resolves a real launch target (see
/// `resolve_windows_launcher`) — never a shell; other platforms exec the
/// global shim script's shebang binary directly.
fn build_cli_command(args: &[String]) -> Result<Command, String> {
    #[cfg(target_os = "windows")]
    {
        match resolve_windows_launcher()? {
            CliLauncher::Exe(exe) => {
                let mut command = gui_command(exe);
                command.args(args);
                Ok(command)
            }
            CliLauncher::NodeJs(entry) => {
                let mut command = gui_command("node");
                command.arg(entry);
                command.args(args);
                Ok(command)
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut command = gui_command("tokenusage");
        command.args(args);
        Ok(command)
    }
}

/// Tray menu run: the CLI is detached (a 4-minute manual sync must not block
/// the menu), so the window learns about it through two events — a start
/// bracket flips the action card's pending state, the done bracket re-reads
/// the tracker files (the pause flag included) once the child exits.
/// One tray-launched CLI command at a time (T3.13, audit 2026-12-01):
/// overlapping sync/pause spawns raced config.json and double-fired the tray
/// brackets.
static TRAY_CLI_INFLIGHT: AtomicBool = AtomicBool::new(false);

fn spawn_cli_watched(app: &AppHandle, args: Vec<String>) -> Result<(), String> {
    let command = args.first().cloned().unwrap_or_default();

    // Resolve and validate BEFORE the start bracket: a missing CLI or a
    // rejected argument must not strand the action card in its pending state.
    validate_cli_args(&args)?;
    let mut child_command = build_cli_command(&args)?;

    if TRAY_CLI_INFLIGHT.swap(true, Ordering::SeqCst) {
        return Err("a tray command is already running".into());
    }
    child_command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    if let Err(err) = app.emit(
        "tray-cli-start",
        TrayCliEvent {
            command: command.clone(),
            exit_code: None,
        },
    ) {
        eprintln!("tray cli event failed: {err}");
    }

    let mut child = match child_command.spawn() {
        Ok(child) => child,
        Err(err) => {
            TRAY_CLI_INFLIGHT.store(false, Ordering::SeqCst);
            return Err(err.to_string());
        }
    };
    let handle = app.clone();

    std::thread::spawn(move || {
        let exit_code = child.wait().ok().and_then(|status| status.code());
        TRAY_CLI_INFLIGHT.store(false, Ordering::SeqCst);
        if let Err(err) = handle.emit("tray-cli-done", TrayCliEvent { command, exit_code }) {
            eprintln!("tray cli event failed: {err}");
        }
    });

    Ok(())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TrayCliEvent {
    command: String,
    exit_code: Option<i32>,
}

fn open_url(raw: &str) -> Result<(), String> {
    // Parse, don't sniff (T3.13, audit 2026-12-01): the prefix check let
    // `https://host"<hooks>` and userinfo tricks through to ShellExecute.
    // tauri::Url (the url crate, re-exported — no new dependency) makes the
    // scheme and host authoritative; only the canonical serialization
    // reaches the OS opener.
    let parsed = tauri::Url::parse(raw).map_err(|e| format!("invalid url: {e}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("only http(s) URLs are allowed".into());
    }
    if parsed.host_str().is_none() {
        return Err("URL has no host".into());
    }
    let url = parsed.as_str().to_string();
    #[cfg(target_os = "windows")]
    {
        // explorer.exe hands the URL to ShellExecute directly, so `&` / `^` /
        // `%` inside a query string cannot re-enter cmd's parser the way they
        // could behind `cmd /C start` (the URL check above never allowed
        // whitespace, but cmd metacharacters were not excluded).
        Command::new("explorer")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

/// The config URL is "live" when its parsed host is not one of the retired
/// migration markers. Module-level pure fn (unit-tested): the host comes from
/// a real URL parse (T3.13) instead of the old string split that mangled
/// userinfo and query strings.
fn live_url(value: Option<String>) -> Option<String> {
    let value = value?;
    let host = tauri::Url::parse(value.trim())
        .ok()?
        .host_str()?
        .to_lowercase();
    if RETIRED_CONFIG_HOSTS.contains(&host.as_str()) {
        None
    } else {
        Some(value)
    }
}

fn read_instance_config_inner(app: &AppHandle) -> Result<InstanceConfig, String> {
    // The CLI writes config.json keys in camelCase (baseUrl / dashboardUrl /
    // machineId — see runtime-config.js); before 2026-11-09 this struct read
    // snake_case, so every whitelisted field silently read as None and the
    // tray's dashboard link fell back to the default instance.
    //
    // init deliberately keeps dead InsForge URLs persisted as migration
    // markers; the CLI's own resolver drops them at read time
    // (LEGACY_INSFORGE_HOSTS in runtime-config.js) but this raw parse would not.
    // Mirror that here: the desktop must never open a URL the CLI itself
    // refuses to upload to.
    #[derive(Deserialize, Default)]
    #[serde(default, rename_all = "camelCase")]
    struct CliConfigFields {
        base_url: Option<String>,
        dashboard_url: Option<String>,
        machine_id: Option<String>,
    }

    let path = tracker_dir(app)?.join("config.json");
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return Ok(InstanceConfig {
                base_url: None,
                dashboard_url: None,
                machine_id: None,
            })
        }
        Err(err) => return Err(err.to_string()),
    };
    let parsed: CliConfigFields = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let non_empty = |value: &Option<String>| -> Option<String> {
        value
            .as_deref()
            .filter(|v| !v.trim().is_empty())
            .map(|v| v.trim().to_string())
    };
    Ok(InstanceConfig {
        base_url: live_url(non_empty(&parsed.base_url)),
        dashboard_url: live_url(non_empty(&parsed.dashboard_url)),
        machine_id: non_empty(&parsed.machine_id),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstanceConfig {
    base_url: Option<String>,
    dashboard_url: Option<String>,
    machine_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TrackerPaths {
    tracker_dir: String,
    hostname: Option<String>,
}

#[tauri::command]
fn tracker_paths(app: AppHandle) -> Result<TrackerPaths, String> {
    let dir = tracker_dir(&app)?;
    let hostname = std::env::var("COMPUTERNAME").ok().filter(|v| !v.is_empty());
    Ok(TrackerPaths {
        tracker_dir: dir.to_string_lossy().into_owned(),
        hostname,
    })
}

/// Allowlist gate (T1.1) + canonical containment, shared by the three read
/// commands. `Ok(None)` = tracker dir or file missing (every file reads as
/// missing on a fresh machine), so commands keep their NotFound → Ok(None)
/// semantics while the canonical `PathBuf` moves into spawn_blocking and the
/// actual I/O never runs on the async worker (T3.13).
fn resolve_tracker_file(
    app: &AppHandle,
    rel_path: &str,
) -> Result<Option<std::path::PathBuf>, String> {
    if !is_tracker_read_allowed(rel_path) {
        return Err("tracker file not allowed".into());
    }
    let tracker = tracker_dir(app)?;
    let tracker_canonical = match tracker.canonicalize() {
        Ok(path) => path,
        // No CLI data dir at all → every file reads as missing.
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(err.to_string()),
    };
    let target = tracker.join(rel_path);
    let canonical = match target.canonicalize() {
        Ok(path) => path,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(err.to_string()),
    };
    if !canonical.starts_with(&tracker_canonical) {
        return Err("path outside tracker dir".into());
    }
    Ok(Some(canonical))
}

fn read_tracker_file_blocking(canonical: std::path::PathBuf) -> Result<String, String> {
    use std::io::Read;
    // Open-handle metadata (T3.13): metadata-before-open raced a concurrent
    // rewrite, and read_to_string was unbounded if the file grew after the
    // size check. One handle gives consistent size+bytes; take() bounds it.
    let file = std::fs::File::open(&canonical).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if meta.len() > MAX_TRACKER_FILE_BYTES {
        return Err("tracker file too large".into());
    }
    let mut text = String::new();
    file.take(MAX_TRACKER_FILE_BYTES)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    Ok(text)
}

#[tauri::command]
async fn read_tracker_file(app: AppHandle, rel_path: String) -> Result<Option<String>, String> {
    let canonical = resolve_tracker_file(&app, &rel_path)?;
    tauri::async_runtime::spawn_blocking(move || match canonical {
        Some(canonical) => read_tracker_file_blocking(canonical).map(Some),
        None => Ok(None),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Read only the tail of a tracker file, with the file's total size. The
/// capacity-wall fallback for `queue.jsonl`: the queue is the append-only
/// last-wins reconcile baseline and grows forever, so once it passes the 8 MiB
/// whole-read cap the monitor switches to the newest window (rows are
/// newest-LAST, exactly the append order). Same canonical guard as
/// `read_tracker_file`; the partial first line inside the tail window is
/// dropped, so the caller only ever receives whole JSONL rows. Cap: 2 MiB
/// (~ several months of hourly buckets). `file_size` lets the webview keep
/// `queue.state.json`'s whole-file offset meaningful (pending bytes stay
/// correct on the partial view).
#[tauri::command]
async fn read_tracker_tail(
    app: AppHandle,
    rel_path: String,
    max_bytes: Option<u64>,
) -> Result<Option<TailRead>, String> {
    let canonical = resolve_tracker_file(&app, &rel_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::{Read, Seek, SeekFrom};

        const MAX_TAIL_BYTES: u64 = 2 * 1024 * 1024;
        let Some(canonical) = canonical else {
            return Ok(None);
        };
        let mut file = std::fs::File::open(&canonical).map_err(|e| e.to_string())?;
        let meta = file.metadata().map_err(|e| e.to_string())?;
        let cap = max_bytes.unwrap_or(MAX_TAIL_BYTES).min(MAX_TAIL_BYTES);
        let start = meta.len().saturating_sub(cap);
        file.seek(SeekFrom::Start(start))
            .map_err(|e| e.to_string())?;
        let mut buffer = Vec::new();
        // take() bounds the read: a producer appending during the window used
        // to make read_to_end run past the cap (T3.13).
        (&mut file)
            .take(cap)
            .read_to_end(&mut buffer)
            .map_err(|e| e.to_string())?;
        let file_size = meta.len();
        let text = tail_whole_rows(buffer, start > 0);

        Ok(Some(TailRead { text, file_size }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TailRead {
    text: Option<String>,
    file_size: u64,
}

/// Whole JSONL rows from a tail window: when the window starts mid-file the
/// partial first line is dropped (up to and including its newline); no
/// complete line inside the window yields None. Pure — unit-tested.
fn tail_whole_rows(mut buffer: Vec<u8>, had_prefix: bool) -> Option<String> {
    if had_prefix {
        let position = buffer.iter().position(|byte| *byte == b'\n')?;
        buffer.drain(..=position);
    }
    let text = String::from_utf8_lossy(&buffer).into_owned();

    (!text.is_empty()).then_some(text)
}

/// Whole JSONL rows from a head read. A window ending exactly on a newline
/// keeps that complete row (strip the trailing terminator); anything else
/// drops the partial tail after the last newline. A full-file read returns the
/// text verbatim — an empty file reads as an empty string, matching the whole
/// file's own parse. Pure — unit-tested (the old rfind-on-raw-text logic lost
/// the final complete row whenever the window landed exactly on a line
/// boundary, which is what these tests pin).
fn head_whole_rows(text: String, whole_file: bool) -> Option<String> {
    if whole_file {
        return Some(text);
    }
    if let Some(stripped) = text.strip_suffix('\n') {
        return Some(stripped.to_string());
    }
    text.rfind('\n')
        .and_then(|position| (position > 0).then(|| text[..position].to_string()))
}

/// Read only the head of a tracker file. `session.queue.jsonl` is rewritten in
/// descending `ended_at` order (newest rows FIRST), so the tail read used for
/// append-only logs would return the OLDEST sessions. Same canonical guard and
/// 512 KiB cap; a cut in the middle of the final line is dropped so the parser
/// only sees whole JSONL rows (0.4.2).
#[tauri::command]
async fn read_tracker_head(
    app: AppHandle,
    rel_path: String,
    max_bytes: Option<u64>,
) -> Result<Option<String>, String> {
    let canonical = resolve_tracker_file(&app, &rel_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;

        const MAX_HEAD_BYTES: u64 = 512 * 1024;
        let Some(canonical) = canonical else {
            return Ok(None);
        };
        let mut file = std::fs::File::open(&canonical).map_err(|e| e.to_string())?;
        let meta = file.metadata().map_err(|e| e.to_string())?;
        let limit = max_bytes.unwrap_or(MAX_HEAD_BYTES).min(MAX_HEAD_BYTES);
        let to_read = limit.min(meta.len());
        // take()+read_to_end instead of read_exact: a concurrent rewrite that
        // shrank the file below the planned window surfaced as UnexpectedEof
        // before; reading what is actually there degrades gracefully (T3.13).
        let mut buffer = Vec::with_capacity(to_read as usize);
        (&mut file)
            .take(to_read)
            .read_to_end(&mut buffer)
            .map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&buffer).into_owned();

        Ok(head_whole_rows(text, buffer.len() as u64 == meta.len()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn read_instance_config(app: AppHandle) -> Result<InstanceConfig, String> {
    read_instance_config_inner(&app)
}

#[derive(Serialize)]
struct CliInfo {
    available: bool,
    version: Option<String>,
}

fn probe_cli_version() -> CliInfo {
    let output = build_cli_command(&["--version".to_string()])
        .and_then(|mut command| command.output().map_err(|e| e.to_string()));
    match output {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            CliInfo {
                available: true,
                version: (!text.is_empty()).then_some(text),
            }
        }
        _ => CliInfo {
            available: false,
            version: None,
        },
    }
}

#[tauri::command]
async fn cli_info() -> CliInfo {
    tauri::async_runtime::spawn_blocking(probe_cli_version)
        .await
        .unwrap_or(CliInfo {
            available: false,
            version: None,
        })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CliRunResult {
    resolved: bool,
    exit_code: Option<i32>,
    stdout: String,
    stderr: String,
}

#[tauri::command]
async fn run_cli(args: Vec<String>) -> Result<CliRunResult, String> {
    validate_cli_args(&args)?;
    tauri::async_runtime::spawn_blocking(move || match build_cli_command(&args) {
        Ok(mut command) => match command.output() {
            Ok(out) => Ok(CliRunResult {
                resolved: true,
                exit_code: out.status.code(),
                stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
            }),
            Err(err) => Ok(CliRunResult {
                resolved: false,
                exit_code: None,
                stdout: String::new(),
                stderr: err.to_string(),
            }),
        },
        // CLI not installed or entry unresolvable: a graceful "not resolved"
        // card instead of an error — the UI renders this as install guidance.
        Err(err) => Ok(CliRunResult {
            resolved: false,
            exit_code: None,
            stdout: String::new(),
            stderr: err,
        }),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_in_browser(url: String) -> Result<(), String> {
    open_url(&url)
}

/// Reveal one of the tracker's own folders in the OS file manager (settings
/// "数据目录 / 日志目录"). The whitelist keeps this from becoming an arbitrary
/// path opener exposed to the webview, and a missing folder is reported rather
/// than silently doing nothing (a fresh machine has no `logs/` until the CLI
/// runs once).
#[tauri::command]
fn open_tracker_dir(app: AppHandle, which: String) -> Result<(), String> {
    let base = tracker_dir(&app)?;
    let target = match which.as_str() {
        "tracker" => base,
        "logs" => base.join("logs"),
        other => return Err(format!("unknown directory: {other}")),
    };
    if !target.is_dir() {
        return Err(format!("directory missing: {}", target.display()));
    }
    open_path(&target)
}

#[cfg(windows)]
fn open_path(path: &std::path::Path) -> Result<(), String> {
    Command::new("explorer")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("open failed: {e}"))
}

#[cfg(target_os = "macos")]
fn open_path(path: &std::path::Path) -> Result<(), String> {
    Command::new("open")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("open failed: {e}"))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_path(path: &std::path::Path) -> Result<(), String> {
    Command::new("xdg-open")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("open failed: {e}"))
}

/// Filename guard shared by the export commands: a strict whitelist (our call
/// sites emit `token-usage-<digits>.png` / `token-usage-sessions-<dates>.csv`),
/// so no path component can escape the target folder.
fn validate_export_filename(filename: &str) -> Result<(&str, &str), String> {
    if filename.len() > 120 {
        return Err("filename too long".into());
    }
    if !filename
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return Err("filename not allowed".into());
    }
    match filename.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() => {
            // Extension allowlist (T3.13, audit 2026-12-01): the character
            // whitelist alone accepted payload.exe / drop.bat / run.ps1 — an
            // arbitrary executable landed in Downloads or the chosen folder
            // with no confirmation. Only the two shapes the UI emits pass.
            if !matches!(ext.to_ascii_lowercase().as_str(), "png" | "csv") {
                return Err("extension not allowed".into());
            }
            Ok((stem, ext))
        }
        _ => Err("filename must have an extension".into()),
    }
}

/// Exports are UI-rendered PNGs or CSV tables; a hard cap turns memory or
/// disk exhaustion into a clean error instead of an OOM (T3.13).
const MAX_EXPORT_BYTES: usize = 20 * 1024 * 1024;

fn check_export_size(contents: &[u8]) -> Result<(), String> {
    if contents.len() > MAX_EXPORT_BYTES {
        return Err(format!(
            "export exceeds {} MiB",
            MAX_EXPORT_BYTES / (1024 * 1024)
        ));
    }
    Ok(())
}

/// Save user-initiated exports (share-card PNG) to the OS Downloads folder —
/// the desktop counterpart of the web's `<a download>` (desktop-2026-11.md 附录（原 desktop-plan）§12.13).
/// A name collision suffixes `-2`, `-3`, … instead of overwriting.
#[tauri::command]
async fn save_to_downloads(
    app: AppHandle,
    filename: String,
    contents: Vec<u8>,
) -> Result<String, String> {
    let (stem, ext) = validate_export_filename(&filename)?;
    let (stem, ext) = (stem.to_string(), ext.to_string());
    check_export_size(&contents)?;
    let dir = app
        .path()
        .download_dir()
        .map_err(|e| format!("download dir unavailable: {e}"))?;

    // Off the IPC thread and onto a blocking worker (T3.13); create_new under
    // a bounded suffix loop replaces the exists()+write TOCTOU — racing saves
    // land on distinct names or one fails cleanly.
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Write;
        let mut candidate = dir.join(&filename);
        let mut counter = 2;
        loop {
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&candidate)
            {
                Ok(mut file) => {
                    file.write_all(&contents)
                        .map_err(|e| format!("write failed: {e}"))?;
                    return Ok(candidate.to_string_lossy().into_owned());
                }
                Err(err) if err.kind() == ErrorKind::AlreadyExists => {
                    if counter > 1000 {
                        return Err("could not find a free filename".into());
                    }
                    candidate = dir.join(format!("{stem}-{counter}.{ext}"));
                    counter += 1;
                }
                Err(err) => return Err(format!("write failed: {err}")),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Save an export through the native save dialog, defaulting to the Desktop
/// folder (operator request 2026-11-12: the CSV export must let the user pick
/// the landing spot instead of always writing to Downloads). Returns the
/// chosen path, or `None` when the dialog was cancelled. The dialog is driven
/// here rather than from the webview, so no arbitrary-path write command is
/// ever exposed to JS.
#[tauri::command]
async fn save_file_as(
    app: AppHandle,
    filename: String,
    contents: Vec<u8>,
) -> Result<Option<String>, String> {
    let (_, ext) = validate_export_filename(&filename)?;
    let default_dir = app
        .path()
        .desktop_dir()
        .or_else(|_| app.path().document_dir())
        .map_err(|e| format!("default save dir unavailable: {e}"))?;
    let ext = ext.to_ascii_lowercase();
    let mut builder = app
        .dialog()
        .file()
        .set_title("保存导出文件")
        .set_file_name(&filename)
        .set_directory(default_dir);

    builder = builder.add_filter(ext.to_ascii_uppercase(), &[ext.as_str()]);

    // Non-blocking callback API (safe off the main thread); a blocking thread
    // parks on the channel until the user confirms or cancels.
    let (tx, rx) = std::sync::mpsc::channel();
    builder.save_file(move |path| {
        let _ = tx.send(path);
    });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("unsupported save target: {e}"))?;

    check_export_size(&contents)?;
    // Same off-thread discipline as save_to_downloads (T3.13).
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::write(&path, contents).map_err(|e| format!("write failed: {e}"))?;
        Ok::<Option<String>, String>(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| e.to_string())?
}

// --- D3 device login: managed `device-login --json` child process ---
//
// The CLI owns the entire pairing flow (authorize → browser approval → poll
// → token write); the bridge only keeps the process alive between polls and
// relays display fields. The authorize blob's `device_code` never leaves the
// reader thread: whoever holds it could poll the server for the freshly
// minted device token after approval, so it is dropped like a secret and the
// webview only ever sees user_code + verification URLs (docs/desktop-plan.md
// §3 boundary 3).

const DEVICE_LOGIN_TAIL_LINES: usize = 50;
const MAX_AUTH_BLOB_BYTES: usize = 64 * 1024;
const DEVICE_LOGIN_DRAIN_WAIT: Duration = Duration::from_millis(500);

/// Poison-tolerant lock: release builds abort on panic, so a poisoned mutex
/// must never take the whole tray down.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AuthCode {
    user_code: String,
    verification_uri: String,
    verification_uri_complete: Option<String>,
    /// Serialized as `expiresInSec` — the webview's `AuthCode` field name.
    expires_in_sec: Option<u64>,
}

/// Picks the display fields out of the authorize response; everything else
/// (device_code first of all) is dropped with the parsed value.
fn whitelist_auth(value: &serde_json::Value) -> Option<AuthCode> {
    let text = |key: &str| -> Option<String> {
        value
            .get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    };
    let expires_in = value.get("expires_in").and_then(|v| {
        v.as_u64().or_else(|| {
            v.as_f64()
                .filter(|f| f.is_finite() && *f >= 0.0)
                .map(|f| f as u64)
        })
    });
    Some(AuthCode {
        user_code: text("user_code")?,
        verification_uri: text("verification_uri")?,
        verification_uri_complete: text("verification_uri_complete"),
        expires_in_sec: expires_in,
    })
}

/// Line reader that never stops on invalid UTF-8: `cmd`'s own errors come in
/// the console codepage (GBK on zh-CN Windows), and a reader that bailed on
/// them would leave the child blocked on a full pipe.
fn for_each_lossy_line(stream: impl Read, mut on_line: impl FnMut(String)) {
    let mut reader = BufReader::new(stream);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let text = String::from_utf8_lossy(&buf);
                on_line(text.trim_end_matches(['\r', '\n']).to_string());
            }
        }
    }
}

fn push_tail(tail: &Mutex<VecDeque<String>>, line: String) {
    let mut guard = lock(tail);
    if guard.len() >= DEVICE_LOGIN_TAIL_LINES {
        guard.pop_front();
    }
    guard.push_back(line);
}

fn spawn_stdout_reader(
    stdout: ChildStdout,
    code: Arc<Mutex<Option<AuthCode>>>,
    tail: Arc<Mutex<VecDeque<String>>>,
    done: Arc<AtomicUsize>,
) {
    std::thread::spawn(move || {
        // `device-login --json` prints a status line, then the pretty-printed
        // authorize JSON (one top-level object), then the approval line. The
        // blob goes through the brace-anchored accumulator and never reaches
        // the tail buffer.
        let mut candidate = String::new();
        for_each_lossy_line(stdout, |line| {
            if candidate.is_empty() && !line.trim_start().starts_with('{') {
                push_tail(&tail, line);
                return;
            }
            if !candidate.is_empty() {
                candidate.push('\n');
            }
            candidate.push_str(&line);
            match serde_json::from_str::<serde_json::Value>(&candidate) {
                Ok(value) => {
                    if let Some(auth) = whitelist_auth(&value) {
                        *lock(&code) = Some(auth);
                    }
                    candidate.clear();
                }
                // Incomplete blob: keep accumulating up to a sane bound.
                Err(err) if err.is_eof() && candidate.len() < MAX_AUTH_BLOB_BYTES => {}
                // Not JSON after all (or runaway): drop it — it may hold the
                // device_code, so it never falls through to the tail.
                Err(_) => candidate.clear(),
            }
        });
        done.fetch_add(1, Ordering::Release);
    });
}

fn spawn_stderr_reader(
    stderr: ChildStderr,
    tail: Arc<Mutex<VecDeque<String>>>,
    done: Arc<AtomicUsize>,
) {
    std::thread::spawn(move || {
        for_each_lossy_line(stderr, |line| push_tail(&tail, line));
        done.fetch_add(1, Ordering::Release);
    });
}

struct ActiveDeviceLogin {
    child: Child,
    code: Arc<Mutex<Option<AuthCode>>>,
    stdout_tail: Arc<Mutex<VecDeque<String>>>,
    stderr_tail: Arc<Mutex<VecDeque<String>>>,
    readers: usize,
    readers_done: Arc<AtomicUsize>,
}

impl ActiveDeviceLogin {
    fn output_tail(&self) -> String {
        let stdout = lock(&self.stdout_tail)
            .iter()
            .cloned()
            .collect::<Vec<_>>()
            .join("\n");
        let stderr = lock(&self.stderr_tail)
            .iter()
            .cloned()
            .collect::<Vec<_>>()
            .join("\n");
        [stdout, stderr]
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Bounded wait for both pipes to hit EOF after the child exited, so the
    /// final error line is in the tail before the webview reads it.
    fn wait_for_readers(&self) {
        let deadline = Instant::now() + DEVICE_LOGIN_DRAIN_WAIT;
        while self.readers_done.load(Ordering::Acquire) < self.readers && Instant::now() < deadline
        {
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[derive(Default)]
struct DeviceLoginState(Mutex<Option<ActiveDeviceLogin>>);

/// `cmd /C tokenusage` → npm/Volta shim → node: killing `cmd` alone would
/// orphan node, which keeps polling the server for the whole pairing window.
fn kill_process_tree(child: &mut Child) {
    if matches!(child.try_wait(), Ok(Some(_))) {
        return;
    }
    #[cfg(target_os = "windows")]
    {
        let pid = child.id().to_string();
        let _ = gui_command("taskkill")
            .args(["/PID", pid.as_str(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn stop_device_login(state: &DeviceLoginState) {
    let taken = lock(&state.0).take();
    if let Some(mut active) = taken {
        kill_process_tree(&mut active.child);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceLoginPoll {
    running: bool,
    exit_code: Option<i32>,
    code: Option<AuthCode>,
    output_tail: String,
}

#[tauri::command]
async fn device_login_start(state: State<'_, Arc<DeviceLoginState>>) -> Result<(), String> {
    let state = state.inner().clone();
    // taskkill + reader drains block; keep them off the async workers (T3.13).
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = lock(&state.0);
        if let Some(active) = guard.as_mut() {
            match active.child.try_wait() {
                // Confirmed alive: refuse the second spawn (a stray child would
                // race the first one for config.json).
                Ok(None) => return Err("device login is already running".into()),
                // Exited, or the pipe state is unreadable — either way the slot
                // must not leak the old child, so the replacement below takes it.
                Ok(Some(_)) | Err(_) => kill_process_tree(&mut active.child),
            }
        }
        let mut command = build_cli_command(&["device-login".to_string(), "--json".to_string()])?;
        command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = command.spawn().map_err(|e| e.to_string())?;
        let code = Arc::new(Mutex::new(None));
        let stdout_tail = Arc::new(Mutex::new(VecDeque::new()));
        let stderr_tail = Arc::new(Mutex::new(VecDeque::new()));
        let readers_done = Arc::new(AtomicUsize::new(0));
        let mut readers = 0;
        if let Some(out) = child.stdout.take() {
            spawn_stdout_reader(out, code.clone(), stdout_tail.clone(), readers_done.clone());
            readers += 1;
        }
        if let Some(err) = child.stderr.take() {
            spawn_stderr_reader(err, stderr_tail.clone(), readers_done.clone());
            readers += 1;
        }
        *guard = Some(ActiveDeviceLogin {
            child,
            code,
            stdout_tail,
            stderr_tail,
            readers,
            readers_done,
        });
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn device_login_poll(
    state: State<'_, Arc<DeviceLoginState>>,
) -> Result<DeviceLoginPoll, String> {
    let state = state.inner().clone();
    // wait_for_readers sleeps up to 500 ms under the mutex — blocking work
    // that used to park a Tokio worker (T3.13).
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = lock(&state.0);
        let Some(active) = guard.as_mut() else {
            return Ok(DeviceLoginPoll {
                running: false,
                exit_code: None,
                code: None,
                output_tail: String::new(),
            });
        };
        match active.child.try_wait() {
            Ok(None) => Ok(DeviceLoginPoll {
                running: true,
                exit_code: None,
                code: lock(&active.code).clone(),
                output_tail: active.output_tail(),
            }),
            Ok(Some(status)) => {
                active.wait_for_readers();
                let poll = DeviceLoginPoll {
                    running: false,
                    exit_code: status.code(),
                    code: lock(&active.code).clone(),
                    output_tail: active.output_tail(),
                };
                // The exit state is delivered exactly once — free the slot so
                // the tail buffers don't sit in memory until the next start
                // or cancel (T3.13).
                *guard = None;
                Ok(poll)
            }
            Err(err) => Ok(DeviceLoginPoll {
                running: false,
                exit_code: None,
                code: None,
                output_tail: err.to_string(),
            }),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn device_login_cancel(state: State<'_, Arc<DeviceLoginState>>) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || stop_device_login(&state))
        .await
        .map_err(|e| e.to_string())
}

/// Menu-item handles + pause mirror so the webview can push tray label
/// updates; the tray's pause action reads the mirrored flag to decide
/// between `pause` and `resume`.
struct TrayHandles {
    metric: MenuItem<tauri::Wry>,
    status: MenuItem<tauri::Wry>,
    pause: MenuItem<tauri::Wry>,
    /// Period radio group: exactly one is checked, driven by the webview.
    period_today: CheckMenuItem<tauri::Wry>,
    period_week: CheckMenuItem<tauri::Wry>,
    period_month: CheckMenuItem<tauri::Wry>,
    period_all: CheckMenuItem<tauri::Wry>,
    paused: Mutex<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrayLabels {
    /// Period-aware usage line ("近 7 天 tokens：…"), set from the webview.
    metric: String,
    status: String,
    pause_action: String,
    /// Active period (`today` / `7d` / `30d` / `all`) for the check marks.
    period: String,
    paused: bool,
}

#[tauri::command]
fn update_tray(handles: State<TrayHandles>, labels: TrayLabels) -> Result<(), String> {
    handles
        .metric
        .set_text(&labels.metric)
        .map_err(|e| e.to_string())?;
    handles
        .status
        .set_text(&labels.status)
        .map_err(|e| e.to_string())?;
    handles
        .pause
        .set_text(&labels.pause_action)
        .map_err(|e| e.to_string())?;
    for (item, key) in [
        (&handles.period_today, "today"),
        (&handles.period_week, "7d"),
        (&handles.period_month, "30d"),
        (&handles.period_all, "all"),
    ] {
        item.set_checked(labels.period == key)
            .map_err(|e| e.to_string())?;
    }
    // Same poison-tolerant lock as the tray menu reads: a poisoned mutex must
    // never wedge a label push.
    *lock(&handles.paused) = labels.paused;
    Ok(())
}

fn dashboard_url_for_tray(app: &AppHandle) -> String {
    let config = read_instance_config_inner(app).ok();
    config
        .and_then(|c| c.dashboard_url.or(c.base_url))
        .unwrap_or_else(|| DEFAULT_DASHBOARD_URL.to_string())
}

fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Whether the shell actually accepted the tray icon.
///
/// `TrayIconBuilder::build` only fails when the hidden window cannot be
/// created: `tray-icon` deliberately ignores a rejected `Shell_NotifyIcon`
/// (it waits for `TaskbarCreated` and retries). A lower-integrity process
/// cannot post to an elevated taskbar at all, so on a UAC-off session the
/// icon never registers while `build` still returns `Ok` — `rect()` is the
/// only honest answer.
fn tray_registered<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    app.tray_by_id(TRAY_ID)
        .map(|tray| matches!(tray.rect(), Ok(Some(_))))
        .unwrap_or(false)
}

/// Tray visibility for the webview, so a machine where the shell rejected the
/// icon gets an explanation instead of silently losing the tray. Polled a few
/// times after the window loads: registration can land just after the query.
#[tauri::command]
fn tray_status(app: AppHandle) -> bool {
    tray_registered(&app)
}

fn create_tray(app: &tauri::App) -> tauri::Result<()> {
    let metric = MenuItem::with_id(app, "tray-metric", "今日 tokens：…", false, None::<&str>)?;
    let status = MenuItem::with_id(app, "tray-status", "采集：正常", false, None::<&str>)?;
    // Period switch (desktop-2026-11.md 附录（原 desktop-plan）§12.14): the menu mirrors the header's
    // 今日 / 7D / 30D / 总计 filter and writes the same preference.
    // Check items instead of plain entries: the menu must say which period is
    // active (operator 2026-11-12 round 2). Default follows the preference
    // default (今日); the webview re-syncs all four on every label push.
    let period_today =
        CheckMenuItem::with_id(app, "period-today", "今日", true, true, None::<&str>)?;
    let period_week = CheckMenuItem::with_id(app, "period-7d", "7D", true, false, None::<&str>)?;
    let period_month = CheckMenuItem::with_id(app, "period-30d", "30D", true, false, None::<&str>)?;
    let period_all = CheckMenuItem::with_id(app, "period-all", "总计", true, false, None::<&str>)?;
    let sync_now = MenuItem::with_id(app, "sync-now", "立即同步", true, None::<&str>)?;
    let pause = MenuItem::with_id(app, "pause-toggle", "暂停采集", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "打开主窗口", true, None::<&str>)?;
    let dashboard =
        MenuItem::with_id(app, "open-dashboard", "打开 Web 仪表盘", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[
            &metric,
            &status,
            &sep1,
            &period_today,
            &period_week,
            &period_month,
            &period_all,
            &sep2,
            &sync_now,
            &pause,
            &sep3,
            &show,
            &dashboard,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Token Usage")
        .menu(&menu);
    // Icon absence is a packaging bug, not a panic-worthy invariant (T3.13):
    // `panic = "abort"` made this expect take the whole process down.
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            // Period switch: the webview owns the preference and the labels,
            // so the menu only forwards the choice.
            "period-today" | "period-7d" | "period-30d" | "period-all" => {
                let period = event.id.as_ref().trim_start_matches("period-");
                // Re-assert all four check marks immediately (T3.13): clicking
                // an already-checked radio item toggled it OFF at the OS level,
                // and nothing re-checked it until the next webview label push —
                // a visible zero-checked menu.
                let handles = app.state::<TrayHandles>();
                for (item, key) in [
                    (&handles.period_today, "today"),
                    (&handles.period_week, "7d"),
                    (&handles.period_month, "30d"),
                    (&handles.period_all, "all"),
                ] {
                    let _ = item.set_checked(period == key);
                }
                if let Err(err) = app.emit("tray-period", period) {
                    eprintln!("tray period emit failed: {err}");
                }
            }
            "sync-now" => {
                let args = vec!["sync".to_string(), "--auto".to_string()];
                if let Err(err) = spawn_cli_watched(app, args) {
                    eprintln!("tray sync spawn failed: {err}");
                }
            }
            "pause-toggle" => {
                let paused = {
                    let handles = app.state::<TrayHandles>();
                    let guard = lock(&handles.paused);
                    *guard
                };
                let command = if paused { "resume" } else { "pause" };
                if let Err(err) = spawn_cli_watched(app, vec![command.to_string()]) {
                    eprintln!("tray {command} spawn failed: {err}");
                }
            }
            "open-dashboard" => {
                let url = dashboard_url_for_tray(app);
                if let Err(err) = open_url(&url) {
                    eprintln!("tray dashboard open failed: {err}");
                }
            }
            "show" => show_main_window(app),
            "quit" => {
                // A pending pairing must not outlive the app as an orphan
                // node process polling the server.
                if let Some(state) = app.try_state::<Arc<DeviceLoginState>>() {
                    stop_device_login(state.inner());
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // Left click surfaces the monitor window; the menu stays on the
            // right button for the classic tray interaction.
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;

    app.manage(TrayHandles {
        metric,
        status,
        pause,
        period_today,
        period_week,
        period_month,
        period_all,
        paused: Mutex::new(false),
    });

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Registered first (the plugin documents this): a second launch hands
        // its argv to the running instance and exits, so the tray/monitor is
        // never duplicated.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_notification::init())
        // Native save dialog for the sessions CSV export (default Desktop).
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // D5 updater: the webview checks the GitHub Releases manifest and
        // relaunches through the process plugin after an in-place install.
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Arc'd so the device_login_* commands can move a clone into
        // spawn_blocking workers (T3.13).
        .manage(Arc::new(DeviceLoginState::default()))
        .invoke_handler(tauri::generate_handler![
            tracker_paths,
            read_tracker_file,
            read_tracker_tail,
            read_tracker_head,
            read_instance_config,
            cli_info,
            run_cli,
            open_in_browser,
            open_tracker_dir,
            save_to_downloads,
            save_file_as,
            update_tray,
            tray_status,
            device_login_start,
            device_login_poll,
            device_login_cancel,
        ])
        .setup(|app| {
            create_tray(app)?;
            // D11 geometry restore watchdog: the window config starts hidden
            // so the webview can apply the saved geometry before show() (no
            // startup jump). If the webview never gets there, this shows the
            // default-centered window instead of stranding the app.
            if let Some(window) = app.get_webview_window("main") {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(3));
                    if let Ok(false) = window.is_visible() {
                        // A registered tray means close-to-tray works: a
                        // window hidden within the first 3s was hidden ON
                        // PURPOSE (user → tray), not stranded — forcing it
                        // back used to fight the user (T3.13).
                        if !tray_registered(&handle) {
                            let _ = window.show();
                        }
                    }
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Close-to-tray: the monitor keeps watching from the tray; a real
            // quit goes through the tray menu so the process stays intentional.
            // When the shell never registered the icon (the app's integrity
            // level is lower than the taskbar's — typically a low-integrity
            // parent, NOT UAC being off; see 0.3.1) there is no tray menu to
            // quit from. Let the close go through in that case instead of
            // minimizing forever with no exit path; TrayNote explains it.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && tray_registered(window.app_handle()) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // Any exit path — tray quit, updater relaunch, window close with
            // no tray — must not orphan the pairing child (T3.13): the quit
            // menu handled it, but CloseRequested/relaunch never did.
            if let RunEvent::Exit = event {
                if let Some(state) = app.try_state::<Arc<DeviceLoginState>>() {
                    stop_device_login(state.inner());
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    // --- head_whole_rows: the cut rules read_tracker_head (0.4.2) serves the
    // newest-first session sidecar with. The boundary case here is exactly the
    // bug the 2026-11-15 audit fixed: a window landing on a newline used to
    // lose that final complete row on every read. ---

    #[test]
    fn head_keeps_the_last_complete_row_when_the_window_lands_on_a_newline() {
        let text = "row1\nrow2\nrow3\n".to_string();

        assert_eq!(
            head_whole_rows(text, false),
            Some("row1\nrow2\nrow3".into())
        );
    }

    #[test]
    fn head_drops_a_partial_final_line() {
        let text = "row1\nrow2\nrow3_par".to_string();

        assert_eq!(head_whole_rows(text, false), Some("row1\nrow2".into()));
    }

    #[test]
    fn head_returns_none_when_the_first_line_is_cut_with_no_newline() {
        assert_eq!(head_whole_rows("row1_par".to_string(), false), None);
    }

    #[test]
    fn head_full_file_read_returns_the_text_verbatim() {
        assert_eq!(
            head_whole_rows("row1\nrow2\n".to_string(), true),
            Some("row1\nrow2\n".into())
        );
        // An empty file reads as an empty string, matching the whole file.
        assert_eq!(head_whole_rows(String::new(), true), Some(String::new()));
    }

    // --- tail_whole_rows: the capacity-wall window over the append-order
    // queue baseline. The window starts mid-file whenever the queue passed
    // the whole-read cap, so the first (partial) line must go. ---

    #[test]
    fn tail_drops_the_partial_first_line() {
        let buffer = b"..older\nrow1\nrow2\nrow3_par".to_vec();

        assert_eq!(
            tail_whole_rows(buffer, true),
            Some("row1\nrow2\nrow3_par".into())
        );
    }

    #[test]
    fn tail_drops_the_partial_first_line_even_when_it_is_the_only_content() {
        assert_eq!(tail_whole_rows(b"row1_par".to_vec(), true), None);
        // The partial first line ends the window: draining it leaves nothing.
        assert_eq!(
            tail_whole_rows(b"older\nrow1\n".to_vec(), true),
            Some("row1\n".into())
        );
    }

    #[test]
    fn tail_window_starting_at_zero_keeps_everything() {
        assert_eq!(
            tail_whole_rows(b"row1\nrow2\n".to_vec(), false),
            Some("row1\nrow2\n".into())
        );
        assert_eq!(tail_whole_rows(Vec::new(), false), None);
    }

    // --- validate_export_filename: the save_to_downloads / save_file_as
    // guard. No separator, no traversal, no metacharacters may pass. ---

    #[test]
    fn export_filename_accepts_the_shapes_we_emit() {
        assert_eq!(
            validate_export_filename("token-usage-20261115.png"),
            Ok(("token-usage-20261115", "png"))
        );
        assert_eq!(
            validate_export_filename("token-usage-sessions-20261101-20261115.csv"),
            Ok(("token-usage-sessions-20261101-20261115", "csv"))
        );
    }

    #[test]
    fn export_filename_rejects_separators_and_metacharacters() {
        assert!(validate_export_filename("../evil.png").is_err());
        assert!(validate_export_filename("a/b.png").is_err());
        assert!(validate_export_filename("a b.png").is_err());
        assert!(validate_export_filename("a&b.png").is_err());
        assert!(validate_export_filename(".png").is_err());
        assert!(validate_export_filename("noext").is_err());
        let long = format!("{}.png", "a".repeat(118));
        assert!(validate_export_filename(&long).is_err());
    }

    // --- T3.13 (audit 2026-12-01): the character whitelist alone accepted
    // payload.exe / drop.bat — an arbitrary executable into Downloads or the
    // chosen folder with no confirmation. Only the two shapes the UI emits
    // (png / csv) pass. ---

    #[test]
    fn export_filename_rejects_executable_extensions() {
        for name in [
            "payload.exe",
            "drop.bat",
            "run.ps1",
            "x.cmd",
            "x.msi",
            "x.svg",
        ] {
            assert!(
                validate_export_filename(name).is_err(),
                "{name} must be rejected"
            );
        }
        // Case-insensitive allowance for the two real shapes.
        assert!(validate_export_filename("a.PNG").is_ok());
        assert!(validate_export_filename("a.CSV").is_ok());
    }

    // --- T3.13: live_url now parses (tauri::Url) instead of string-splitting
    // the authority segment, which mangled userinfo and query strings. ---

    #[test]
    fn live_url_drops_retired_hosts_and_keeps_live_ones() {
        assert_eq!(
            live_url(Some("https://app.token-usage.cc".into())).as_deref(),
            Some("https://app.token-usage.cc")
        );
        assert_eq!(live_url(Some("https://example.invalid".into())), None);
        assert_eq!(
            live_url(Some("https://b46ug8xu.us-east.insforge.app".into())),
            None
        );
        assert_eq!(live_url(None), None);
    }

    #[test]
    fn live_url_handles_userinfo_query_and_invalid_input() {
        // The old split took "user@app.example" as the host; parse the URL.
        assert_eq!(
            live_url(Some("https://user@app.example/path?x=1".into())).as_deref(),
            Some("https://user@app.example/path?x=1")
        );
        // Not a URL at all → dropped, same as before.
        assert_eq!(live_url(Some("not a url".into())), None);
    }

    // --- whitelist_auth: the device-login bridge drops everything outside the
    // display fields; the device_code in the authorize blob must never reach
    // the webview (whoever holds it could mint the device token). ---

    #[test]
    fn whitelist_auth_keeps_display_fields_only() {
        let value = serde_json::json!({
            "device_code": "SECRET",
            "user_code": "ABCD-1234",
            "verification_uri": "https://dashboard.test/device",
            "verification_uri_complete": "https://dashboard.test/device?user_code=ABCD-1234",
            "expires_in": 900,
            "interval": 5
        });
        let auth = whitelist_auth(&value).expect("authorize blob should pass");

        assert_eq!(auth.user_code, "ABCD-1234");
        assert_eq!(auth.verification_uri, "https://dashboard.test/device");
        assert_eq!(
            auth.verification_uri_complete.as_deref(),
            Some("https://dashboard.test/device?user_code=ABCD-1234")
        );
        assert_eq!(auth.expires_in_sec, Some(900));
    }

    #[test]
    fn whitelist_auth_tolerates_fractional_expires_in_but_not_garbage() {
        let value =
            serde_json::json!({ "user_code": "A", "verification_uri": "u", "expires_in": 899.9 });

        assert_eq!(whitelist_auth(&value).unwrap().expires_in_sec, Some(899));
        let value =
            serde_json::json!({ "user_code": "A", "verification_uri": "u", "expires_in": -1.0 });

        assert_eq!(whitelist_auth(&value).unwrap().expires_in_sec, None);
    }

    #[test]
    fn whitelist_auth_requires_user_code_and_uri() {
        let value = serde_json::json!({ "verification_uri": "u" });
        assert!(whitelist_auth(&value).is_none());
        let value = serde_json::json!({ "user_code": "A" });
        assert!(whitelist_auth(&value).is_none());
        let value = serde_json::json!({ "user_code": "  ", "verification_uri": "u" });
        assert!(whitelist_auth(&value).is_none());
    }

    // --- validate_cli_args: the run_cli / tray bridge gate (T0.1, audit
    // 2026-12-01). Only the exact shapes monitor-ui sends may pass; anything
    // else — extra flags, unknown commands, injection payloads — is rejected
    // before a process spawns. ---

    fn cli_args(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|part| part.to_string()).collect()
    }

    #[test]
    fn cli_args_accept_the_exact_shapes_monitor_ui_sends() {
        let accepted: [&[&str]; 7] = [
            &["sync", "--auto"],
            &["status", "--json"],
            &["doctor"],
            &["reconcile", "--days", "7"],
            &["pause"],
            &["resume"],
            &["project-profiles"],
        ];
        for parts in accepted {
            assert!(
                validate_cli_args(&cli_args(parts)).is_ok(),
                "expected {parts:?} to pass"
            );
        }
    }

    #[test]
    fn cli_args_reject_unknown_commands_and_injection_payloads() {
        // Not in the subcommand table — device-login is managed separately.
        assert!(validate_cli_args(&cli_args(&["device-login", "--json"])).is_err());
        // cmd.exe metacharacters as standalone args can never satisfy the
        // literal flag tables.
        assert!(validate_cli_args(&cli_args(&["status", "&", "calc.exe"])).is_err());
        assert!(validate_cli_args(&cli_args(&["sync", "--auto&calc"])).is_err());
        assert!(validate_cli_args(&cli_args(&["sync", "%PATH%"])).is_err());
        // Dangerous flags from the CLI surface stay out of reach.
        assert!(validate_cli_args(&cli_args(&["doctor", "--out", "x.json"])).is_err());
        assert!(validate_cli_args(&cli_args(&[
            "doctor",
            "--base-url",
            "http://169.254.169.254"
        ]))
        .is_err());
        assert!(validate_cli_args(&cli_args(&["sync", "--watch"])).is_err());
        assert!(validate_cli_args(&cli_args(&["sync", "--anon-key-file", "k"])).is_err());
        // reconcile --days admits plain day numbers only.
        assert!(validate_cli_args(&cli_args(&["reconcile", "--days", "-1"])).is_err());
        assert!(validate_cli_args(&cli_args(&["reconcile", "--days", "7; rm"])).is_err());
        assert!(validate_cli_args(&cli_args(&["reconcile", "--days", "99999"])).is_err());
        assert!(validate_cli_args(&cli_args(&["reconcile", "--days"])).is_err());
        assert!(validate_cli_args(&cli_args(&["reconcile", "7"])).is_err());
        // No doubled flags, no empty call, no control characters.
        assert!(validate_cli_args(&cli_args(&["status", "--json", "--json"])).is_err());
        assert!(validate_cli_args(&cli_args(&["doctor", "extra"])).is_err());
        assert!(validate_cli_args(&cli_args(&["status", "--limits", "--json"])).is_err());
        assert!(validate_cli_args(&cli_args(&["doctor", "--context-health", "--json"])).is_err());
        assert!(validate_cli_args(&[]).is_err());
        assert!(validate_cli_args(&cli_args(&["status", "a\u{0000}b"])).is_err());
        assert!(validate_cli_args(&cli_args(&["status\n"])).is_err());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_cli_entry_resolves_from_package_json_bin() {
        let root = std::env::temp_dir().join(format!(
            "tu-desktop-entry-test-{}-{}",
            std::process::id(),
            line!()
        ));
        let package_dir = root.join("node_modules").join("tokenusage-cli");
        std::fs::create_dir_all(&package_dir).unwrap();
        std::fs::write(package_dir.join("entry.js"), "// entry").unwrap();

        // npm layout: bin keyed by the binary name.
        std::fs::write(
            package_dir.join("package.json"),
            r#"{"name":"tokenusage-cli","bin":{"tokenusage":"entry.js"}}"#,
        )
        .unwrap();
        assert_eq!(
            cli_entry_from_package_json(&package_dir).unwrap().unwrap(),
            package_dir.join("entry.js")
        );

        // A bare-string bin resolves the same way.
        std::fs::write(package_dir.join("package.json"), r#"{"bin":"entry.js"}"#).unwrap();
        assert_eq!(
            cli_entry_from_package_json(&package_dir).unwrap().unwrap(),
            package_dir.join("entry.js")
        );

        // Entry file missing → None so the caller tries the next root.
        std::fs::remove_file(package_dir.join("entry.js")).unwrap();
        assert!(cli_entry_from_package_json(&package_dir).unwrap().is_none());

        // No package.json at all → Err, also falling through to the next root.
        std::fs::remove_file(package_dir.join("package.json")).unwrap();
        assert!(cli_entry_from_package_json(&package_dir).is_err());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_cli_entry_rejects_bin_shapes_without_a_usable_target() {
        let root = std::env::temp_dir().join(format!(
            "tu-desktop-entry-test-{}-{}",
            std::process::id(),
            line!()
        ));
        std::fs::create_dir_all(&root).unwrap();

        // A bin map without the `tokenusage` key has nothing to launch.
        std::fs::write(root.join("package.json"), r#"{"bin":{"other":"x.js"}}"#).unwrap();
        assert!(cli_entry_from_package_json(&root).unwrap().is_none());

        // Malformed JSON is an Err, not a panic.
        std::fs::write(root.join("package.json"), "{not json").unwrap();
        assert!(cli_entry_from_package_json(&root).is_err());

        let _ = std::fs::remove_dir_all(&root);
    }

    // --- 0.6.1: Volta machines reported 「未检测到 tokenusage-cli」 — Volta's
    // bin dir holds shim-only launchers (`volta run %~n0`) with no sibling
    // node_modules, so the npm-prefix roots never matched. The resolver must
    // probe the image dir under VOLTA_HOME / %LOCALAPPDATA%\Volta. ---

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_volta_image_roots_resolve_the_image_layout() {
        let home = std::env::temp_dir().join(format!(
            "tu-desktop-volta-test-{}-{}",
            std::process::id(),
            line!()
        ));
        let package_dir = home
            .join("tools")
            .join("image")
            .join("packages")
            .join("tokenusage-cli")
            .join("node_modules")
            .join("tokenusage-cli");
        std::fs::create_dir_all(&package_dir).unwrap();
        std::fs::write(package_dir.join("entry.js"), "// entry").unwrap();
        std::fs::write(
            package_dir.join("package.json"),
            r#"{"name":"tokenusage-cli","bin":{"tokenusage":"entry.js"}}"#,
        )
        .unwrap();

        let roots = volta_image_package_roots(&home);
        assert_eq!(roots.len(), 1);
        let resolved = cli_entry_from_package_json(&roots[0]).unwrap();

        assert_eq!(resolved, Some(package_dir.join("entry.js")));

        // An empty Volta home yields a candidate whose absence the caller
        // skips (Ok(None)), never a hard error.
        let empty = std::env::temp_dir().join(format!(
            "tu-desktop-volta-empty-{}-{}",
            std::process::id(),
            line!()
        ));
        std::fs::create_dir_all(&empty).unwrap();
        // Missing package.json is the caller's "try next root" Err path.
        assert!(cli_entry_from_package_json(&volta_image_package_roots(&empty)[0]).is_err());

        let _ = std::fs::remove_dir_all(&home);
        let _ = std::fs::remove_dir_all(&empty);
    }

    // --- is_tracker_read_allowed: the tracker bridge allowlist (T1.1, audit
    // 2026-12-01). Credential files living next to the tracker data
    // (config.json with the device token, cloud-device-token.json,
    // deepseek-api-key.json, relay-cookies.json) must never be reachable
    // through read_tracker_*. ---

    #[test]
    fn tracker_reads_admit_exactly_the_files_monitor_ui_reads() {
        for rel in TRACKER_READ_ALLOWLIST {
            assert!(is_tracker_read_allowed(rel), "{rel} should pass");
        }
    }

    #[test]
    fn tracker_reads_reject_credential_files_and_path_tricks() {
        let rejected = [
            "config.json",
            "cloud-device-token.json",
            "deepseek-api-key.json",
            "relay-cookies.json",
            "logs/sync.log.1",
            "sub/queue.jsonl",
            "sub/../queue.jsonl",
            "./queue.jsonl",
            "/queue.jsonl",
            "queue.jsonl\\",
            "QUEUE.JSONL",
            "",
        ];
        for rel in rejected {
            assert!(!is_tracker_read_allowed(rel), "{rel} should be rejected");
        }
    }

    // --- TailRead wire shape (T1.6, audit 2026-12-01): the webview reads
    // `tail.fileSize` to keep queue.state.json's whole-file offset meaningful
    // on the capacity-wall tail view — a snake_case `file_size` silently
    // zeroed the pending-bytes math once queue.jsonl passed 8 MiB. ---

    #[test]
    fn tail_read_serializes_camel_case_file_size() {
        let value = serde_json::to_value(TailRead {
            text: Some("row1\n".into()),
            file_size: 42,
        })
        .unwrap();

        assert_eq!(value["fileSize"], 42);
        assert!(value.get("file_size").is_none());
    }
}
