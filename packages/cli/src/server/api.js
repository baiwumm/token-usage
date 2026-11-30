"use strict";

// API 路由（docs/local-viewer-plan.md §4 契约的唯一实现）。每个 handler 返回
// {status, json} 或 {status, json: undefined}（204）；守卫抛 GuardError、
// 文件超限抛 TooLargeError，由 server.js 统一转 JSON 错误响应。
//
// instance-config 的退役 host 过滤照搬桌面端 read_instance_config_inner：
// init 刻意把死掉的 InsForge URL 留在 config.json 里当迁移标记，CLI 自己的
// resolver 读取时会丢弃（LEGACY_INSFORGE_HOSTS），这里同样丢弃——查看器绝不
// 打开 CLI 自己都拒绝上传的 host。

const os = require("node:os");
const path = require("node:path");

const {
  readTrackerFileFull,
  readTrackerHead,
  readTrackerTail,
  TooLargeError,
} = require("./tracker-io");
const { GuardError, resolveCliArgs, resolveOpenDirTarget, resolveTrackerRelPath } = require("./guard");
const { probeCliInfo, runCliCommand } = require("./process-bridge");

const RETIRED_CONFIG_HOSTS = new Set([
  "example.invalid", // CLI test-isolation placeholder
  "b46ug8xu.us-east.insforge.app",
  "srctyff5.us-east.insforge.app",
]);

/** 提取 authority 段做退役比对（值都是 CLI 写的绝对 https URL）。 */
function isRetiredUrl(value) {
  const afterScheme = value.trim().split("://")[1];
  if (!afterScheme) return true;
  const host = (afterScheme.split(/[/:]/)[0] || "").toLowerCase();
  return RETIRED_CONFIG_HOSTS.has(host);
}

function liveUrl(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return isRetiredUrl(trimmed) ? null : trimmed;
}

function nonEmpty(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function readInstanceConfig(trackerDir) {
  const file = path.join(trackerDir, "config.json");
  let parsed;
  try {
    parsed = JSON.parse(await readTrackerFileFull(trackerDir, "config.json", file));
  } catch (error) {
    if (error instanceof TooLargeError) throw error;
    // 文件缺失（未配对机器）→ 全空，与桌面端 NotFound 分支一致；JSON 损坏
    // 同样降级为全空：查看器不为坏配置竖错误墙（只读视图，CLI 才是写者）。
    return { baseUrl: null, dashboardUrl: null, machineId: null };
  }
  return {
    baseUrl: liveUrl(nonEmpty(parsed.baseUrl)),
    dashboardUrl: liveUrl(nonEmpty(parsed.dashboardUrl)),
    machineId: nonEmpty(parsed.machineId),
  };
}

function intParam(query, key) {
  const raw = query.get(key);
  if (raw === null) return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new GuardError(`${key} must be a non-negative integer`, 400, "bad_request");
  }
  return Number(raw);
}

const HEAD = "head";
const FULL = "full";
const TAIL = "tail";

/** 文件不存在 → null（对齐桌面端 read_tracker_* 的 NotFound → Ok(None) 分支，
 * 前端 catch/空值两条路径行为一致，服务端日志也不再刷 500）。 */
function isMissing(error) {
  return error !== null && typeof error === "object" && error.code === "ENOENT";
}

/**
 * @param {object} deps
 * @param {string} deps.trackerDir ~/.tokenusage/tracker 绝对路径
 * @param {string} deps.cliBin 包内 bin 脚本绝对路径（process.execPath 直拉）
 * @param {object} deps.deviceLogin DeviceLoginSession 实例
 * @param {(dir: string) => void} deps.openTrackerDir OS 打开文件夹
 * @returns {(ctx: {method: string, route: string, query: URLSearchParams, body: any}) => Promise<{status: number, json?: unknown}>}
 */
function createApiRouter(deps) {
  return async function handleApi({ method, route, query, body }) {
    switch (route) {
      case "/api/tracker-paths": {
        requireMethod(method, "GET");
        return {
          status: 200,
          json: { trackerDir: deps.trackerDir, hostname: os.hostname() },
        };
      }
      case "/api/tracker": {
        requireMethod(method, "GET");
        const target = resolveTrackerRelPath(deps.trackerDir, query.get("file"));
        const mode = query.get("mode") ?? FULL;
        if (mode === FULL) {
          try {
            const text = await readTrackerFileFull(deps.trackerDir, query.get("file"), target);
            return { status: 200, json: { text } };
          } catch (error) {
            if (isMissing(error)) return { status: 200, json: { text: null } };
            throw error;
          }
        }
        if (mode === TAIL) {
          try {
            return {
              status: 200,
              json: await readTrackerTail(target, intParam(query, "maxBytes")),
            };
          } catch (error) {
            // 桌面端 Option<TailRead> = None → invoke 返回 null，HTTP 同形。
            if (isMissing(error)) return { status: 200, json: null };
            throw error;
          }
        }
        if (mode === HEAD) {
          try {
            const text = await readTrackerHead(target, intParam(query, "maxBytes"));
            return { status: 200, json: { text } };
          } catch (error) {
            if (isMissing(error)) return { status: 200, json: { text: null } };
            throw error;
          }
        }
        throw new GuardError(`mode not allowed: ${mode}`, 400, "bad_request");
      }
      case "/api/instance-config": {
        requireMethod(method, "GET");
        return { status: 200, json: await readInstanceConfig(deps.trackerDir) };
      }
      case "/api/cli-info": {
        requireMethod(method, "GET");
        return { status: 200, json: await probeCliInfo(deps.cliBin) };
      }
      case "/api/cli": {
        requireMethod(method, "POST");
        const args = resolveCliArgs(body === null || body === undefined ? [] : body.args);
        return { status: 200, json: await runCliCommand(deps.cliBin, args) };
      }
      case "/api/open-tracker-dir": {
        requireMethod(method, "POST");
        const which = resolveOpenDirTarget(
          body === null || body === undefined ? undefined : body.which,
        );
        const base = deps.trackerDir;
        deps.openTrackerDir(which === "logs" ? path.join(base, "logs") : base);
        return { status: 204 };
      }
      case "/api/device-login/start": {
        requireMethod(method, "POST");
        deps.deviceLogin.start(deps.cliBin);
        return { status: 204 };
      }
      case "/api/device-login/poll": {
        requireMethod(method, "GET");
        return { status: 200, json: deps.deviceLogin.poll() };
      }
      case "/api/device-login/cancel": {
        requireMethod(method, "POST");
        deps.deviceLogin.cancel();
        return { status: 204 };
      }
      default:
        throw new GuardError(`unknown api route: ${route}`, 404, "not_found");
    }
  };
}

function requireMethod(method, allowed) {
  if (method !== allowed) {
    throw new GuardError(`method ${method} not allowed`, 405, "method_not_allowed");
  }
}

module.exports = { RETIRED_CONFIG_HOSTS, createApiRouter, readInstanceConfig };
