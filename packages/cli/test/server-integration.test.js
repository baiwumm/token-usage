"use strict";

// 查看器服务集成测试（docs/local-viewer-plan.md §6「集成」）：随机端口起真实
// HTTP 服务，固定 token 注入，伪造 tracker 种子数据，逐条断言契约 #1–#11 与
// 守卫（Host/token/方法/白名单/413/CORS 头缺省）。cliBin 指向临时 stub 脚本，
// 不依赖真实 CLI。请求用裸 http.request 发出——fetch 会规范化 Host 头与
// 路径点段（../），守卫层的字面量断言必须原样送达。

const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, beforeEach, afterEach } = require("node:test");

const { createViewerServer } = require("../src/server/server");

let tmpDir;
let trackerDir;
let distDir;
let viewer;

const TOKEN = "c".repeat(48);

function stubCli(binName, stdoutText, exitCode = 0) {
  const bin = path.join(tmpDir, binName);
  fs.writeFileSync(
    bin,
    [
      `process.stdout.write(${JSON.stringify(stdoutText)});`,
      `process.exit(${exitCode});`,
    ].join("\n"),
  );
  return bin;
}

/** 原样发送请求（路径与 Host 头不做任何规范化）。 */
function request(route, { method = "GET", host, body, raw, extraHeaders } = {}) {
  const payload =
    raw !== undefined ? raw : body === undefined ? null : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: viewer.port,
        method,
        path: `/t/${TOKEN}${route}`,
        headers: {
          host: host ?? `127.0.0.1:${viewer.port}`,
          ...(payload !== null ? { "content-length": Buffer.byteLength(payload) } : {}),
          ...extraHeaders,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // 204 / HTML 留 null
          }
          resolve({ status: res.statusCode, json, text, headers: res.headers });
        });
      },
    );
    req.on("error", reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-viewer-it-"));
  trackerDir = path.join(tmpDir, "tracker");
  fs.mkdirSync(path.join(trackerDir, "logs"), { recursive: true });
  fs.writeFileSync(
    path.join(trackerDir, "config.json"),
    JSON.stringify({
      baseUrl: "https://app.token-usage.cc",
      dashboardUrl: "https://app.token-usage.cc",
      machineId: "PC-1",
    }),
  );
  fs.writeFileSync(path.join(trackerDir, "queue.jsonl"), "row1\nrow2\nrow3\n");
  fs.writeFileSync(path.join(trackerDir, "logs", "sync.log"), "2026-01-01 ok\n");
  distDir = path.join(tmpDir, "dist");
  fs.mkdirSync(distDir);
  fs.writeFileSync(path.join(distDir, "index.html"), "<html>ok</html>");
  viewer = await createViewerServer({
    port: 0,
    distDir,
    trackerDir,
    cliBin: stubCli("cli-stub.js", "1.2.3\n"),
    token: TOKEN,
    openTrackerDir: () => undefined,
  });
});

afterEach(async () => {
  if (viewer) await viewer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("token 页 200 且 no-store，错 token / 无 token 403", async () => {
  const page = await request("/");
  assert.equal(page.status, 200);
  assert.equal(page.headers["cache-control"], "no-store");
  assert.equal(page.text, "<html>ok</html>");
  assert.equal(page.headers["access-control-allow-origin"], undefined);
  assert.equal((await request("/", { host: "0.0.0.0:x" })).status, 403, "畸形 Host 也拒");
  const wrong = await request("/", { host: "evil.example" });
  assert.equal(wrong.status, 403);
  const noTokenPath = new Promise((resolve) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: viewer.port,
        path: "/",
        headers: { host: `127.0.0.1:${viewer.port}` },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.end();
  });
  assert.equal(await noTokenPath, 403);
});

test("契约 #1 tracker-paths 返回目录与主机名", async () => {
  const result = await request("/api/tracker-paths");
  assert.equal(result.status, 200);
  assert.equal(result.json.trackerDir, trackerDir);
  assert.equal(typeof result.json.hostname, "string");
  assert.notEqual(result.json.hostname, "");
});

test("契约 #2 tracker 整读、逃逸 403 与 413 too_large", async () => {
  const ok = await request("/api/tracker?file=queue.jsonl&mode=full");
  assert.equal(ok.status, 200);
  assert.equal(ok.json.text, "row1\nrow2\nrow3\n");
  // 文件不存在 → 200 null 语义（对齐桌面端 NotFound → Ok(None)），非 500。
  const missingFull = await request("/api/tracker?file=pause.flag.json&mode=full");
  assert.equal(missingFull.status, 200);
  assert.deepEqual(missingFull.json, { text: null });
  const missingTail = await request("/api/tracker?file=pause.flag.json&mode=tail");
  assert.equal(missingTail.status, 200);
  assert.equal(missingTail.json, null);
  const missingHead = await request("/api/tracker?file=pause.flag.json&mode=head");
  assert.equal(missingHead.status, 200);
  assert.deepEqual(missingHead.json, { text: null });

  const escape = await request(
    `/api/tracker?file=${encodeURIComponent("../config.json")}&mode=full`,
  );
  assert.equal(escape.status, 403);

  // 白名单外文件一律 403（T1.1）：config.json（设备令牌）等机密与 tracker
  // 数据同目录，落点检查拦不住，必须由精确文件白名单拦截。
  const secret = await request("/api/tracker?file=config.json&mode=full");
  assert.equal(secret.status, 403);

  const big = path.join(trackerDir, "session.queue.jsonl");
  fs.writeFileSync(big, "x".repeat(8 * 1024 * 1024 + 1));
  const tooLarge = await request("/api/tracker?file=session.queue.jsonl&mode=full");
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.json.error, "too_large");
});

