"use strict";

// `tokenusage start`（docs/local-viewer-plan.md）：本地查看器。起一个只绑
// 127.0.0.1 的 node:http 服务，伺服监控 UI（packages/monitor-ui 的构建产物，
// 发版时复制进 vendor/monitor-ui）并打开浏览器。
//
// 生命周期是有意的「前台查看器」：Ctrl+C 退出即失效，token 不落盘；托盘
// 常驻 / 开机自启 / 后台通知是桌面端（apps/desktop）的职责，这里不做。

const net = require("node:net");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");

const { resolveTrackerPaths } = require("../lib/tracker-paths");
const { parseFlags } = require("../lib/cli-flags");
const { UsageError } = require("../lib/cli-errors");
const { DEFAULT_PORT, createViewerServer } = require("../server/server");

const START_FLAGS = {
  command: "start",
  defaults: { open: true, port: null },
  flags: [
    { flag: "--no-open", key: "open", const: false },
    {
      flag: "--port",
      key: "port",
      kind: "value",
      parse: (raw, flag) => {
        const value = Number(raw);
        if (!Number.isInteger(value) || value < 0 || value > 65535) {
          throw new UsageError(`${flag} must be an integer between 0 and 65535`);
        }
        return value;
      },
    },
  ],
};

/** 逐个试探端口占用（+1 顺延，最多 20 次；0 = 交给 OS 随机）。 */
function findFreePort(preferred) {
  return new Promise((resolve, reject) => {
    if (preferred === 0) {
      resolve(0);
      return;
    }
    let attempt = preferred;
    let tries = 0;
    const probe = () => {
      tries += 1;
      const server = net.createServer();
      server.once("error", () => {
        if (tries >= 20) {
          reject(new UsageError(`no free port found from ${preferred} (tried ${tries})`));
          return;
        }
        attempt += 1;
        probe();
      });
      server.listen(attempt, "127.0.0.1", () => {
        server.close(() => resolve(attempt));
      });
    };
    probe();
  });
}

/** 平台各自的「浏览器打开 URL」（win32 走 cmd start；零依赖）。 */
function openInBrowser(url) {
  const { spawn } = require("node:child_process");
  if (process.platform === "win32") {
    // start 的第一个引号参数是窗口标题占位，URL 必须第二个。
    const child = spawn("cmd", ["/C", "start", "", url], { windowsHide: true, stdio: "ignore", detached: true });
    child.unref();
  } else if (process.platform === "darwin") {
    const child = spawn("open", [url], { stdio: "ignore", detached: true });
    child.unref();
  } else {
    const child = spawn("xdg-open", [url], { stdio: "ignore", detached: true });
    child.unref();
  }
}

/** OS 文件管理器打开 tracker 目录（契约 #8；未识别平台静默跳过）。 */
function openTrackerDir(target) {
  const { spawn } = require("node:child_process");
  if (process.platform === "win32") {
    spawn("explorer", [target], { windowsHide: true, stdio: "ignore", detached: true }).unref();
  } else if (process.platform === "darwin") {
    spawn("open", [target], { stdio: "ignore", detached: true }).unref();
  } else {
    spawn("xdg-open", [target], { stdio: "ignore", detached: true }).unref();
  }
}

async function cmdStart(argv = []) {
  const opts = parseFlags(argv, START_FLAGS);
  // Env fallback gets the same integer validation --port gets (T3.11, audit
  // 2026-12-01): a junk TOKENUSAGE_VIEWER_PORT used to leak NaN/out-of-range
  // values into findFreePort.
  let requestedPort = opts.port ?? Number(process.env.TOKENUSAGE_VIEWER_PORT || DEFAULT_PORT);
  if (
    !opts.port &&
    (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535)
  ) {
    requestedPort = DEFAULT_PORT;
  }

  const distDir = path.resolve(__dirname, "..", "..", "vendor", "monitor-ui");
  if (!fs.existsSync(path.join(distDir, "index.html"))) {
    throw new UsageError(
      "viewer UI assets missing (vendor/monitor-ui) — reinstall tokenusage-cli, or run `pnpm --filter @token-usage/monitor-ui build` in the repo and copy dist/ to packages/cli/vendor/monitor-ui/",
    );
  }
  const { trackerDir } = await resolveTrackerPaths({ home: os.homedir() });
  const cliBin = path.resolve(__dirname, "..", "..", "bin", "tokenusage.js");

  const port = await findFreePort(requestedPort);
  const viewer = await createViewerServer({
    port,
    distDir,
    trackerDir,
    cliBin,
    openTrackerDir,
  });
  const url = `http://127.0.0.1:${viewer.port}${viewer.urlPath}`;

  process.stdout.write(
    [
      "Token Usage local viewer",
      `- ${url}`,
      `- data dir: ${trackerDir}`,
      "- Press Ctrl+C to stop (the URL expires with this process).",
      "",
    ].join("\n"),
  );
  if (opts.open) openInBrowser(url);

  const shutdown = (signal) => {
    viewer
      .close()
      .catch(() => undefined)
      .finally(() => process.exit(0));
    // 二次信号直接走默认行为（强制终止）。
    process.once(signal, () => process.exit(0));
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  // 端口顺延无法发生在这里（listen 已成功），但失败仍要可退出。
  process.once("unhandledRejection", (error) => {
    process.stderr.write(`viewer error: ${error && error.message ? error.message : error}\n`);
    process.exitCode = 1;
  });
}

module.exports = { cmdStart, findFreePort };
