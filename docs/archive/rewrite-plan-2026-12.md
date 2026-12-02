# 重写计划完成项归档（2026-12-02）

本文件收录 `docs/rewrite-plan.md` §7 已完成、不再属于当前待办的条目。活架构、数据模型与剩余事项以
`docs/rewrite-plan.md` 为准；早期里程碑与迁移执行记录见 `docs/archive/rewrite-plan-2026-11.md`。

## 1. macOS / Linux 调度真机验证

2026-11-17 完成，CI 真机冒烟双平台绿。执行 workflow：
`.github/workflows/cli-schedule-smoke.yml`。

## 2. demo 实例页

2026-11-16 上线，2026-11-17 审查加固，无遗留待办。运维手册：`docs/demo-instance.md`；历史叙述：
`docs/archive/rewrite-plan-2026-11.md`。

## 3. 生产实例域名迁移

2026-11-17 完成，生产实例使用 `app.token-usage.cc`；旧域已注销，不保留跳转。历史叙述：
`docs/archive/rewrite-plan-2026-11.md`。

## 4. 远端定价 overlay

2026-11-22 闭环：契约 §2.16 端点、迁移 `20261122000000_token_pricing_overrides.sql`、CLI 与 web
双端接入均上线。2026-12-01 审计修复进一步确认 `packages/monitor-ui/src/lib/pricing-overlay.ts`
已接管桌面端与 CLI 本地查看器，桌面端按 24h 内存缓存拉取公开端点，失败回落打包价目表。

- 生效优先级：云端 overlay > selfhost > curated > seed。
- LiteLLM 运行时刷新维持休眠；overlay 已覆盖 curated 修正传播，避免每台机器每日出站依赖。
- 游标分片已内建（`packages/cli/src/lib/cursor-store.js`，16 MiB 阈值自动激活）。
- 遗留小项：legacy `cursors.json` 在分片激活后冻结，正式清理路径可做成 doctor/repair 项，不急。

## 5. 采集侧 JSONL 读取与解析器拆分

2026-12-02 完成 T5.1 首批架构收敛：

- Command Code 解析器迁入 `packages/cli/src/parsers/command-code.js`，通过工厂注入共享记账
  依赖，`rollout.js` 保留兼容导出。
- DSH JSON 字段切片、时间/数值工具与来源存在性门控分别沉到 `parsers/dsh-json.js`、
  `parsers/shared.js`、`parsers/source-presence.js`。
- `rollout.js` 的 JSONL 读取统一走 `physicalJsonlRecords` / `physicalJsonlLines`，默认
  `maxRecordBytes = 32 MiB`；残余 `readline` 与 Kiro JSONL 同步整读已移除。
- Kimi / Codebuddy / Copilot / Muse 等 dedup 集合继续按 10k 上限收口；Command Code 文件索引
  每轮只保留当前发现的文件，来源接线测试 `packages/cli/test/sync-source-wiring.test.js`
  与全量 CLI 测试保持全绿。
