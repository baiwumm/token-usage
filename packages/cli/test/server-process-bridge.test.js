"use strict";

// process-bridge 单测（T1.2，2026-12-01 审计）：run_cli 子进程并发上限。
// 用 node 本身当 cliBin（临时脚本 sleep 300ms），2 个并发在册、第 3 个
// 429 busy；全部退出后计数归零可再次执行。

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { DeviceLoginSession, runCliCommand } = require("../src/server/process-bridge");
const { GuardError } = require("../src/server/guard");

test("runCliCommand 并发超上限返回 429 busy，结束后恢复", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tu-bridge-test-"));
  const cliBin = path.join(dir, "sleep.js");
  fs.writeFileSync(cliBin, "setTimeout(() => {}, 300);\n");

  const first = runCliCommand(cliBin, []);
  const second = runCliCommand(cliBin, []);
  await assert.rejects(
    () => runCliCommand(cliBin, []),
    (error) =>
      error instanceof GuardError && error.status === 429 && error.code === "busy",
    "third concurrent run should reject with 429 busy",
  );
  const [out1, out2] = await Promise.all([first, second]);
  assert.equal(out1.resolved, true);
  assert.equal(out1.exitCode, 0);
  assert.equal(out2.resolved, true);
  // 计数已归零：再次执行可用。
  const third = await runCliCommand(cliBin, []);
  assert.equal(third.resolved, true);

  fs.rmSync(dir, { recursive: true, force: true });
});

// T3.11（2026-12-01 审计）：并发的第二次 device-login start 必须 409
// conflict（旧实现抛普通 Error 被 server.js 落成 500）。
test("DeviceLoginSession 二次 start 抛 GuardError 409 conflict", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tu-bridge-conflict-"));
  const cliBin = path.join(dir, "sleep.js");
  fs.writeFileSync(cliBin, "setTimeout(() => {}, 500);\n");

  const session = new DeviceLoginSession();
  session.start(cliBin);
  assert.throws(
    () => session.start(cliBin),
    (error) =>
      error instanceof GuardError && error.status === 409 && error.code === "conflict",
    "the second concurrent start is a 409 conflict",
  );
  session.cancel();
  fs.rmSync(dir, { recursive: true, force: true });
});
