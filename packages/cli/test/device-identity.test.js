"use strict";

// Which collector machine am I looking at?
//
// One account has two collector machines (a home box and an office box), and
// `status` / `doctor` output is what gets pasted into release checklists. These
// tests pin the identity the CLI prints:
//
//   device name = `<hostname> #<machine_id first 8>`   (docs/cli-contract.md §2.2)
//   status --json gains a `device` block
//   doctor gains the `runtime.device_identity` check
//
// Without it, "this machine" and "the other machine" are indistinguishable in
// the docs — which is exactly how the CLI-upgrade records got mixed up.

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { buildDeviceIdentity, resolveLocalDeviceIdentity } = require("../src/lib/device-identity");
const { buildDeviceIdentityChecks } = require("../src/lib/doctor");
const { renderLightTable } = require("../src/commands/status");

const MACHINE_ID = "48ea790e41eab4eccc604bc027f9968cb2d2c00c07186dc144a11e387a591798";
const DEVICE_ID = "6a074a51-693b-48e3-9f65-0728f9f2ee5c";

test("the device name is hostname + machine_id prefix, matching the cloud row", () => {
  const identity = buildDeviceIdentity({
    config: { machineId: MACHINE_ID, deviceId: DEVICE_ID },
    hostname: "DESKTOP-MHFON1J",
  });

  assert.equal(identity.name, "DESKTOP-MHFON1J #48ea790e");
  assert.equal(identity.hostname, "DESKTOP-MHFON1J");
  assert.equal(identity.machine_id, MACHINE_ID);
  assert.equal(identity.device_id, DEVICE_ID);
});

test("a missing machine_id drops the suffix instead of printing a bare hash", () => {
  const identity = buildDeviceIdentity({ config: {}, hostname: "DESKTOP-MHFON1J" });

  assert.equal(identity.name, "DESKTOP-MHFON1J");
  assert.equal(identity.machine_id, null);
  assert.equal(identity.device_id, null);
});

test("an unusable hostname falls back to the contract's literal", () => {
  const identity = buildDeviceIdentity({ config: {}, hostname: "  " });

  assert.equal(identity.name, "Token Usage CLI");
});

test("the purge-surviving seed file restores the identity after config loss", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-device-identity-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const seedPath = path.join(home, ".config", "tokenusage", "machine-id");
  fs.mkdirSync(path.dirname(seedPath), { recursive: true });
  fs.writeFileSync(seedPath, `${MACHINE_ID}\n`, "utf8");

  const identity = resolveLocalDeviceIdentity({ config: {}, home });
  assert.equal(identity.machine_id, MACHINE_ID);
  assert.equal(identity.name, `${os.hostname()} #48ea790e`);
});

test("doctor reports the device identity as its own check", () => {
  const [ok] = buildDeviceIdentityChecks({
    name: "DESKTOP-MHFON1J #48ea790e",
    hostname: "DESKTOP-MHFON1J",
    machine_id: MACHINE_ID,
    device_id: DEVICE_ID,
  });

  assert.equal(ok.id, "runtime.device_identity");
  assert.equal(ok.status, "ok");
  assert.match(ok.detail, /DESKTOP-MHFON1J #48ea790e/);
  assert.equal(ok.meta.device_id, DEVICE_ID);

  const [warn] = buildDeviceIdentityChecks({
    name: "DESKTOP-MHFON1J",
    hostname: "DESKTOP-MHFON1J",
    machine_id: null,
    device_id: null,
  });
  assert.equal(warn.status, "warn");
  assert.match(warn.detail, /machine_id missing/);
});

test("the light table names the device and its id", () => {
  const table = renderLightTable({
    version: "0.4.6",
    base_url: "https://app.token-usage.cc",
    device_token_set: true,
    device: {
      name: "DESKTOP-MHFON1J #48ea790e",
      hostname: "DESKTOP-MHFON1J",
      machine_id: MACHINE_ID,
      device_id: DEVICE_ID,
    },
    queue: { pending_bytes: 0, size_bytes: 0 },
    hooks: {},
    extra_scan_roots: [],
    providers: {},
  });

  assert.match(table, /DESKTOP-MHFON1J #48ea790e/);
  assert.match(table, /6a074a51-693b-48e3-9f65-0728f9f2ee5c/);
});

test("status --json carries the device block end to end", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-status-identity-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const trackerDir = path.join(home, ".tokenusage", "tracker");
  fs.mkdirSync(trackerDir, { recursive: true });
  fs.writeFileSync(
    path.join(trackerDir, "config.json"),
    JSON.stringify({ machineId: MACHINE_ID, deviceId: DEVICE_ID }),
    "utf8",
  );

  // Spawn the real CLI instead of capturing process.stdout: monkeypatching it
  // would also swallow the test runner's own reporter output.
  const cliPath = path.join(__dirname, "..", "bin", "tokenusage.js");
  const out = execFileSync(process.execPath, [cliPath, "status", "--json"], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });

  const summary = JSON.parse(out);
  assert.equal(summary.device.name, `${os.hostname()} #48ea790e`);
  assert.equal(summary.device.machine_id, MACHINE_ID);
  assert.equal(summary.device.device_id, DEVICE_ID);
});

