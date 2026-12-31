# scripts/

运维与资产生成脚本。活脚本本身默认**不参与 `pnpm verify`**，真实写库测试只由操作者手动执行；例外是 `sync-brand-logos.mjs`（web / desktop / monitor-ui 的 dev/build/verify 会调用它同步品牌 Logo）、`scripts/demo/*.test.mjs`（根 `pnpm test:scripts` 纳入 verify，覆盖 demo 串库护栏与重灌缓存代际回归）以及 `scripts/ci/*.test.mjs`（脚本回归测试，由根 `package.json` 的 `pnpm test:ci` 纳入 `pnpm verify`）。
每个文件只承担一件事，一次性脚本用完即删或移入 `archive/`。

## 活脚本（还会被用到）

| 路径 | 用途 | 何时用 |
|---|---|---|
| `sync-brand-logos.mjs` | 把 `assets/brand-logos/`（唯一源）镜像到 `apps/web`、`apps/desktop`、`packages/monitor-ui` 的 `public/brand-logos/`（生成目录不入库；`pnpm sync:brand-logos` 可手动全量同步） | 改完 Logo 后、各 app dev/build/verify 自动调用 |
| `ci/landing-deployment-marker.mjs` | 写入 / 验证 Landing 部署标记（SHA + run 身份），请求受单次 abort 与总时限约束 | `deploy-landing.yml`；回归由 `pnpm test:ci` 执行 |
| `ci/deployment-gate.mjs` | 聚合 CI 三门禁结果（`VERIFY_RESULT`、`VERIFY_WINDOWS_CLI_RESULT`、`RUST_GATE_RESULT`），任一非 `success` 退出 1 | `ci.yml` 的 `deployment-gate` job（Vercel Deployment Checks 门禁） |
| `admin/check-env.mjs` | 环境变量自检：按 `apps/web/.env.example` 的必需键检查注入结果，只打印键名与 set/MISSING（`pnpm secrets:check`） | 新机器接入 vault 后；密钥缺项报错时 |
| `admin/preflight-migrations.mjs` | 迁移前只读预检：调用 `supabase db query --log-level info --yes` 跑 `supabase/checks/pre-migration-preflight.sql`（SQL 自身只读、CI 断言无 DDL/DML；不加 `--read-only`，CLI 的只读守卫会拒绝 `DO` 块），P0001 / BLOCK 非零退出 | 每次生产或 demo 升级补迁移前（手册 `docs/migration-recovery.md` §2） |
| `admin/migration-rehearsal.mjs` | 本地一次性库（硬限制 `127.0.0.1`/`localhost` 非池化 URL）迁移演练：集合差单事务执行、ledger 同步、期望失败注入、清理 SQL 与结果断言 | 副本/本地库演练迁移与部分失败恢复（手册 `docs/migration-recovery.md` §3） |
| `admin/create-user.cjs` | 管理员建号：邀请邮件模式或「直接建号 + 临时密码」模式（`--password`/`--invite` 互斥，`--password-value` 必须搭配 `--password`，带值参数缺值即报错） | 新部署或加人，见 `docs/invite-flow.md` |
| `admin/achievements-calibrate.mjs` | 只读校准：用真实实例全历史算出 20 条成就的当前值与命中分布 | 调成就阈值前，见 `docs/achievements-plan.md` §4 |
| `admin/sync-pricing.mjs` | 从上游拉取并重建三份内置 LiteLLM 价格种子（`--check` 校验漂移、`--summary` 输出差异摘要）；不触碰 curated / selfhost 手工价目 | 刷新离线 / 首启兜底价目种子 |
| `admin/achievement-assets/generate.mjs` | 成就徽章出图流水线（MiniMax → QA → 圆形裁切 → 量化） | 新增/重做成就插画，见同目录 `README.md` |
| `admin/desktop-assets/generate.mjs` | 桌面端图标与托盘素材生成 | 改桌面端品牌资产时 |
| `admin/desktop-release/assemble-updater-manifest.mjs` | 组装桌面端 updater 清单（`desktop-latest/latest.json`） | `release-desktop.yml` 发版时调用 |
| `admin/desktop-release/rolling-release-guard.mjs` | 按 semver 防止旧版 / 同版覆盖桌面端滚动清单与固定安装包；退出码 0=发布、10=跳过、1=失败 | `release-desktop-latest.yml` 覆盖 `desktop-latest` 前调用 |
| `admin/check-release-ancestry.mjs` | 校验发版 tag 指向当前 `origin/main` 顶端提交；陈旧祖先或非 main 提交失败关闭 | CLI / 桌面端 workflow 发布前调用 |
| `admin/build-viewer.mjs` | 构建 monitor-ui viewer SPA 并复制进 `packages/cli/vendor/monitor-ui`（`pnpm build:viewer`） | 本地跑 `tokenusage start` 前；`release-cli.yml` 发版时直接 `node scripts/admin/build-viewer.mjs` |
| `demo/seed.mjs` | 向 Demo 实例写入确定性种子数据（先做多用户防呆校验再写入；`--dry-run` 全离线预览） | 建/重置 demo 实例，见 `docs/demo-instance.md` |
| `demo/seed.test.mjs` | seed 的实例隔离单测（精确 project ref、拒绝串库 / 自托管 / 畸形 URL） | 改 seed 护栏时；`pnpm test:scripts` |
| `demo/seed-generation.test.mjs` | seed 完成后递增 `token_dataset_generation`（RPC 校验失败即报错）与入口守卫测试 | 改 seed 缓存代际失效逻辑时；`pnpm test:scripts` |
| `demo/generate.mjs` | demo 种子数据集的确定性生成器（被 `seed.mjs` 引用） | 调整 demo 数据形态时 |
| `selfhost/verify-two-device.cjs` | 两台采集机的聚合对账（契约端点 vs 表级真值；两接口同窗口比对，`--expect-total`/`--expect-device` 非数字或缺值 fail-closed） | 怀疑跨设备汇总漂移时 |
| `selfhost/verify-cross-device.cjs` | 跨设备去重与账户级来源的对账（`--base-url`/`TOKEN_USAGE_BASE_URL` 必填，不默认指向任何线上实例） | 同上，覆盖 cursor 账户级来源 |

