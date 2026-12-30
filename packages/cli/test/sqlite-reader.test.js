"use strict";

// sqlite-reader 回退纪律单测（T3.9，2026-12-01 审计）：node:sqlite 进程内
// 回退只属于「机器没有 sqlite3 CLI」的场景。CLI 命中自身安全边界（超时 /
// maxBuffer / 被杀）时不得再以无界同步 DatabaseSync 重试同一查询——那正是
// 这些边界要防止的事件循环冻结与堆耗尽；仅旧版 CLI 不支持 -json/-readonly
// 的报错才回落。另钉 DatabaseSync 打开后的 busy_timeout PRAGMA。

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, beforeEach, afterEach } = require("node:test");

const {
  readSqliteJsonRows,
  readSqliteJsonRowsAsync,
  resetSqliteReaderWarningsForTests,
} = require("../src/lib/sqlite-reader");

let tmpDir;
let dbPath;

beforeEach(() => {
  resetSqliteReaderWarningsForTests();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenusage-sqlite-reader-"));
  dbPath = path.join(tmpDir, "tool.db");
  fs.writeFileSync(dbPath, "placeholder");
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const SYNC_MAXBUFFER_ERROR = Object.assign(
  new Error("spawnSync sqlite3 ENOBUFS"),
  { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" },
);
const SYNC_TIMEOUT_ERROR = Object.assign(new Error("spawnSync sqlite3 ETIMEDOUT"), {
  code: "ETIMEDOUT",
  killed: true,
});
const CLI_ENOENT_ERROR = Object.assign(new Error("spawn sqlite3 ENOENT"), {
  code: "ENOENT",
});
const CLI_UNSUPPORTED_ERROR = new Error("sqlite3: unknown option -readonly");
const NODE_SQLITE_MISSING_ERROR = new Error(
  "Cannot find module 'node:sqlite' imported from tokenusage",
);

function requireFnThatMustNotRun() {
  return () => {
    throw new AssertionError({
      message: "node:sqlite fallback must not engage on a CLI safety bound",
    });
  };
}

test("CLI maxBuffer 超限不回退 node:sqlite，静默路径返回空数组", () => {
  const rows = readSqliteJsonRows(dbPath, "SELECT 1;", {
    execFileSync: () => {
      throw SYNC_MAXBUFFER_ERROR;
    },
    requireFn: requireFnThatMustNotRun(),
  });

  assert.deepEqual(rows, []);
});

test("CLI 超时不回退 node:sqlite", () => {
  const rows = readSqliteJsonRows(dbPath, "SELECT 1;", {
    execFileSync: () => {
      throw SYNC_TIMEOUT_ERROR;
    },
    requireFn: requireFnThatMustNotRun(),
  });

  assert.deepEqual(rows, []);
});

test("throwOnReadFailure 下 CLI 安全边界错误向上抛出且带 cliError", () => {
  assert.throws(
    () =>
      readSqliteJsonRows(dbPath, "SELECT 1;", {
        execFileSync: () => {
          throw SYNC_MAXBUFFER_ERROR;
        },
        requireFn: requireFnThatMustNotRun(),
        throwOnReadFailure: true,
        label: "kiro",
      }),
    (error) =>
      error.cliError === SYNC_MAXBUFFER_ERROR &&
      error.nodeSqliteError === undefined &&
      /Cannot read kiro SQLite database/.test(error.message),
  );
});

test("throwOnReadFailure 下数据库消失不会静默返回空数组", async () => {
  fs.unlinkSync(dbPath);
  assert.throws(
    () => readSqliteJsonRows(dbPath, "SELECT 1;", { throwOnReadFailure: true }),
    /file does not exist/,
  );
  await assert.rejects(
    readSqliteJsonRowsAsync(dbPath, "SELECT 1;", { throwOnReadFailure: true }),
    /file does not exist/,
  );
  assert.deepEqual(readSqliteJsonRows(dbPath, "SELECT 1;"), []);
  assert.deepEqual(await readSqliteJsonRowsAsync(dbPath, "SELECT 1;"), []);
});

test("async 路径同纪律：超时不回退、返回空数组", async () => {
  const execFile = async () => {
    throw SYNC_TIMEOUT_ERROR;
  };

  const rows = await readSqliteJsonRowsAsync(dbPath, "SELECT 1;", {
    execFile,
    requireFn: requireFnThatMustNotRun(),
  });

  assert.deepEqual(rows, []);
});

test("CLI 缺失且 node:sqlite 不可用 → 警告路径保持原行为", () => {
  const warnings = [];
  const fakeStderr = { write: (chunk) => warnings.push(String(chunk)) };
  const rows = readSqliteJsonRows(dbPath, "SELECT 1;", {
    execFileSync: () => {
      throw CLI_ENOENT_ERROR;
    },
    requireFn: () => {
      throw NODE_SQLITE_MISSING_ERROR;
    },
    stderr: fakeStderr,
  });

  assert.deepEqual(rows, []);
  assert.ok(
    warnings.join("").includes("Cannot read local SQLite database"),
    "the install guidance warning fires",
  );
});

test("旧版 CLI 不支持 -readonly/-json 时仍回落 node:sqlite（带 busy_timeout）", () => {
  let pragmaSeen = null;
  const requireFn = (name) => {
    assert.equal(name, "node:sqlite");
    return {
      DatabaseSync: class {
        constructor() {
          this.statements = [];
        }
        exec(sql) {
          pragmaSeen = sql;
        }
        prepare() {
          return { all: () => [{ k: 1 }] };
        }
        close() {}
      },
    };
  };

  const rows = readSqliteJsonRows(dbPath, "SELECT 1;", {
    execFileSync: () => {
      throw CLI_UNSUPPORTED_ERROR;
    },
    requireFn,
  });

  assert.deepEqual(rows, [{ k: 1 }]);
  assert.equal(pragmaSeen, "PRAGMA busy_timeout = 5000");
});
