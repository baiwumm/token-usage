"use strict";

// tracker 文件读取（docs/local-viewer-plan.md 契约 #2–#4），语义逐条对齐
// 桌面端 Rust（apps/desktop/src-tauri/src/lib.rs）：
//
//   - 整读上限 8 MiB（超限抛 TooLargeError，HTTP 层转 413 too_large）
//   - 尾读默认 2 MiB：容量墙降级（desktop-plan §10 队列容量墙）读最新窗口，
//     last-wins 语义在窗口内保持（行追加序、新行在后），并带整文件字节数
//   - 头读上限 512 KiB：session sidecar 按 ended_at DESC 重写（新行在前），
//     头读才取得到最新会话；窗口切行规则与 Rust head_whole_rows 的既有
//     单测逐条对齐（0.4.2 修复的 newline 边界）
//
// 所有读取只此一处；调用方先经 guard.resolveTrackerRelPath 校验落点。

const fs = require("node:fs/promises");

const MAX_TRACKER_FILE_BYTES = 8 * 1024 * 1024;
const DEFAULT_TAIL_BYTES = 2 * 1024 * 1024;
const MAX_HEAD_BYTES = 512 * 1024;

class TooLargeError extends Error {
  constructor(sizeBytes) {
    super(`tracker file too large: ${sizeBytes} bytes (cap ${MAX_TRACKER_FILE_BYTES})`);
    this.name = "TooLargeError";
    this.sizeBytes = sizeBytes;
  }
}

/**
 * Whole JSONL rows from a head read. A window ending exactly on a newline
 * keeps that complete row (strip the trailing terminator); anything else
 * drops the partial tail after the last newline. A full-file read returns the
 * text verbatim — an empty file reads as an empty string, matching the whole
 * file's own parse. Pure — the Rust original's own tests pin the boundary
 * (the old rfind-on-raw-text logic lost the final complete row whenever the
 * window landed exactly on a line boundary).
 *
 * @param {string} text
 * @param {boolean} wholeFile 整读（不切行）
 * @returns {string | null} null 表示切不出任何完整行
 */
function headWholeRows(text, wholeFile) {
  if (wholeFile) return text;
  if (text.endsWith("\n")) return text.slice(0, -1);
  const position = text.lastIndexOf("\n");
  return position > 0 ? text.slice(0, position) : null;
}

/** clamp 数值参数：非法/越界落到边界，负数回退默认值。 */
function clampBytes(raw, fallback, cap) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), cap);
}

/** 整读：超 8 MiB 抛 TooLargeError（桌面端 read_tracker_file 同语义）。 */
async function readTrackerFileFull(trackerDir, relPath, target) {
  const file = target ?? require("node:path").resolve(trackerDir, relPath);
  const stat = await fs.stat(file);
  if (stat.size > MAX_TRACKER_FILE_BYTES) {
    throw new TooLargeError(stat.size);
  }
  return await fs.readFile(file, "utf8");
}

/** 尾读：文件 ≤ maxBytes 直接整读；否则取末尾窗口并丢掉首个残行。 */
async function readTrackerTail(target, maxBytesRaw) {
  const maxBytes = clampBytes(maxBytesRaw, DEFAULT_TAIL_BYTES, MAX_TRACKER_FILE_BYTES);
  const stat = await fs.stat(target);
  const fileSize = stat.size;
  if (fileSize <= maxBytes) {
    return { text: await fs.readFile(target, "utf8"), fileSize };
  }
  const handle = await fs.open(target, "r");
  try {
    const start = fileSize - maxBytes;
    const buffer = Buffer.alloc(maxBytes);
    // The file may shrink between stat and read (a concurrent compaction
    // rewrite): trust bytesRead, or the zero-filled buffer tail poisons the
    // JSONL with NUL bytes (T3.11, audit 2026-12-01).
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, start);
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    // 窗口起点几乎必然落在某行中间：丢掉首个残行，让解析只见完整 JSONL。
    const firstNewline = text.indexOf("\n");
    const cleaned = firstNewline === -1 ? "" : text.slice(firstNewline + 1);
    return { text: cleaned, fileSize };
  } finally {
    await handle.close();
  }
}

/** 头读：只取前 maxBytes（≤512 KiB），按 headWholeRows 切掉残行。 */
async function readTrackerHead(target, maxBytesRaw) {
  const maxBytes = clampBytes(maxBytesRaw, MAX_HEAD_BYTES, MAX_HEAD_BYTES);
  const handle = await fs.open(target, "r");
  try {
    const stat = await handle.stat();
    const length = Math.min(stat.size, maxBytes);
    if (length === 0) return "";
    const buffer = Buffer.alloc(length);
    // Same shrink-race discipline as the tail read (T3.11).
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    const whole = length === stat.size;
    return headWholeRows(text, whole) ?? "";
  } finally {
    await handle.close();
  }
}

module.exports = {
  DEFAULT_TAIL_BYTES,
  MAX_HEAD_BYTES,
  MAX_TRACKER_FILE_BYTES,
  TooLargeError,
  clampBytes,
  headWholeRows,
  readTrackerFileFull,
  readTrackerHead,
  readTrackerTail,
};