// T3.10（2026-12-01 审计）：machine-id 曾是 config.json 唯一的非原子无锁
// 写入方——与 device-login 写 deviceToken 竞态时会整文件覆盖；且同步
// writeFileSync 在 chmod 0600 前存在 0644 窗口。先收窄为写前重读合并 +
// tmp(0600) 原子 rename；本次（2026-12-02 收口）进一步改为异步并复用
// updateJsonLocked 的同一把 config.json.lock，读-合并-写跨进程不可分。
test("getOrCreateMachineId 合并最新 config，不覆盖并发写入的 deviceToken", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-machine-id-"));
  try {
    const trackerDir = path.join(home, ".tokenusage", "tracker");
    fs.mkdirSync(trackerDir, { recursive: true });
    const configPath = path.join(trackerDir, "config.json");
    // 竞态窗口的另一端：machine-id 快照解析完成后、写入前，device-login
    // 落了 deviceToken。锁内重读必须把它带上。
    fs.writeFileSync(
      configPath,
      JSON.stringify({ deviceId: "dev-1", deviceToken: "tok_secret" }),
      "utf8",
    );

    const { getOrCreateMachineId } = require("../src/lib/machine-id");
    const machineId = await getOrCreateMachineId(path.join(trackerDir, "queue.jsonl"), {
      stableMachineId: MACHINE_ID,
    });

    assert.equal(machineId, MACHINE_ID);
    const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
    assert.equal(saved.deviceToken, "tok_secret", "concurrent fields survive the merge");
    assert.equal(saved.deviceId, "dev-1");
    assert.equal(saved.machineId, MACHINE_ID);
    // POSIX mode bits are meaningful off-Windows only; Windows emulates them
    // (chmod 0600 maps to the read-only flag) and statSync reports 0666.
    if (process.platform !== "win32") {
      const mode = fs.statSync(configPath).mode & 0o777;
      assert.equal(mode & 0o077, 0, "config.json is group/other-private (0600-class)");
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("getOrCreateMachineId 在 config.json.lock 被持有时等待而非旁路写入", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-machine-id-lock-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const trackerDir = path.join(home, ".tokenusage", "tracker");
  fs.mkdirSync(trackerDir, { recursive: true });
  const configPath = path.join(trackerDir, "config.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({ deviceToken: "tok_secret" }),
    "utf8",
  );

  // 模拟并发写者（device-login 的 updateJsonLocked）先持锁：
  const { openLock } = require("../src/lib/fs");
  const lease = await openLock(`${configPath}.lock`, { quietIfLocked: true });
  assert.ok(lease, "test setup acquires the lease");

  const { getOrCreateMachineId } = require("../src/lib/machine-id");
  const job = getOrCreateMachineId(path.join(trackerDir, "queue.jsonl"), {
    stableMachineId: MACHINE_ID,
  });
  const outcome = await Promise.race([
    job.then(() => "done"),
    new Promise((resolve) => setTimeout(() => resolve("waiting"), 300)),
  ]);

  // 锁被测试进程持有（心跳新鲜、PID 存活）→ 不可回收 → 只能等待；
  // 若提前写入说明旁路了锁，即收口失败。
  assert.equal(outcome, "waiting", "must not write while the lease is held");
  assert.equal(
    fs.readFileSync(configPath, "utf8"),
    JSON.stringify({ deviceToken: "tok_secret" }),
    "file untouched while waiting",
  );

  await lease.release();
  const machineId = await job;

  assert.equal(machineId, MACHINE_ID);
  const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
  assert.equal(saved.deviceToken, "tok_secret");
  assert.equal(saved.machineId, MACHINE_ID);
});

test("锁内发现并发新铸的 machineId 时收编而不覆盖", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-machine-id-adopt-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const trackerDir = path.join(home, ".tokenusage", "tracker");
  fs.mkdirSync(trackerDir, { recursive: true });
  const configPath = path.join(trackerDir, "config.json");
  const CONCURRENT_ID = MACHINE_ID.slice(0, 16) + "deadbeef";
  fs.writeFileSync(
    configPath,
    JSON.stringify({ machineId: CONCURRENT_ID }),
    "utf8",
  );

  const { getOrCreateMachineId } = require("../src/lib/machine-id");
  const machineId = await getOrCreateMachineId(path.join(trackerDir, "queue.jsonl"), {
    stableMachineId: MACHINE_ID,
  });

  // 另一进程先铸了身份（如随机回退分叉）：收编它的 id，避免同一物理机
  // 在云端裂出两个 device row；seed 镜像跟随收编值。
  assert.equal(machineId, CONCURRENT_ID);
  assert.equal(JSON.parse(fs.readFileSync(configPath, "utf8")).machineId, CONCURRENT_ID);
  const seedPath = path.join(home, ".config", "tokenusage", "machine-id");
  assert.equal(fs.readFileSync(seedPath, "utf8").trim(), CONCURRENT_ID);
});
