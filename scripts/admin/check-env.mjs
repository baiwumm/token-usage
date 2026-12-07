#!/usr/bin/env node
/**
 * 校验 infisical 注入的环境变量是否覆盖 `apps/web/.env.example` 的必需键。
 *
 *   pnpm secrets:check
 *   infisical run --env prod -- node scripts/admin/check-env.mjs
 *
 * 必需键直接从 `.env.example` 的未注释行读取，新增必需变量时只改那份样例即可。
 * 只打印「键名 + set/MISSING」，绝不输出值。
 * 退出码：全部存在 0；有缺失 1。
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const examplePath = resolve(repoRoot, "apps", "web", ".env.example");

function requiredKeys(text) {
  const keys = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) keys.push(key);
  }
  return keys;
}

const keys = requiredKeys(readFileSync(examplePath, "utf8"));
const missing = keys.filter((key) => !String(process.env[key] ?? "").trim());

for (const key of keys) {
  console.log(`${missing.includes(key) ? "MISSING" : "set    "} ${key}`);
}

if (missing.length > 0) {
  console.error(`\n缺失 ${missing.length} 个必需键：${missing.join(", ")}`);
  console.error("检查：已 infisical login、目录已 infisical init、命令带了 --env prod。");
  process.exitCode = 1;
} else {
  console.log(`\n${keys.length} 个必需键全部已注入。`);
}
