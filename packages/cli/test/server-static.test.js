"use strict";

// 静态伺服单测（docs/local-viewer-plan.md §5 守卫 5）：防穿越、mime 白名单、
// index.html no-store、assets immutable、404。

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, beforeEach, afterEach } = require("node:test");

const { StaticFileError, serveStatic } = require("../src/server/static");

let distDir;

beforeEach(() => {
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-viewer-dist-"));
  fs.writeFileSync(path.join(distDir, "index.html"), "<html>viewer</html>");
  fs.mkdirSync(path.join(distDir, "assets"));
  fs.writeFileSync(path.join(distDir, "assets", "index-abc.js"), "console.log(1)");
  fs.writeFileSync(path.join(distDir, "secret.env"), "KEY=1");
});

afterEach(() => {
  fs.rmSync(distDir, { recursive: true, force: true });
});

const rejectsStatic = async (promise, status, code) => {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof StaticFileError);
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    return true;
  });
};

test("根路径伺服 index.html 且 no-store", async () => {
  const served = await serveStatic(distDir, "/");
  assert.equal(served.contentType, "text/html; charset=utf-8");
  assert.equal(served.cacheControl, "no-store");
  assert.equal(served.body.toString(), "<html>viewer</html>");
});

test("assets 文件 immutable 长缓存", async () => {
  const served = await serveStatic(distDir, "/assets/index-abc.js");
  assert.equal(served.contentType, "text/javascript; charset=utf-8");
  assert.equal(served.cacheControl, "public, max-age=31536000, immutable");
});

test("未识别扩展名与隐藏文件拒绝", async () => {
  await rejectsStatic(serveStatic(distDir, "/secret.env"), 403, "forbidden");
  // mime 白名单先于文件存在性：未知扩展名一律 403。
  await rejectsStatic(serveStatic(distDir, "/nope.bin"), 403, "forbidden");
  // 已知扩展名但文件缺失 → 404。
  await rejectsStatic(serveStatic(distDir, "/missing.css"), 404, "not_found");
});

test("路径穿越拒绝", async () => {
  await rejectsStatic(serveStatic(distDir, "/../secret.env"), 403, "forbidden");
  await rejectsStatic(serveStatic(distDir, "/..%2Fsecret.env"), 403, "forbidden");
  await rejectsStatic(serveStatic(distDir, "/\\..\\secret.env"), 403, "forbidden");
  await rejectsStatic(serveStatic(distDir, "/%2e%2e/secret.env"), 403, "forbidden");
});

test("非 / 开头与 NUL 拒绝", async () => {
  await rejectsStatic(serveStatic(distDir, "assets/index-abc.js"), 400, "bad_request");
  await rejectsStatic(serveStatic(distDir, "/a\0b.js"), 400, "bad_request");
});
