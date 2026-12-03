"use strict";

// viewer SPA 静态伺服（docs/local-viewer-plan.md 契约「静态资源」）：
//   - 只伺服构建产物目录（distDir）内的文件，落点越界 403（防穿越）
//   - mime 白名单，未识别扩展名 403（宁缺毋滥，dist 里不该有别的）
//   - /assets/* 的哈希文件名 → immutable 长缓存；index.html → no-store
//     （URL 自带一次性 token，不让任何层缓存入口页）

const fs = require("node:fs/promises");
const path = require("node:path");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

class StaticFileError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   */
  constructor(status, code) {
    super(`static file error: ${code}`);
    this.name = "StaticFileError";
    this.status = status;
    this.code = code;
  }
}

/**
 * @param {string} distDir viewer 构建产物目录（index.html 所在）
 * @param {string} urlPath token 前缀之后的子路径（"/" 或 "/assets/..."）
 * @returns {Promise<{body: Buffer, contentType: string, cacheControl: string}>}
 */
async function serveStatic(distDir, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]);
  } catch (_error) {
    // Malformed percent-encoding (/%ZZ) is a bad request, not a 500
    // (T3.11, audit 2026-12-01).
    throw new StaticFileError(400, "bad_request");
  }
  if (!decoded.startsWith("/") || decoded.includes("\0")) {
    throw new StaticFileError(400, "bad_request");
  }
  const root = path.resolve(distDir);
  const target = path.resolve(root, "." + decoded);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (target !== root && !target.startsWith(rootWithSep)) {
    throw new StaticFileError(403, "forbidden");
  }
  const file = decoded === "/" ? path.join(root, "index.html") : target;
  const extension = path.extname(file).toLowerCase();
  const contentType = MIME_TYPES[extension];
  if (!contentType) {
    throw new StaticFileError(403, "forbidden");
  }
  let body;
  try {
    body = await fs.readFile(file);
  } catch {
    throw new StaticFileError(404, "not_found");
  }
  const immutable = decoded.startsWith("/assets/");
  const cacheControl = immutable
    ? "public, max-age=31536000, immutable"
    : "no-store";
  return { body, contentType, cacheControl };
}

module.exports = { MIME_TYPES, StaticFileError, serveStatic };
