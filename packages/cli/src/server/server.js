"use strict";

// 本地查看器 HTTP 服务（docs/local-viewer-plan.md §2/§5）。装配顺序即守卫
// 顺序：Host 校验 → token 路径段 → API 路由 / 静态伺服。只绑 127.0.0.1，
// token 每次启动随机生成（不落盘），API 响应一律 no-store、零 CORS 头。

const http = require("node:http");
const crypto = require("node:crypto");

const { createApiRouter } = require("./api");
const { DeviceLoginSession } = require("./process-bridge");
const { GuardError, isAllowedHost, matchTokenPath } = require("./guard");
const { StaticFileError, serveStatic } = require("./static");
const { TooLargeError } = require("./tracker-io");

const BODY_LIMIT_BYTES = 64 * 1024;
const DEFAULT_PORT = 8420;

// Defense-in-depth response headers (T3.11, audit 2026-12-01): the entry URL
// itself carries the one-shot token, so `no-referrer` keeps it out of any
// same-origin/downgrade target's logs; nosniff and frame-deny shrink the
// blast radius of any future content-type or framing mistake.
function securityHeaders() {
  return {
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "deny",
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload ?? null);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...securityHeaders(),
  });
  res.end(body);
}

function sendEmpty(res, status) {
  res.writeHead(status, { "cache-control": "no-store", ...securityHeaders() });
  res.end();
}

function sendError(res, status, code) {
  sendJson(res, status, { error: code });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > BODY_LIMIT_BYTES) {
        // Respond BEFORE tearing the socket down: destroying first raced the
        // 400 onto the wire and the browser saw a connection reset instead of
        // bad_request (T3.11, audit 2026-12-01).
        reject(new GuardError("request body too large", 400, "bad_request"));
        res.once("finish", () => req.destroy());
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve(undefined);
        return;
      }
      const text = Buffer.concat(chunks).toString("utf8");
      if (text.length === 0) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new GuardError("request body must be JSON", 400, "bad_request"));
      }
    });
    req.on("error", reject);
  });
}

/**
 * @param {object} options
 * @param {number} options.port 首选端口（0 = 随机）
 * @param {string} options.distDir viewer 构建产物目录
 * @param {string} options.trackerDir ~/.tokenusage/tracker
 * @param {string} options.cliBin 包内 bin 脚本路径
 * @param {string} [options.token] 注入固定 token（测试用；生产随机生成）
 * @param {(dir: string) => void} options.openTrackerDir OS 打开文件夹的实现
 * @returns {Promise<{port: number, token: string, urlPath: string, close: () => Promise<void>}>}
 */
function createViewerServer(options) {
  const token =
    options.token ?? crypto.randomBytes(24).toString("hex");
  // Host 守卫比较的必须是 listen 之后的实际端口（port 0 = 随机分配）。
  let boundPort = options.port;
  const deviceLogin = new DeviceLoginSession();
  const apiRouter = createApiRouter({
    trackerDir: options.trackerDir,
    cliBin: options.cliBin,
    deviceLogin,
    openTrackerDir: options.openTrackerDir,
  });
  const server = http.createServer((req, res) => {
    const startedAt = Date.now();
    const finish = () => {
      if (!options.log) return;
      try {
        options.log(
          `${req.method} ${new URL(req.url, "http://127.0.0.1").pathname} -> ` +
            `${res.statusCode} (${Date.now() - startedAt}ms)`,
        );
      } catch {
        // A malformed request line must not turn the finish-time log into an
        // uncaught exception (T3.11, audit 2026-12-01).
      }
    };
    res.on("finish", finish);

    void (async () => {
      // 守卫 1：Host 头（防 DNS rebinding —— 浏览器附带的 Host 不是本服务）。
      if (!isAllowedHost(req.headers.host, boundPort)) {
        sendError(res, 403, "forbidden");
        return;
      }
      // 守卫 1b：POST 时的 Origin 头（T3.11）。跨站页面发起的 POST 必带
      // Origin；与 Host 同源以外的 Origin 一律 403。无 Origin（curl 等非
      // 浏览器客户端）放行——同源浏览器 fetch 的 POST 也会带同源 Origin。
      if (req.method === "POST" && typeof req.headers.origin === "string") {
        const allowed = new Set([
          `http://127.0.0.1:${boundPort}`,
          `http://localhost:${boundPort}`,
        ]);
        if (!allowed.has(req.headers.origin)) {
          sendError(res, 403, "forbidden");
          return;
        }
      }
      // 守卫 2：随机 token 路径段。客户端拼接可能带出重复斜杠
      // （"<token>/" + "/api/…"），归并后再路由。
      const rawSubPath = matchTokenPath(new URL(req.url, "http://127.0.0.1").pathname, token);
      if (rawSubPath === null) {
        sendError(res, 403, "forbidden");
        return;
      }
      const subPath = rawSubPath.replace(/\/{2,}/g, "/");
      try {
        if (subPath === "/api" || subPath.startsWith("/api/")) {
          const query = new URL(req.url, "http://127.0.0.1").searchParams;
          const body = req.method === "POST" ? await readBody(req) : undefined;
          const result = await apiRouter({
            method: req.method,
            route: subPath === "/api" ? "/" : subPath,
            query,
            body,
          });
          if (result.json === undefined && result.status === 204) {
            sendEmpty(res, 204);
          } else {
            sendJson(res, result.status, result.json);
          }
          return;
        }
        if (req.method !== "GET" && req.method !== "HEAD") {
          sendError(res, 405, "method_not_allowed");
          return;
        }
        const served = await serveStatic(options.distDir, subPath);
        res.writeHead(200, {
          "content-type": served.contentType,
          "cache-control": served.cacheControl,
          ...securityHeaders(),
        });
        res.end(req.method === "HEAD" ? undefined : served.body);
      } catch (error) {
        if (error instanceof GuardError) {
          sendError(res, error.status, error.code);
        } else if (error instanceof TooLargeError) {
          sendError(res, 413, "too_large");
        } else if (error instanceof StaticFileError) {
          sendError(res, error.status, error.code);
        } else {
          sendError(res, 500, "internal");
        }
      }
    })().catch(() => {
      if (!res.headersSent) sendError(res, 500, "internal");
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      server.removeListener("error", reject);
      const address = server.address();
      boundPort = address.port;
      resolve({
        port: address.port,
        token,
        urlPath: `/t/${token}/`,
        close: () =>
          new Promise((resolveClose, rejectClose) => {
            // Ctrl+C must not orphan the pairing child or hang on the
            // browser's keep-alive sockets (T3.11, audit 2026-12-01).
            deviceLogin.cancel();
            server.close((error) => (error ? rejectClose(error) : resolveClose()));
            if (typeof server.closeAllConnections === "function") {
              server.closeAllConnections();
            }
          }),
      });
    });
  });
}

module.exports = { DEFAULT_PORT, createViewerServer };
