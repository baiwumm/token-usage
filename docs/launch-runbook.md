# 运维 Runbook

面向**已有实例**的升级、冒烟与回滚。从零部署看 [`docs/deploy-guide.md`](deploy-guide.md)；
采集机身份对照与历史对账记录见 [`docs/archive/machines.md`](archive/machines.md)。

生产实例 `app.token-usage.cc` 承载多台采集机（2026-11-17 域名迁移，旧生产域名已从 DNS 与
Vercel 注销，**改回旧 base URL 的回滚路径不存在**；存量 CLI 安装由
`packages/cli/src/lib/runtime-config.js` 的 legacy 归位机制自动落到新域）。

## 升级已有部署

1. **补迁移**：**迁移不是全部幂等，严禁盲目全量重跑**。先读
   [`docs/migration-recovery.md`](migration-recovery.md) §2，执行只读预检
   （`node scripts/admin/preflight-migrations.mjs --remote=<20位project-ref>`），确认 `0 BLOCK`
   后核对 `supabase migration list` / `db push --dry-run` 的集合差，只按文件名顺序执行
   `supabase/migrations/` 中尚未记录的增量文件。当前目录共 26 个迁移文件；漏跑 `20261103000000`
   （桶级 `project_key`，是 upsert 键的一部分，且非幂等不可重放）会让新版 CLI
   的 ingest 整批失败。`20261104000000` 是纯注释迁移，`20261106000000` 只影响项目仓库链接与
   项目 Profiles（ingest 的 `projects` 写入是 best-effort）。`20261122000000` 是可选的远端
   价目表（写入面见 `docs/deploy-guide.md`「远端价目表」），空表不影响任何行为。
   **2026-11-13 徽章模型重置**：`20261113000000` 会 drop 旧徽章表（不可重放、历史令牌全部
   作废），`20261113000001` 重建为「账户设置 + 每枚徽章」两表；升级后需在
   `/settings?section=badges` 重新新增徽章、把新链接填回 README / 个人主页，并重建
   `apps/landing`。`20261114000000` 把公开名称收紧到 30 字符、新徽章默认折线。
2. **配环境变量**：新增变量按 `docs/rewrite-plan.md` §5 与 `apps/web/.env.example` 补到
   Production 与 Preview 各一份。
3. **部署**：main 出 Production（Vercel Git 集成）。preview 类部署（非 main 分支 push、
   PR——含 `landing-release` EdgeOne 镜像分支，机制见 `deploy-landing.yml` 头注释，与
   dependabot 分支）由 `apps/web/vercel.json` 的 `git.deploymentEnabled.preview: false`
   整体关闭，不再产生 preview 构建与红叉。`ignoreCommand` 两段判定：①先验
   `VERCEL_GIT_PREVIOUS_SHA` 可达——分支久未部署时基线 commit 不在浅克隆历史里
   （`fatal: bad object`），不可达则继续构建（fail-safe，宁可多构建不漏部署）；
   ②**本次推送整批提交**未触及 `apps/web`、根 `pnpm-lock.yaml` / `pnpm-workspace.yaml` /
   `package.json` / `.npmrc` 时跳过构建（Production 与 `token-usage-demo` 共用 Root
   `apps/web`，一并生效；Vercel 显示 Skipped）。diff 基线是 Vercel 注入的
   `VERCEL_GIT_PREVIOUS_SHA`（推送前分支顶端），env 缺失回退 `HEAD^`——单提交推送两者等价。
   依赖升级仍需重建，所以根 lockfile 与安装配置变化不会被跳过。
   删除该字段即恢复每次提交全量构建。控制台手动 Redeploy 不走 ignoreCommand，必触发构建。
   **坑**：`ignoreCommand` 里不能写 `[`/`if` 等 shell test 结构——Vercel 执行器下部署会在
   build 前阶段直接 Error（无 build 日志、duration 空），2026-11-22 两版语法复现，纯 git
   命令链无此问题。
4. **冒烟**（下节），全绿后再逐台升级采集机。

