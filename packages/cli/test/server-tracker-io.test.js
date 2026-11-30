"use strict";

// tracker-io 单测：headWholeRows 的边界用例逐条移植自桌面端 Rust 的同名单测
//（apps/desktop/src-tauri/src/lib.rs #[cfg(test)]，0.4.2 newline 边界修复）；
// 8 MiB 整读上限 / 2 MiB 尾窗 / 512 KiB 头窗对临时文件实测。

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, beforeEach, afterEach } = require("node:test");

const {
  MAX_TRACKER_FILE_BYTES,
  TooLargeError,
  clampBytes,
  headWholeRows,
  readTrackerFileFull,
  readTrackerHead,
  readTrackerTail,
} = require("../src/server/tracker-io");

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-viewer-tracker-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// --- headWholeRows：Rust 测试逐条对齐 ---

test("head_keeps_the_last_complete_row_when_the_window_lands_on_a_newline", () => {
  assert.equal(headWholeRows("row1\nrow2\nrow3\n", false), "row1\nrow2\nrow3");
});

test("head_drops_a_partial_final_line", () => {
  assert.equal(headWholeRows("row1\nrow2\nrow3", false), "row1\nrow2");
});

test("head_drops_a_partial_final_line_without_a_trailing_newline_variant", () => {
  assert.equal(headWholeRows("row1\nrow2\nrow3_par", false), "row1\nrow2");
});

test("headWholeRows 整读原样返回（含空文件语义）", () => {
  assert.equal(headWholeRows("row1\nrow2\n", true), "row1\nrow2\n");
  assert.equal(headWholeRows("", true), "");
});

test("headWholeRows 只有残行时切不出内容", () => {
  assert.equal(headWholeRows("partial_row", false), null);
  // 单个 "\n"：strip_suffix 先命中，Rust 语义返回空串（不是 null）。
  assert.equal(headWholeRows("\n", false), "");
});

// --- 文件读取 ---

test("readTrackerFileFull 超过 8 MiB 抛 TooLargeError", async () => {
  const file = path.join(tmpDir, "big.jsonl");
  fs.writeFileSync(file, "x".repeat(MAX_TRACKER_FILE_BYTES + 1));
  await assert.rejects(
    () => readTrackerFileFull(tmpDir, "big.jsonl", file),
    TooLargeError,
  );
  const ok = path.join(tmpDir, "ok.jsonl");
  fs.writeFileSync(ok, "row1\nrow2\n");
  assert.equal(await readTrackerFileFull(tmpDir, "ok.jsonl", ok), "row1\nrow2\n");
});

test("readTrackerTail 小文件整读并带整文件字节数", async () => {
  const file = path.join(tmpDir, "queue.jsonl");
  const text = "a\nb\nc\n";
  fs.writeFileSync(file, text);
  const result = await readTrackerTail(file, 1024);
  assert.equal(result.text, text);
  assert.equal(result.fileSize, Buffer.byteLength(text));
});

test("readTrackerTail 大文件丢首个残行、fileSize 为整文件", async () => {
  const file = path.join(tmpDir, "queue.jsonl");
  // 第一行 10 字节残窗起点落在其中；后续 3 行完整。
  const rows = ["0123456789", "row-a", "row-b", "row-c", ""];
  const text = rows.join("\n");
  fs.writeFileSync(file, text);
  const window = 10 + Buffer.byteLength("row-a\n") + 2; // 窗口含残行 + 1 完整行 + 半行
  const result = await readTrackerTail(file, window);
  assert.equal(result.fileSize, Buffer.byteLength(text));
  assert.equal(result.text.startsWith("row-"), true, `unexpected head: ${result.text.slice(0, 12)}`);
  assert.equal(result.text.endsWith("row-c\n"), true);
});

test("readTrackerHead 窗口落在 newline 上保留完整行", async () => {
  const file = path.join(tmpDir, "session.queue.jsonl");
  const text = "s1\ns2\ns3\ns4\n";
  fs.writeFileSync(file, text);
  const window = Buffer.byteLength("s1\ns2\n");
  assert.equal(await readTrackerHead(file, window), "s1\ns2");
  // 整文件小于窗口 → 整读原样。
  assert.equal(await readTrackerHead(file, 10 * 1024 * 1024), "s1\ns2\ns3\ns4\n");
  assert.equal(await readTrackerHead(file, 512 * 1024), "s1\ns2\ns3\ns4\n");
});

test("readTrackerHead 空文件返回空串", async () => {
  const file = path.join(tmpDir, "empty.jsonl");
  fs.writeFileSync(file, "");
  assert.equal(await readTrackerHead(file, 1024), "");
});

test("clampBytes 非法值回退默认并封顶", () => {
  assert.equal(clampBytes(undefined, 10, 100), 10);
  assert.equal(clampBytes("abc", 10, 100), 10);
  assert.equal(clampBytes(-5, 10, 100), 10);
  assert.equal(clampBytes("200", 10, 100), 100);
  assert.equal(clampBytes("50.9", 10, 100), 50);
});
