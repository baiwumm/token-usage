"use strict";

// CLI 子进程桥（docs/local-viewer-plan.md 契约 #6–#7、#9–#11）。查看器服务
// 本身就是 CLI 进程家族的一员，这里用 process.execPath + 包内 bin 直拉子进程
// ——不走 PATH 上的 `tokenusage` shim，也就没有 Windows .cmd 交互层面的问题
// （桌面端为此走了 cmd /C，Node 侧无需）。语义逐条对齐桌面端 Rust：
//
//   - run_cli：命令白名单由 guard 保证；stdout/stderr 各封顶 1 MiB；
//     返回 {resolved, exitCode, stdout, stderr}（CliRunResult 同形）
//   - device-login：`device-login --json` 先打状态行、再打一个 pretty JSON
//     授权对象（brace 锚定累积器接住，不进 tail）、批准行最后；代码解析
//     whitelist_auth 只挑 user_code / verification_uri / verification_uri_complete
//     / expires_in 四个字段（其余——device_code 首当其冲——随解析丢弃）

const { spawn } = require("node:child_process");

const { GuardError } = require("./guard");

const STREAM_CAPTURE_BYTES = 1024 * 1024;
const MAX_AUTH_BLOB_BYTES = 256 * 1024;
const DEVICE_LOGIN_TAIL_LINES = 12;
const CLI_COMMAND_TIMEOUT_MS = 10 * 60_000;
// 并发上限（T1.2，2026-12-01 审计）：webview 可并发发任意多个 /api/cli，
// 无上限的长跑子进程（sync --watch / reconcile）会耗尽机器资源。UI 实际
// 形态是「一个手动动作 + 后台 project-profiles 轮询」，上限 2 足够。
const MAX_CONCURRENT_CLI_COMMANDS = 2;
let activeCliCommands = 0;

/** spawn 的公共底座：windowsHide 取代 Rust 的 CREATE_NO_WINDOW。 */
function spawnNode(args, overrides = {}) {
  return spawn(process.execPath, args, {
    windowsHide: true,
    ...overrides,
  });
}

function decodeStream(stream, capBytes, onLine = null) {
  const chunks = [];
  let total = 0;
  let truncated = false;
  let pending = "";
  return new Promise((resolve, reject) => {
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      total += Buffer.byteLength(chunk);
      if (total > capBytes) {
        if (!truncated) {
          chunks.push(chunk.slice(0, Math.max(0, capBytes - (total - Buffer.byteLength(chunk)))));
          truncated = true;
        }
        return;
      }
      chunks.push(chunk);
      if (onLine) {
        pending += chunk;
        const lines = pending.split(/\r?\n/);
        pending = lines.pop();
        for (const line of lines) onLine(line);
      }
    });
    stream.on("end", () => {
      if (onLine && pending) onLine(pending);
      resolve({ text: chunks.join(""), truncated });
    });
    stream.on("error", reject);
  });
}

/** GET /cli-info：`--version` 探针；缺失/超时/崩溃都归为不可用。 */
function probeCliInfo(cliBin) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnNode([cliBin, "--version"], { stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      resolve({ available: false, version: null });
      return;
    }
    const timer = setTimeout(() => child.kill(), 10_000);
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ available: false, version: null });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const text = stdout.trim();
      const match = /^v?(\d+\.\d+\.\d+)/m.exec(text);
      resolve({
        available: code === 0 && match !== null,
        version: match !== null ? match[1] : null,
      });
    });
  });
}

/** POST /cli：白名单命令执行，退出码与输出尾部回传；并发超限 429 busy。 */
function runCliCommand(cliBin, args) {
  if (activeCliCommands >= MAX_CONCURRENT_CLI_COMMANDS) {
    return Promise.reject(new GuardError("cli runner is busy", 429, "busy"));
  }
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnNode([cliBin, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      reject(error);
      return;
    }
    activeCliCommands += 1;
    // spawn 失败时 error 与 close 都可能到达，计数只放行第一个。
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      activeCliCommands -= 1;
    };
    const timer = setTimeout(() => child.kill(), CLI_COMMAND_TIMEOUT_MS);
    const stdoutPromise = decodeStream(child.stdout, STREAM_CAPTURE_BYTES);
    const stderrPromise = decodeStream(child.stderr, STREAM_CAPTURE_BYTES);
    child.on("error", (error) => {
      clearTimeout(timer);
      release();
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      release();
      Promise.all([stdoutPromise, stderrPromise])
        .then(([out, err]) => {
          resolve({
            resolved: true,
            exitCode: code,
            stdout: out.text,
            stderr: err.text,
          });
        })
        .catch(reject);
    });
  });
}