采集机升级 CLI 后**必须**跑一次 `tokenusage init --yes --no-integrations --no-open` 刷新运行时
副本，再 `tokenusage doctor`；版本落后、副本缺失或计划任务降级都会在 `doctor` 里报出来。

## 冒烟清单

- `/` 返回 200；`/device` 可达且能提交配对码；
- CLI 全链路：`authorize` → `/device` 批准 → `poll` 拿到令牌 → `ingest` 一批 → 200；
- 仪表盘数值与 `queue.jsonl` last-wins 对账一致；
- **公开徽章**（`/settings?section=badges`）：新增一枚 → 打开复制出的链接出图 → 吊销后同链接
  显示 `badge unavailable` → 恢复后同一链接重新出图 → 删除后 `badge unavailable`；
- 浏览器网络面板零 Supabase 数据表直连请求；
- **旧路径已退役**：`GET /api/functions/tokentracker-public-config` 应为 404、写动词 405
  （契约 §1.5）。这是有声失败，钉版旧 CLI 会在这里被挡住而不是静默丢数据；
  `apps/web/tests/contract/legacy-alias-removed.test.ts` 守护该行为。

## 回滚

采集机异常只能在现行系统侧处理：本地 `queue.jsonl` 与水位保证不丢数据，修复后
`tokenusage sync --drain` 补传断连窗口。web 回滚用 Vercel 的 Promote / Rollback 回到上一版
部署，数据库迁移不做 schema 回滚（代码回滚依赖向后兼容；迁移部分失败、ledger 漂移、
误重放 `20261113000000` 后的数据恢复与 PITR/备份恢复步骤，一律按
[`docs/migration-recovery.md`](migration-recovery.md) §4–§6 执行，不要用 `migration repair`
冒充数据回滚）。

**不可逆操作**（退役项目、删除数据、切换域名）必须操作者明确放行，Agent 代行即违规。

## 落地页部署（`apps/landing` → token-usage.cc）

与 web 部署相互独立：纯静态产物（`pnpm build:landing:deploy` 的 `out/`），无环境变量、无服务端，
托管腾讯云 EdgeOne Pages。接线、素材与快照说明见 [`apps/landing/README.md`](../apps/landing/README.md)。
除 `apps/landing/**` 外，`deploy-landing.yml` 的 `paths` 还覆盖 lockfile、workspace、根构建
脚本、`.npmrc` 与 workflow 自身；未触及这些构建输入的 main 提交不会触发部署。workflow 只把
带部署 SHA 标记的变更推送到 `landing-release` 分支供 EdgeOne 自动构建。构建后 workflow 轮询
`https://www.token-usage.cc/deployment.json`，只有线上 SHA 与本次 Actions run 身份都匹配
才成功；旧产物、构建失败或 CDN 缓存都会让 workflow 失败，不再出现 CI 绿而线上冻结。
首次接线时，EdgeOne 生产环境必须先关联 `landing-release` 并保留自动部署；若仍关联 `main`，
首次 workflow 会在验证旧线上产物时按预期红灯。改完关联分支后在 main 重跑 `workflow_dispatch`。
回滚 = 在 EdgeOne 重新部署上一版产物；页脚实时徽章依赖操作者实例在线（挂掉只影响该 `<img>`）。

## 自动发版

- GitHub Actions 在 main 上跑三个平台门禁（`verify`、`verify-windows-cli`、`rust-gate`），并由
  `deployment-gate` 聚合为单一稳定检查；任一平台失败、跳过或取消时聚合检查必失败。Vercel Git
  集成负责 web 构建；Vercel 项目需在 **Settings → Git → Deployment Checks** 把
  `deployment-gate` 加入 Production 部署的 Required Checks，否则 owner 直推仍可能绕过 ruleset。
- CLI 走 tag 流水线：`.github/workflows/release-cli.yml` 在 `cli-v*` tag 上校验版本与当前 `origin/main` 顶端（`scripts/admin/check-release-ancestry.mjs`，失败关闭）、
  跑 `pnpm verify`、`npm publish --provenance` 并生成 GitHub Release；操作步骤见
  [`docs/cli-release.md`](cli-release.md)。
- 桌面端发版见 [`docs/desktop-plan.md`](desktop-plan.md) §9。