test("契约 #3/#4 head 与 tail", async () => {
  const head = await request("/api/tracker?file=queue.jsonl&mode=head&maxBytes=10");
  assert.equal(head.status, 200);
  assert.equal(head.json.text, "row1\nrow2");
  const tail = await request("/api/tracker?file=queue.jsonl&mode=tail");
  assert.equal(tail.status, 200);
  assert.equal(tail.json.text, "row1\nrow2\nrow3\n");
  assert.equal(tail.json.fileSize, Buffer.byteLength("row1\nrow2\nrow3\n"));
  assert.equal(
    (await request("/api/tracker?file=queue.jsonl&mode=head&maxBytes=xyz")).status,
    400,
  );
  assert.equal(
    (await request("/api/tracker?file=queue.jsonl&mode=middle")).status,
    400,
  );
});

test("契约 #5 instance-config 与退役 host 过滤", async () => {
  const result = await request("/api/instance-config");
  assert.equal(result.status, 200);
  assert.equal(result.json.baseUrl, "https://app.token-usage.cc");
  assert.equal(result.json.machineId, "PC-1");

  fs.writeFileSync(
    path.join(trackerDir, "config.json"),
    JSON.stringify({
      baseUrl: "https://b46ug8xu.us-east.insforge.app",
      dashboardUrl: "",
      machineId: "PC-1",
    }),
  );
  const retired = await request("/api/instance-config");
  assert.equal(retired.json.baseUrl, null);
  assert.equal(retired.json.dashboardUrl, null);
  assert.equal(retired.json.machineId, "PC-1");

  fs.rmSync(path.join(trackerDir, "config.json"));
  const unpaired = await request("/api/instance-config");
  assert.deepEqual(unpaired.json, { baseUrl: null, dashboardUrl: null, machineId: null });
});

test("契约 #6 cli-info 走 stub 探针", async () => {
  const result = await request("/api/cli-info");
  assert.equal(result.status, 200);
  assert.equal(result.json.available, true);
  assert.equal(result.json.version, "1.2.3");
});

test("契约 #7 cli 白名单拒绝与放行", async () => {
  const denied = await request("/api/cli", { method: "POST", body: { args: ["upload"] } });
  assert.equal(denied.status, 403);
  assert.equal(denied.json.error, "forbidden");
  assert.equal(
    (await request("/api/cli", { method: "POST", body: { args: [] } })).status,
    400,
  );
  assert.equal(
    (await request("/api/cli", { method: "POST", raw: "{not json" })).status,
    400,
  );
  assert.equal(
    (await request("/api/cli", { method: "POST", body: { args: [42] } })).status,
    400,
  );
});

test("契约 #8 open-tracker-dir 白名单", async () => {
  const ok = await request("/api/open-tracker-dir", { method: "POST", body: { which: "data" } });
  assert.equal(ok.status, 204);
  assert.equal(
    (await request("/api/open-tracker-dir", { method: "POST", body: { which: "C:\\" } }))
      .status,
    403,
  );
  assert.equal((await request("/api/open-tracker-dir", { method: "GET" })).status, 405);
});

test("契约 #9–#11 device-login 空会话 poll 与生命周期", async () => {
  const poll = await request("/api/device-login/poll");
  assert.equal(poll.status, 200);
  assert.deepEqual(poll.json, { running: false, exitCode: null, code: null, outputTail: "" });

  // start 用只打印版本号的 stub：子进程立即退出，但会话建立、poll 反映退出码。
  assert.equal((await request("/api/device-login/start", { method: "POST" })).status, 204);
  // 全量套件并发跑时子进程退出可能慢于单文件：轮询等 exitCode，2s 封顶。
  let after = null;
  for (let waited = 0; waited < 2000; waited += 50) {
    after = await request("/api/device-login/poll");
    if (after.json.running === false && after.json.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(after.json.running, false);
  assert.notEqual(after.json.exitCode, null);
  assert.equal((await request("/api/device-login/cancel", { method: "POST" })).status, 204);
});

test("未知 API 路由 404、静态守卫与 405", async () => {
  assert.equal((await request("/api/unknown")).status, 404);
  assert.equal((await request("/missing.bin")).status, 403, "未识别扩展名拒绝");
  assert.equal((await request("/../outside.txt")).status, 403);
  assert.equal(
    (
      await request("/api/cli", { method: "DELETE" })
    ).status,
    405,
  );
});

// ---------------------------------------------------------------------------
// T3.11（2026-12-01 审计）：纵深防御响应头 / POST Origin 校验
// ---------------------------------------------------------------------------

test("所有响应携带纵深防御头（成功与错误路径一致）", async () => {
  const ok = await request("/api/tracker-paths");
  assert.equal(ok.headers["referrer-policy"], "no-referrer");
  assert.equal(ok.headers["x-content-type-options"], "nosniff");
  assert.equal(ok.headers["x-frame-options"], "deny");

  const denied = await request("/api/tracker?file=config.json&mode=full");
  assert.equal(denied.status, 403);
  assert.equal(denied.headers["referrer-policy"], "no-referrer");
  assert.equal(denied.headers["x-frame-options"], "deny");
});

test("POST 跨源 Origin 403，同源 Origin 放行", async () => {
  const foreign = await request("/api/cli", {
    method: "POST",
    body: { args: ["status", "--json"] },
    extraHeaders: { origin: "https://evil.example" },
  });
  assert.equal(foreign.status, 403);

  const sameOrigin = await request("/api/device-login/start", {
    method: "POST",
    extraHeaders: { origin: `http://127.0.0.1:${viewer.port}` },
  });
  assert.equal(sameOrigin.status, 204);
});