/** 从授权 JSON 里挑展示字段；device_code 等一律丢弃（Rust whitelist_auth）。 */
function whitelistAuth(value) {
  if (value === null || typeof value !== "object") return null;
  const text = (key) => {
    const raw = value[key];
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  };
  const userCode = text("user_code");
  const verificationUri = text("verification_uri");
  if (userCode === null || verificationUri === null) return null;
  const rawExpires = value.expires_in;
  const expires =
    typeof rawExpires === "number" && Number.isFinite(rawExpires) && rawExpires >= 0
      ? Math.floor(rawExpires)
      : null;
  return {
    userCode,
    verificationUri,
    verificationUriComplete: text("verification_uri_complete"),
    expiresInSec: expires,
  };
}

/**
 * 托管中的 `device-login --json` 子进程（桌面端 DeviceLoginState 的移植）：
 * start 保证单活（旧实例退出/失读后杀掉重开，避免两个子进程抢写 config.json），
 * poll 不阻塞（try_wait + 已缓冲的行），cancel 只杀这一个子进程。
 */
class DeviceLoginSession {
  constructor() {
    this.child = null;
    this.code = null;
    this.tail = [];
    this.exitCode = null;
    this.running = false;
  }

  start(cliBin) {
    // Confirmed alive: refuse the second spawn (a stray child would race the
    // first one for config.json). GuardError so server.js maps it to a real
    // 409 instead of the generic 500 (T3.11, audit 2026-12-01).
    if (this.running) {
      throw new GuardError("device login is already running", 409, "conflict");
    }
    this.code = null;
    this.tail = [];
    this.exitCode = null;
    this.running = true;
    this.child = spawnNode([cliBin, "device-login", "--json"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child.on("error", () => {
      this.running = false;
    });
    this.child.on("close", (code) => {
      this.exitCode = code;
      this.running = false;
    });

    // brace 锚定累积器：非 `{` 开头的行进 tail；疑似 JSON 的行累积到能解析
    // 为止（授权对象 pretty-print 多行）。与 Rust spawn_stdout_reader 同序。
    let candidate = "";
    const pushTail = (line) => {
      this.tail.push(line);
      if (this.tail.length > DEVICE_LOGIN_TAIL_LINES) this.tail.shift();
    };
    decodeStream(this.child.stdout, STREAM_CAPTURE_BYTES, (line) => {
      if (candidate === "" && !line.trimStart().startsWith("{")) {
        pushTail(line);
        return;
      }
      if (candidate !== "") candidate += "\n";
      candidate += line;
      try {
        const value = JSON.parse(candidate);
        const auth = whitelistAuth(value);
        if (auth !== null) this.code = auth;
        candidate = "";
      } catch (error) {
        // 未闭合的 JSON（等下一行）；超过体积上限或解析终败则放弃该块。
        if (error instanceof SyntaxError && candidate.length < MAX_AUTH_BLOB_BYTES) {
          return;
        }
        candidate = "";
      }
    }).catch(() => undefined);
    decodeStream(this.child.stderr, STREAM_CAPTURE_BYTES, (line) => pushTail(line)).catch(
      () => undefined,
    );
  }

  poll() {
    if (this.child === null && !this.running && this.exitCode === null) {
      return { running: false, exitCode: null, code: null, outputTail: "" };
    }
    return {
      running: this.running,
      exitCode: this.exitCode,
      code: this.code,
      outputTail: this.tail.join("\n"),
    };
  }

  cancel() {
    const child = this.child;
    this.child = null;
    if (child !== null && child.exitCode === null && !child.killed) {
      child.kill();
    }
    this.running = false;
  }
}

module.exports = {
  DeviceLoginSession,
  MAX_AUTH_BLOB_BYTES,
  STREAM_CAPTURE_BYTES,
  probeCliInfo,
  runCliCommand,
  whitelistAuth,
};