## 归档（保留为记录，不再执行）

| 路径 | 说明 |
|---|---|
| `archive/replay-legacy-history.mjs` | 旧系统历史重放（已执行）。依赖旧 Supabase 的导出文件，而旧项目已删除，仅作留档 |
| `archive/project-backfill.cjs` / `archive/project-backfill-core.cjs` | 一次性回填 opencode 历史桶的 `project_key` 拆分行（255 组 / 337 行）。结果与对账见 `docs/archive/rewrite-plan-2026-11.md` §10 |
| `archive/seed-queue.cjs` | M1 对账用的种子队列解析器；`apps/web/tests/unit/seed-queue.test.ts` 仍直接测它的 `parseQueue`，所以随测试一起保留 |

## 已删除

`selfhost/accept-m1.cjs`、`selfhost/preview-m3.cjs`、`selfhost/preview-m4.cjs`——M1 契约层验收
运行器与里程碑预览工具。结论已固化在 `docs/archive/rewrite-plan-2026-11.md`，脚本无复跑价值。

## 脚本回归测试（`scripts/ci/`）

- 运行：`pnpm test:ci`（`node --test scripts/ci/*.test.mjs`），已接入根 `pnpm verify`。
- 全部离线 mock（注入 `fetchImpl` / `readFileSync` / `env` 等），**不访问真实网络、不读写真实 `~/.tokenusage`**；
  脚本模块均带入口守卫（CJS `require.main === module` 或 ESM `import.meta.url` 入口比对），导入无副作用。
- 当前覆盖：
  - `create-user-script.test.mjs`：`create-user.cjs` 的互斥参数校验、`--password-value` 防呆、带值参数缺值、
    `.env` 解析与 env 优先级、临时密码拒绝采样字符集、HTTP 200 校验与非 200/缺 `id` 失败路径、导入无副作用。
  - `selfhost-two-device.test.mjs`：`verify-two-device.cjs` 的 `readArg` flag 边界、token 配置兼容、
    `--expect-total` / `--expect-device` 非数字/负值/空值 fail-closed、`summary` 与 `device_view` 对账
    （同一 `from`/`to` 窗口）、`--json` 与退出码语义。
  - `selfhost-cross-device.test.mjs`：`verify-cross-device.cjs` 的必填 `--base-url` 防呆、`loadEnv` 新/旧 key 优先级、
    `toIngestRow` 字段映射、Cursor 跨设备不翻倍与机器行精确叠加全流程（mock HTTP 路由）、poll 缺 `device_id`
    时中止且不清理 `undefined`、`--keep`/`--cleanup-only` 分支与清理幂等。
  - `deployment-gate.test.mjs`：`ci/deployment-gate.mjs` 对三项必需 CI 检查全 `success` 才放行、任一失败 / 缺失即失败。
  - `landing-deploy-workflow.test.mjs` / `landing-deployment-marker.test.mjs`：`deploy-landing.yml` 部署验证接线与
    `ci/landing-deployment-marker.mjs` 的标记写入、时限与失败关闭语义。
  - `docs-consistency.test.mjs`：`AGENTS.md` 与部署文档的迁移数量、非幂等重放禁令和恢复手册链接一致性。
  - `migration-safety.test.mjs`：迁移目录前缀唯一与排序、非重置守卫、预检脚本只读与目标守卫、演练脚本拒绝远端 / 非本地目标。
  - `release-ancestry.test.mjs`：`admin/check-release-ancestry.mjs` 对 `origin/main` 顶端祖先校验与发版 workflow 前置接线。
