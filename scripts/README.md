# scripts/

运维与资产生成脚本。脚本自身回归测试在 `scripts/ci/*.test.mjs`（由 `pnpm test:ci` 执行，并纳入 `pnpm verify`）；此外 `sync-brand-logos.mjs` 会被 web / desktop / monitor-ui 的 dev/build/verify 调用以同步品牌 Logo。其余运维脚本默认不进入 `pnpm verify`，真实写库测试只由操作者手动执行。
每个文件只承担一件事，一次性脚本用完即删或移入 `archive/`。

## 活脚本（还会被用到）

| 路径 | 用途 | 何时用 |
|---|---|---|
| `sync-brand-logos.mjs` | 把 `assets/brand-logos/`（唯一源）镜像到 `apps/web`、`apps/desktop`、`packages/monitor-ui` 的 `public/brand-logos/`（生成目录不入库；`pnpm sync:brand-logos` 可手动全量同步） | 改完 Logo 后、各 app dev/build/verify 自动调用 |
| `admin/check-env.mjs` | 环境变量自检：按 `apps/web/.env.example` 的必需键检查注入结果，只打印键名与 set/MISSING（`pnpm secrets:check`） | 新机器接入 vault 后；密钥缺项报错时 |
| `admin/preflight-migrations.mjs` | 迁移前只读预检：调用 `supabase db query --read-only --log-level info` 跑 `supabase/checks/pre-migration-preflight.sql`，P0001 / BLOCK 非零退出 | 每次生产或 demo 升级补迁移前（手册 `docs/migration-recovery.md` §2） |
| `admin/migration-rehearsal.mjs` | 本地一次性库（硬限制 `127.0.0.1`/`localhost` 非池化 URL）迁移演练：集合差单事务执行、ledger 同步、期望失败注入、清理 SQL 与结果断言 | 副本/本地库演练迁移与部分失败恢复（手册 `docs/migration-recovery.md` §3） |
| `admin/create-user.cjs` | 管理员建号：邀请邮件模式或「直接建号 + 临时密码」模式 | 新部署或加人，见 `docs/invite-flow.md` |
| `admin/achievements-calibrate.mjs` | 只读校准：用真实实例全历史算出 20 条成就的当前值与命中分布 | 调成就阈值前，见 `docs/achievements-plan.md` §4 |
| `admin/achievement-assets/generate.mjs` | 成就徽章出图流水线（MiniMax → QA → 圆形裁切 → 量化） | 新增/重做成就插画，见同目录 `README.md` |
| `admin/desktop-assets/generate.mjs` | 桌面端图标与托盘素材生成 | 改桌面端品牌资产时 |
| `admin/desktop-release/assemble-updater-manifest.mjs` | 组装桌面端 updater 清单（`desktop-latest/latest.json`） | `release-desktop.yml` 发版时调用 |
| `admin/build-viewer.mjs` | 构建 monitor-ui viewer SPA 并复制进 `packages/cli/vendor/monitor-ui`（`pnpm build:viewer`） | 本地跑 `tokenusage start` 前；`release-cli.yml` 发版时直接 `node scripts/admin/build-viewer.mjs` |
| `demo/seed.mjs` | 向 Demo 实例写入确定性种子数据（先做多用户防呆校验再写入；`--dry-run` 全离线预览） | 建/重置 demo 实例，见 `docs/demo-instance.md` |
| `demo/generate.mjs` | demo 种子数据集的确定性生成器（被 `seed.mjs` 引用） | 调整 demo 数据形态时 |
| `selfhost/verify-two-device.cjs` | 两台采集机的聚合对账（契约端点 vs 表级真值） | 怀疑跨设备汇总漂移时 |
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
