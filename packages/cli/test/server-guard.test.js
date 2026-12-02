"use strict";

// docs/local-viewer-plan.md §5 守卫的单测：Host 头、token 路径段（含时序安全
// 比较）、tracker 相对路径逃逸、run_cli 命令白名单、open-tracker-dir 白名单。
// 全部纯函数；白名单与桌面端 Rust 保持同表（docs/desktop 语义对齐）。

const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  CLI_COMMANDS,
  GuardError,
  isAllowedHost,
  matchTokenPath,
  resolveCliArgs,
  resolveOpenDirTarget,
  resolveTrackerRelPath,
} = require("../src/server/guard");

test("isAllowedHost 只接受本服务自己的回环 authority", () => {
  assert.equal(isAllowedHost("127.0.0.1:8420", 8420), true);
  assert.equal(isAllowedHost("localhost:8420", 8420), true);
  assert.equal(isAllowedHost("LOCALHOST:8420", 8420), true);
  // DNS rebinding：攻击域把 127.0.0.1 解析进来时 Host 头是攻击域。
  assert.equal(isAllowedHost("evil.example:8420", 8420), false);
  assert.equal(isAllowedHost("127.0.0.1:9999", 8420), false);
  assert.equal(isAllowedHost("localhost", 8420), false);
  assert.equal(isAllowedHost(undefined, 8420), false);
  assert.equal(isAllowedHost("[::1]:8420", 8420), false);
});

test("matchTokenPath 剥前缀并拒绝错 token", () => {
  const token = "a".repeat(48);
  assert.equal(matchTokenPath(`/t/${token}/`, token), "/");
  assert.equal(matchTokenPath(`/t/${token}/api/cli-info`, token), "/api/cli-info");
  assert.equal(matchTokenPath(`/t/${token}`, token), "/");
  assert.equal(matchTokenPath(`/t/${"b".repeat(48)}/`, token), null);
  assert.equal(matchTokenPath("/t/", token), null);
  assert.equal(matchTokenPath("/other/path", token), null);
  // 长度不同的候选（timingSafeEqual 前的长短路）也不放行。
  assert.equal(matchTokenPath("/t/short/", token), null);
});

test("resolveTrackerRelPath 放行目录内相对路径", () => {
  const dir = "/home/user/.tokenusage/tracker";
  assert.match(resolveTrackerRelPath(dir, "queue.jsonl"), /queue\.jsonl$/);
  assert.match(resolveTrackerRelPath(dir, "logs/sync.log"), /logs[\\/]sync\.log$/);
});

test("resolveTrackerRelPath 只放行 UI 实际读取的文件（T1.1 白名单）", () => {
  const dir = "/home/user/.tokenusage/tracker";
  // monitor-ui 全部读取面：use-monitor（queue/pause/queue.state/repos）、
  // use-sessions（session sidecar 整读+头读）、use-pairing（logs/sync.log）。
  const allowed = [
    "queue.jsonl",
    "session.queue.jsonl",
    "queue.state.json",
    "pause.flag.json",
    "project.repos.state.json",
    "logs/sync.log",
  ];
  for (const rel of allowed) {
    assert.doesNotThrow(() => resolveTrackerRelPath(dir, rel), `${rel} 应放行`);
  }
  // 机密文件与 tracker 数据同目录，落点检查拦不住，必须白名单拒绝。
  const denied = [
    "config.json",
    "cloud-device-token.json",
    "deepseek-api-key.json",
    "relay-cookies.json",
    "logs/sync.log.1",
    "sub/queue.jsonl",
    "./queue.jsonl",
    "queue.jsonl?x=1",
    "QUEUE.JSONL",
  ];
  for (const rel of denied) {
    assert.throws(
      () => resolveTrackerRelPath(dir, rel),
      (error) => error instanceof GuardError && error.status === 403,
      `expected 403 GuardError for ${rel}`,
    );
  }
});

test("resolveTrackerRelPath 拒绝绝对路径与逃逸", () => {
  const dir = "/home/user/.tokenusage/tracker";
  const cases = [
    "../outside.jsonl",
    "logs/../../outside.jsonl",
    "..\\outside.jsonl",
    "/etc/passwd",
    "\\windows\\system32",
    "C:\\Windows\\system32\\config",
    "C:/Windows/system32",
    "config\0.json",
    "",
    null,
    42,
  ];
  for (const value of cases) {
    assert.throws(
      () => resolveTrackerRelPath(dir, value),
      (error) => error instanceof GuardError,
      `expected GuardError for ${JSON.stringify(value)}`,
    );
  }
});

test("resolveCliArgs 白名单与桌面端 CLI_COMMANDS 同表", () => {
  assert.deepEqual(resolveCliArgs(["sync", "--auto"]), ["sync", "--auto"]);
  assert.deepEqual(resolveCliArgs(["project-profiles"]), ["project-profiles"]);
  for (const name of ["pause", "resume", "status", "doctor", "reconcile"]) {
    assert.equal(CLI_COMMANDS.has(name), true);
  }
  assert.throws(() => resolveCliArgs([]), GuardError);
  assert.throws(() => resolveCliArgs(["upload"]), /command not allowed: upload/);
  assert.throws(() => resolveCliArgs(["sync\0"]), GuardError);
  assert.throws(() => resolveCliArgs(["sync", 42]), GuardError);
  assert.throws(() => resolveCliArgs("sync"), GuardError);
});

test("resolveCliArgs flag 逐命令白名单（T1.2，与桌面端 validate_cli_args 同表）", () => {
  // UI 实际形态全部放行。
  for (const value of [
    ["sync"],
    ["sync", "--auto"],
    ["status", "--json"],
    ["status", "--limits", "--json"],
    ["doctor"],
    ["doctor", "--context-health", "--json"],
    ["reconcile", "--days", "7"],
    ["pause"],
    ["resume"],
    ["project-profiles"],
  ]) {
    assert.doesNotThrow(() => resolveCliArgs(value), `${JSON.stringify(value)} 应放行`);
  }
  // 危险 flag 与注入形态一律 403。
  const denied = [
    ["doctor", "--out", "x.json"],
    ["doctor", "--base-url", "http://169.254.169.254"],
    ["sync", "--watch"],
    ["sync", "--anon-key-file", "k"],
    ["status", "--json", "--json"],
    ["reconcile", "--days", "-1"],
    ["reconcile", "--days", "7; rm"],
    ["reconcile", "--days", "99999"],
    ["reconcile", "--days"],
    ["reconcile", "7"],
    ["pause", "extra"],
  ];
  for (const value of denied) {
    assert.throws(
      () => resolveCliArgs(value),
      (error) => error instanceof GuardError && error.status === 403,
      `expected 403 for ${JSON.stringify(value)}`,
    );
  }
  // 控制字符在 flag 校验之前拦截（400）。
  assert.throws(
    () => resolveCliArgs(["status", "a\u0007b"]),
    (error) => error instanceof GuardError && error.status === 400,
  );
});

test("resolveOpenDirTarget 只放行 data 与 logs", () => {
  assert.equal(resolveOpenDirTarget("data"), "data");
  assert.equal(resolveOpenDirTarget("logs"), "logs");
  assert.throws(() => resolveOpenDirTarget("C:\\"), GuardError);
  assert.throws(() => resolveOpenDirTarget("../../"), GuardError);
  assert.throws(() => resolveOpenDirTarget(undefined), GuardError);
});
