#!/usr/bin/env node
// 构建本地查看器 UI 并复制进 CLI 的 vendor（docs/local-viewer-plan.md §7）。
// CI 发版走同一逻辑（release-cli.yml）；本脚本供本地开发/验收一条命令到位：
//   pnpm build:viewer && pnpm --filter tokenusage-cli exec node bin/tokenusage.js start

import { cpSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dist = path.join(root, "packages", "monitor-ui", "dist");
const vendor = path.join(root, "packages", "cli", "vendor", "monitor-ui");

execSync("pnpm --filter @token-usage/monitor-ui build", { stdio: "inherit", cwd: root });

if (!existsSync(path.join(dist, "index.html"))) {
  console.error("monitor-ui build did not produce dist/index.html");
  process.exit(1);
}
rmSync(vendor, { recursive: true, force: true });
cpSync(dist, vendor, { recursive: true });

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const child = path.join(dir, name);
    if (statSync(child).isDirectory()) walk(child);
    else files.push(child);
  }
};
walk(vendor);
const totalBytes = files.reduce((sum, file) => sum + statSync(file).size, 0);
console.log(
  `vendor/monitor-ui ready: ${files.length} files, ${(totalBytes / 1024).toFixed(0)} KiB on disk`,
);
