"use strict";

// 请求守卫（docs/local-viewer-plan.md §5 的唯一实现）。全部纯函数、可单测：
//
//   1. Host 头校验（防 DNS rebinding —— 恶意网页把 127.0.0.1 指到自己的域）
//   2. 随机 token 路径段（/t/<token>/ 前缀，timingSafeEqual 比较）
//   3. tracker 相对路径白名单（先验 UI 实际读取的文件集合，再兜底拒绝对
//      路径成分与 ..，落点必须仍在目录内）
//   4. run_cli 命令白名单（与桌面端 Rust 的 CLI_COMMANDS 同一张表）+ 逐命令
//      flag 形态白名单（与桌面端 validate_cli_args 同表）
//
// 守卫失败一律抛 GuardError，由 server.js 统一转成 JSON 错误响应。

const crypto = require("node:crypto");
const path = require("node:path");

class GuardError extends Error {
  /**
   * @param {string} message
   * @param {number} status HTTP 状态码
   * @param {string} code 机器可读错误码（契约 §4）
   */
  constructor(message, status, code) {
    super(message);
    this.name = "GuardError";
    this.status = status;
    this.code = code;
  }
}

/** 与桌面端 Rust `CLI_COMMANDS` 一致（lib.rs 同名常量）。 */
const CLI_COMMANDS = new Set([
  "sync",
  "status",
  "doctor",
  "reconcile",
  "pause",
  "resume",
  // Read-only project profiles (docs/cli-contract.md §2.13).
  "project-profiles",
]);

/**
 * tracker 相对路径只读白名单（T1.1，2026-12-01 审计）。config.json（设备
 * 令牌）、cloud-device-token.json、deepseek-api-key.json、relay-cookies.json
 * 与 tracker 数据同目录，仅靠落点检查拦不住它们；此处只放行 UI 实际读取的
 * 文件（与桌面端 Rust `TRACKER_READ_ALLOWLIST` 同表）。新文件须两处同时登记。
 */
const TRACKER_READ_ALLOWLIST = new Set([
  "queue.jsonl",
  "session.queue.jsonl",
  "queue.state.json",
  "pause.flag.json",
  "project.repos.state.json",
  "logs/sync.log",
]);

/** tracker 相对路径参数白名单（先验精确文件，再兜底拒绝路径逃逸）。 */
function resolveTrackerRelPath(trackerDir, relPath) {
  if (typeof relPath !== "string" || relPath.length === 0) {
    throw new GuardError("file parameter is required", 400, "bad_request");
  }
  // 反斜杠在白名单 rel path 里从不出现（UI 只发正斜杠：queue.jsonl、
  // logs/sync.log、session.queue.jsonl…），且它在 POSIX 上是合法文件名字符、
  // 在 Windows 上是分隔符——平台语义劈叉，一律拒绝而不是解释。
  if (relPath.includes("\0") || relPath.includes("\\")) {
    throw new GuardError("file parameter is invalid", 400, "bad_request");
  }
  if (!TRACKER_READ_ALLOWLIST.has(relPath)) {
    throw new GuardError("file parameter is not readable", 403, "forbidden");
  }
  // 白名单成员本身安全；以下落点检查保留为纵深防御（防未来登记出错）。
  // POSIX 语义下校验（relPath 已保证无反斜杠），显式 ".." 段拒绝先于
  // resolve 落点检查（后者在同一平台语义里兜底）。
  const normalized = path.posix.normalize(relPath);
  if (/^(?:[a-zA-Z]:|\/)/.test(normalized) || normalized.split("/").includes("..")) {
    throw new GuardError("file parameter escapes the tracker directory", 403, "forbidden");
  }
  const root = path.resolve(trackerDir);
  const target = path.resolve(root, normalized);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (target !== root && !target.startsWith(rootWithSep)) {
    throw new GuardError("file parameter escapes the tracker directory", 403, "forbidden");
  }
  return target;
}

/** Host 头必须正好是本服务自己的回环地址（127.0.0.1 / localhost）。 */
function isAllowedHost(hostHeader, port) {
  if (typeof hostHeader !== "string") return false;
  const authority = hostHeader.trim().toLowerCase();
  return (
    authority === `127.0.0.1:${port}` || authority === `localhost:${port}`
  );
}

/**
 * 从请求路径里剥出 `/t/<token>/` 前缀，返回剩余子路径（以 "/" 开头）。
 * token 比较用 timingSafeEqual，避免把入口 token 暴露成时序侧信道。
 *
 * @returns {string | null} 子路径；前缀不匹配（token 错 / 缺）返回 null
 */
function matchTokenPath(urlPath, token) {
  const prefix = "/t/";
  if (typeof urlPath !== "string" || !urlPath.startsWith(prefix)) return null;
  const rest = urlPath.slice(prefix.length);
  const slash = rest.indexOf("/");
  const candidate = slash === -1 ? rest : rest.slice(0, slash);
  const subPath = slash === -1 ? "/" : rest.slice(slash);
  const a = Buffer.from(String(candidate));
  const b = Buffer.from(String(token));
  // 长度不同直接 false（timingSafeEqual 要求等长）；泄露的只是长度信息。
  const equal =
    a.length === b.length && crypto.timingSafeEqual(a, b);
  return equal ? subPath : null;
}

/**
 * 各子命令允许的 flag 形态（T1.2，2026-12-01 审计；与桌面端 Rust
 * `validate_cli_args` 同表）：查看器 webview 只会发这些固定形态，
 * `--out`、`--base-url`、`--watch`、`--anon-key-file` 等危险 flag 一律拒绝。
 * CLI_COMMANDS 新增成员默认零 flag，须在此显式登记后才可带参。
 */
function flagsAllowed(command, flags) {
  switch (command) {
    case "sync":
      return flags.length === 0 || flags.join(" ") === "--auto";
    case "status":
      return (
        flags.length === 0 ||
        flags.join(" ") === "--json" ||
        flags.join(" ") === "--limits --json"
      );
    case "doctor":
      return (
        flags.length === 0 ||
        flags.join(" ") === "--context-health --json"
      );
    case "pause":
    case "resume":
    case "project-profiles":
      return flags.length === 0;
    case "reconcile":
      // 纯数字天数（1–4 位）；拒绝 `-1`、`7; rm` 等注入形态。
      return (
        flags.length === 2 &&
        flags[0] === "--days" &&
        /^[0-9]{1,4}$/.test(flags[1])
      );
    default:
      return flags.length === 0;
  }
}

/** POST /cli 的 args 白名单（首元素必须在 CLI_COMMANDS 内，flag 逐命令校验）。 */
function resolveCliArgs(args) {
  if (!Array.isArray(args) || args.length === 0) {
    throw new GuardError("args must be a non-empty string array", 400, "bad_request");
  }
  // 与桌面端 Rust `is_control` 同语义：C0/C1 控制字符一律拒绝。
  const hasControlChar = (value) =>
    typeof value === "string" && /[\u0000-\u001f\u007f-\u009f]/.test(value);
  if (args.some((value) => typeof value !== "string" || hasControlChar(value))) {
    throw new GuardError("args must be printable strings", 400, "bad_request");
  }
  if (!CLI_COMMANDS.has(args[0])) {
    throw new GuardError(`command not allowed: ${args[0]}`, 403, "forbidden");
  }
  if (!flagsAllowed(args[0], args.slice(1))) {
    throw new GuardError(
      `arguments not allowed: ${JSON.stringify(args.slice(1))}`,
      403,
      "forbidden",
    );
  }
  return args;
}

/** POST /open-tracker-dir 的目标白名单（data=tracker 目录，logs=logs/）。 */
function resolveOpenDirTarget(which) {
  if (which !== "data" && which !== "logs") {
    throw new GuardError(`target not allowed: ${which}`, 403, "forbidden");
  }
  return which;
}

module.exports = {
  CLI_COMMANDS,
  GuardError,
  isAllowedHost,
  matchTokenPath,
  resolveCliArgs,
  resolveOpenDirTarget,
  resolveTrackerRelPath,
};
