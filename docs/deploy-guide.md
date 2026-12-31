# 部署指南

从零把 Token Usage 跑起来：**建库 → 配 Auth → 部署 → 建号 → 配对采集端 → 验证**。免费档
（Supabase Free + Vercel Hobby）即可完成，全程约 20–30 分钟。

本文按「每一步都能由 Agent 执行并自检」编写：每节末尾的**完成条件**就是该步的验收标准。
升级已有实例、冒烟与回滚见 [`docs/launch-runbook.md`](launch-runbook.md)。

## 0. 前置条件

- GitHub 账号（fork 或使用本仓库）
- [Supabase](https://supabase.com) 账号（Free 档即可）
- [Vercel](https://vercel.com) 账号（Hobby 档即可）
- 本机 Node.js ≥ 22.19 与 pnpm（建号脚本与迁移 CLI 需要）

## 1. 创建 Supabase 项目

Dashboard → **New project**，起名（如 `token-usage`），设置数据库密码，选近区域，等待初始化完成。

记下三组值（**Project Settings → API**）：

- Project URL → `NEXT_PUBLIC_SUPABASE_URL`
- Publishable key（`sb_publishable_...`）→ `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- Secret key（`sb_secret_...`）→ `SUPABASE_SECRET_KEY`（**绝不进浏览器，也不提交仓库**）

**完成条件**：三个值写入 `apps/web/.env.local`（从 `apps/web/.env.example` 拷贝）。

### 可选：用 Infisical 管理环境变量（多机同步）

想让家里和公司的两台开发机共用同一份密钥时，把值放 Infisical，本机不再手抄。两个 project
分开建，密钥**永不可互换**：

| project | id | 用途 |
| --- | --- | --- |
| `token-usage` | `2bf8bb4f-186a-40d4-89a2-2c9a5a949802` | 生产；部署目录默认绑定它 |
| `token-usage-demo` | `7d2b0191-60d8-410b-8944-d9f378e3eb9e` | demo 脚本；必须显式 `--projectId` |

**每台新机器**先装 CLI（`npm i -g @infisical/cli`），然后（`.infisical.yaml` 已 gitignore，
绑定的 project 不会随仓库同步）：

```bash
infisical login                                # 交互式；登录态按机器/配置档保存，Agent 不能代跑
infisical init --project-id 2bf8bb4f-186a-40d4-89a2-2c9a5a949802   # 生产 id 见上表
infisical run --env prod -- node -e "console.log(!!process.env.SUPABASE_SECRET_KEY)"   # 自检
```

**首次上传**（一次性；`create` 是「键不存在才写」，**任一键已存在就整体失败**，改值要用
`secrets-manager secrets update`）：

```bash
infisical secrets-manager secrets create --file=apps/web/.env.local --env prod
```

`--file` 会把文件里所有键都传上去，所以先确认没有 `VERCEL_OIDC_TOKEN`（`vercel env pull`
的 12h 副产物，禁止入 vault）；新增/改单个键用 `secrets-manager secrets set` / `update`，
别再整文件重传。

**日常**一律注入式启动，不落盘（常用命令已固化，等价于在裸命令前加 `infisical run --env prod --`）：

```bash
pnpm secrets:check     # 按 .env.example 的必需键自检，只打印键名与 set/MISSING
pnpm dev:secrets       # = infisical run --env prod -- pnpm dev
pnpm build:secrets     # = … -- pnpm build
pnpm verify:secrets    # = … -- pnpm verify
infisical run --env prod -- node scripts/admin/create-user.cjs --email …   # 其余命令手动前置
```

注意事项：

- `--env`（`-e`）默认是 `dev`，漏写会静默拿到另一个环境的密钥；密钥只靠注入，本机不保留
  `apps/web/.env.local`（需要 Vercel 侧变量时才 `vercel env pull`）。日常用 `pnpm dev:secrets`
  之类的前缀脚本，裸命令会直接报缺变量而不是偷偷用旧值。
- vault 只覆盖本机开发：Vercel 的生产变量仍在 Vercel 侧维护，改 vault 不会自动上线。
- 第二台机器**不写 `apps/web/.env.local`**（第 1 步的完成条件只针对没有 vault 的部署），
  全程靠 `*:secrets` 注入；必需键清单只看 `apps/web/.env.example`。
- 完整约束（哪些能同步、`~/.tokenusage/` 为何排除）见根 `AGENTS.md` 硬性约束 12。

## 2. 建库

迁移在 `supabase/migrations/`，全新空库按文件名顺序执行全部文件。**并非全部幂等、不可盲目重跑**：

- `20261113000000_token_public_badges_reset.sql` 会无条件 drop `token_public_badges`
  （仅服务 2026-11-13 那次徽章模型重置）——全新建库照常执行，**存量库升级时严禁重放**；
- `20261103000000_token_hourly_project_key.sql` 是**非幂等主键变更**（重建
  `token_usage_hourly` 主键），已应用过的库重放会失败或留下部分失败态，必须单事务执行且不可重复跑；
- **存量库升级**只按集合差补跑「本地 `supabase/migrations/` 有、而远端
  `supabase_migrations.schema_migrations` 未记录」的文件，且先做只读预检与备份；
  完整预检、演练、ledger 漂移与恢复步骤见
  [`docs/migration-recovery.md`](migration-recovery.md)。**切勿**在 ledger 不完整的存量库上
  直接跑 `supabase db push` 或 `supabase db push --include-all`。

以下两种方式针对**全新空库建库**（存量库升级请先读 `migration-recovery.md` §2）：

**方式 A：Supabase CLI（推荐）**

```bash
git clone https://github.com/baiwumm/token-usage.git && cd token-usage
npx supabase login
npx supabase link --project-ref <your-project-ref>   # ref 是 Project URL 的子域
npx supabase db push --remote=<your-project-ref> --dry-run   # 核对只包含预期迁移
npx supabase db push
```

**方式 B：SQL Editor 手动执行**

在 SQL Editor 按文件名顺序逐个粘贴执行（全新库共 30 个，每个文件在同一事务里执行；`20261113000000_token_public_badges_reset.sql` 与 `20261103000000_token_hourly_project_key.sql` 非幂等，存量库严禁全量重跑，见 `docs/migration-recovery.md`）：

| 迁移 | 作用 |
| --- | --- |
| `20261024000000_token_core_tables.sql` | 全部 `token_*` 表（必需） |
| `20261024000001_token_allowed_emails_optional.sql` | 自助注册白名单（可选） |
| `20261024000002_storage_avatars_optional.sql` | 头像 Storage 桶（可选） |
| `20261025000000_token_sessions.sql` | Sessions 页与 Sessions 类成就（必需） |
| `20261027000000_token_sync_runs.sql` | 采集运行记录与 `sync_diligence`（必需） |
| `20261030000000_token_achievement_seen.sql` | 成就已读水位（缺省只影响「新」标记与 toast） |
| `20261031000000_token_usage_credits.sql` | 小时桶 `credits` 列（缺列时新版 CLI ingest 整批报错） |
| `20261031000001_token_sync_runs_credits.sql` | 采集记录 `credits_ingested` 遥测 |
| `20261031000003_token_sessions_credits.sql` | 会话级 `credits` 列与 upsert RPC |
| `20261101000000_token_public_badges.sql` | 公开徽章表（旧单令牌模型，随后被 2026-11-13 迁移 drop） |
| `20261103000000_token_hourly_project_key.sql` | 契约 v2 桶级 `project_key`（upsert 键的一部分） |
| `20261104000000_token_hourly_cost_usd_comment.sql` | `total_cost_usd` 列注释（纯注释） |
| `20261105000000_token_public_badges_sections.sql` | 旧徽章分区字段（随旧表一并 drop） |
| `20261106000000_token_project_repos_profiles.sql` | 项目仓库表与项目资料（缺省时 Projects 的仓库链接/Profiles／桌面端项目 logo 不可用） |
| `20261113000000_token_public_badges_reset.sql` | 删除旧单令牌徽章表（**不可重放**；旧徽章链接全部作废） |
| `20261113000001_token_public_badge_rows.sql` | 新徽章模型两表：账户设置 + 每枚徽章 |
| `20261114000000_token_public_badge_display_name_style.sql` | 公开名称收紧到 30 字符、新徽章默认折线（幂等） |
| `20261114000001_token_public_badge_label_20.sql` | 徽章名称收紧到 20 字符（幂等） |
| `20261114000002_token_public_badge_settings_page_entry.sql` | 设置页公开页入口开关（幂等） |
| `20261114000003_token_public_badge_settings_page_enabled.sql` | 公开页独立开关（幂等） |
| `20261115000000_account_snapshot_watermark_idx.sql` | 账号快照增量水位的两张 `(user_id, updated_at)` 索引（幂等） |
| `20261122000000_token_pricing_overrides.sql` | 远端价目覆盖表（可选，见下方「远端价目表」） |
| `20261126000000_token_sessions_account_level_freebuff.sql` | `token_sessions` 账户级 CHECK 扩展 `freebuff`（必需） |
| `20261201000000_revoke_recent_tables.sql` | 3 张新表的 `REVOKE/GRANT` 权限收口（幂等，审计加固） |
| `20261202000000_avatars_mime_allowlist.sql` | `avatars` 桶仅允许 PNG / JPEG / WebP，Storage 层拒绝 SVG（幂等） |
| `20261202000001_badge_label_unique.sql` | 徽章名称按用户 trim + 忽略大小写唯一，封住并发判重竞态（幂等） |
| `20261203000000_token_dataset_generation.sql` | 数据集代际计数器单行表与 `bump_token_dataset_generation()` RPC（仅 `service_role` 可调，用于缓存代际失效；幂等） |
| `20261230000000_token_account_session_states_lww.sql` | `token_upsert_account_session_states(uuid, jsonb)` RPC：仅 `snapshot_verified_at` 严格更新才覆盖，同刻保留先写入行（幂等） |
| `20261231000000_avatars_file_size_limit.sql` | `avatars` 桶 2 MiB Storage 上限，与头像/项目 logo 入口限制对齐（幂等） |
| `20261231000001_token_account_session_states_lww.sql` | 账户会话状态按 `snapshot_verified_at` 严格前进，阻止旧快照覆盖新快照（幂等） |

**完成条件**：Table Editor 里出现 `token_devices`、`token_device_tokens`、`token_device_codes`、
`token_usage_hourly`、`token_account_session_states`、`token_sessions`、`token_sync_runs`、
`token_achievement_seen`、`token_public_badge_settings`、`token_public_badges`、
`token_project_repos`、`token_project_profiles`、`token_pricing_overrides`，
且**没有任何 policy**——RLS 全拒（客户端零直连）是本项目的安全姿态，数据只经应用服务端读写。
（`token_allowed_emails` 与 `avatars` 桶随所选可选项出现。）`avatars` 桶建好后由
`20261202000000` 把 MIME 白名单收紧为 PNG / JPEG / WebP；SVG 在浏览器上传入口与 Storage
边界都会被拒绝。`20261231000000` 把桶内对象限制为 2 MiB，与头像入口一致；项目 logo 仍由
路由额外限制为 512 KiB。徽章名称唯一索引若因存量重复非空名称建失败，需先人工确认并处理重复行，迁移不会删改数据。

> **存量库升级 / 补迁移前必做三件事**（详见
> [`docs/migration-recovery.md`](migration-recovery.md) §2、§3、§6）：
> 1. **备份**：Supabase Dashboard → Database → Backups 确认最新快照可用（Free 档可先用
>    `pg_dump --format=custom --schema=public` 另存业务库逻辑备份，并记录恢复方式）；
> 2. **只读预检**：
>    `node scripts/admin/preflight-migrations.mjs --remote=<20位project-ref>`（密码经环境变量
>    `SUPABASE_DB_PASSWORD` 或 `SUPABASE_DB_URL` 提供，只读会话，不落 argv）。出现 `BLOCK`
>    按 `migration-recovery.md` §5 对应小节修复后再升级；`WARN ledger_missing` 按 §4.1 先补账；
> 3. **核对差集**：用 `supabase migration list --remote=<ref>` 与 `db push --dry-run` 确认
>    待执行列表**不含**任何已上线历史版本（尤其 `20261113000000` 与 `20261103000000`），
>    也不漏掉早于远端最大版本号的合法新迁移（如版本号早于已应用文件的增量迁移）。

> **升级提示（2026-11-13 徽章模型重置）**：`20261113000000` 会 drop 旧徽章表，历史令牌全部
> 作废。升级后需在 `/settings?section=badges` 重新新增徽章、把新的 `api/badge?token=…` 链接
> 填回 README / 个人主页，并重建 `apps/landing`（构建期快照用新令牌拉取）。

### 远端价目表（可选，2026-11-22 起）

`20261122000000_token_pricing_overrides.sql` 建 `token_pricing_overrides` 表（可选）：
实例自有的 curated 价目覆盖，经公开只读端点 `GET /api/functions/token-usage-pricing`
（契约 §2.16）供采集机在 sync 时拉取。**空表 = `overlay:null` = 行为与建表前逐字一致**，
不建此表也完全不影响现有部署。

写入面是普通 SQL（无管理 API）——用 Table Editor 或 SQL Editor 直接编辑行：

| 列 | 说明 |
| --- | --- |
| `section` | `exact` / `alias` / `fuzzy` / `source_exact` |
| `model_key` | exact / source_exact 为模型键；alias 为别名键；fuzzy 为匹配子串 |
| `source` | 仅 `source_exact` 用（来源名，如 `workbuddy-ai`），其余留空 `''` |
| `value` | jsonb：rates 对象（`{"input":4,"output":20,"cache_read":0.2,"cache_write":5}`）、alias 的目标键字符串、fuzzy 的 `{"ref": 目标键}` |
| `note` | 可选，≤2000 字符，随 rates 透传 |

费率单位 USD per million tokens，与打包 `curated-overrides.json` 一致；`input` / `output`
必填且为非负数值。端点逐行校验，不合规行静默丢弃（只记服务端日志）；同键以云端为准，
与打包文件按键并集合并（fuzzy 为云端条目前置）。从零起步可把
`packages/cli/src/lib/pricing/curated-overrides.json` 的 `exact` / `alias` / `fuzzy`
各粘成行（fuzzy 的 `model_key` 取 `match`、`value` 取 `{"ref": …}`）。**重复灌表会
覆盖同键行**——以数据库现存内容为准增量编辑，勿盲目重放整份打包文件。

消费面：CLI 采集机在 sync 时拉取本端点（24h 磁盘缓存）；**web 仪表盘直读同一张表**
（读时定价入口 TTL 5 分钟/实例），两端生效优先级一致：云端 overlay > 打包 curated >
litellm/seed。

## 3. 配置 Supabase Auth

Dashboard → **Authentication → URL Configuration**：

- **Site URL**：部署域名根（如 `https://your-domain.com`，绑定自定义域名后改回来）
- **Redirect URLs**：添加 `https://<部署域名>/**`（**通配条目**。精确条目盖不住
  `/auth/callback?next=…` 这类带查询串的子路径，GoTrue 校验不过会回退 Site URL，魔法链接与
  OAuth 的会话交换都会失败）

**注册闸门**：Authentication → Sign In / Providers，把 **Allow new users to sign up 关闭**
（Supabase 默认开启）。本站是管理员建号制，这个开关是唯一注册通道；关闭后陌生人用任何方式
（含 OAuth 首次登录）都会被 `signup_disabled` 拒绝。临时开启只用于 OAuth linking 或启用自助
注册白名单。

> 邮件：内置 SMTP 有限速，仅够验证与小规模自用；正式使用建议配自定义 SMTP。

**可选：GitHub / Google OAuth**（只给已有账号增加登录方式，不是注册通道）

1. **GitHub**：Settings → Developer settings → OAuth Apps → New。Homepage URL 填部署域名，
   **Authorization callback URL 填 Supabase 的 `https://<project-ref>.supabase.co/auth/v1/callback`**
   （站点域名不进 GitHub 配置，跳回站点由上面的 Redirect URLs 管）。Client ID / Secret 填入
   Supabase → Providers → GitHub。
2. **Google**：Google Cloud → 创建 OAuth 客户端（Web 应用）。已授权 JavaScript 来源 = 部署域名
   origin（本地联调加 `http://localhost:3000`），重定向 URI = 同一条 Supabase 回调；凭据填入
   Providers → Google。consent screen 处于 Testing 时只有测试用户能登录。
3. 两家 provider 的 **Allow users without an email** 与 **Skip nonce checks** 保持关闭：登录身份
   按已验证邮箱自动关联，无邮箱的账号无法关联。

**完成条件**：Site URL 与 Redirect URLs 与第 4 步得到的实际域名一致；公开注册已关闭。

## 4. 部署到 Vercel

**方式 A：Deploy 按钮（最短路径）**

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fbaiwumm%2Ftoken-usage&project-name=token-usage&repository-name=token-usage)

在 **Environment Variables** 填四个值：

| 变量 | 值 |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | 第 1 步的 Project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 第 1 步的 Publishable key |
| `SUPABASE_SECRET_KEY` | 第 1 步的 Secret key |
| `TOKEN_USAGE_DASHBOARD_URL` | 部署域名根，如 `https://your-domain.com` |

可选变量（`TOKEN_USAGE_SITE_NAME`、`NEXT_PUBLIC_BEIAN_ICP` / `NEXT_PUBLIC_BEIAN_POLICE`、
`NEXT_PUBLIC_PROJECTS_CALIBER`、`TOKEN_USAGE_FX_RATES`）的语义见 `docs/rewrite-plan.md` §5。

**方式 B：Vercel CLI / Git 集成**：导入仓库，**Root Directory 设为 `apps/web`**，framework 自动
识别 Next.js，环境变量同上。依赖安装由 `apps/web/vercel.json` 固定为
`pnpm install --frozen-lockfile`（Vercel 在嵌套 Root Directory 下探测不到仓库根 lockfile，
回退 npm 会与 eslint 的 peer 约束硬冲突）。项目设置里的
**Include files outside the root directory in the Build Step 必须 Enabled**——pnpm workspace 根与
lockfile 都在仓库根，关掉后 install 阶段即报 `Headless installation requires a pnpm-lock.yaml file`。

**触发判定**：`Skip deployments when there are no changes to the root directory or its
dependencies` 保持 Enabled。`apps/web` 或其依赖变动才构建，`apps/desktop` 等无关 workspace 改动
会被跳过；workspace 定义之外的文件（`docs/`、`.github/`、根级配置）算全局变更，docs-only 的
push 也会部署 web。

**安全响应头**：`apps/web/next.config.mjs` 对所有路径统一设置
`Strict-Transport-Security: max-age=31536000`、`X-Content-Type-Options: nosniff`、
`Referrer-Policy: strict-origin-when-cross-origin`、`X-Frame-Options: DENY` 与
`Permissions-Policy: camera=(), microphone=(), geolocation=()`。自定义部署若在反向代理层覆盖
这些响应头，应保留同等语义；落地站的静态托管响应头由根 `edgeone.json` 管理。

**完成条件**：打开 `https://<部署域名>/api/functions/token-usage-public-config` 返回含
`supabase_url` 的 JSON。

## 5. 创建第一个用户（管理员即你）

公开注册关闭，账号由管理员（service-role）创建：

```bash
cp apps/web/.env.example apps/web/.env.local      # 已填好第 1 步的三组值
node scripts/admin/create-user.cjs --email you@example.com --password   # 直接建号 + 临时密码
node scripts/admin/create-user.cjs --email you@example.com              # 或发邀请邮件
```

用邮箱 + 临时密码（或邮件链接）在 `<部署域名>/login` 登录。建成多用户与临时密码改密流程见
[`docs/invite-flow.md`](invite-flow.md)。

**完成条件**：能登录并进入仪表盘。

## 6. 配对 CLI 采集端

采集端为 `packages/cli`（npm `tokenusage-cli`）。每个用户**自己批准自己的设备**：

1. 本机安装后执行 `tokenusage device-login`，得到 `XXXX-XXXX` 配对码；
2. 在自己的浏览器里登录本站，打开 `/device?user_code=XXXX-XXXX` 点批准；
3. 设备令牌自动下发并绑定该账号，此后这台机器的上报全部归属该用户，`/settings` 里只有本人能
   看/吊销自己的设备。

信任锚是**站点账号**：公开注册关闭（管理员建号 / 邀请制，可选白名单），没有账号的外来配对码
15 分钟自动过期，什么都不会发生。多用户各配各的设备，数据按 user_id 隔离。

公共端点默认启用进程内令牌桶限流：`device-flow-authorize` 每 IP 10 次/分钟，`/api/badge*` 120 次/分钟，
公开页 `/u/<token>` 60 次/分钟，`/login` 30 次/分钟，`/api/app/demo-login` 10 次/分钟（后两者仅
GET / HEAD，查询参数变体共享同一 IP 桶）；超限统一返回 `429 {"error":"Rate limit exceeded"}`、
`Retry-After`、`X-RateLimit-Remaining` 与 `Cache-Control: no-store`。`/login` 只保留单个安全的
`next` 与单个 `error`，重复项、未知参数和含控制字符等不安全 `next` 会 307 收敛到规范 URL。
限流先于 307 收敛，因此一次非规范导航可能分别消耗原始 URL 与规范 URL 各一个 token。

限流 key 取 `X-Forwarded-For` 的首个地址，其次 `X-Real-IP`，再退到 `local`。**反代必须覆盖写入这两个
头并剥离访客自带的同名值**；直接暴露应用且信任访客头会被绕过限流。Serverless 多实例各自计数，
生产环境可在其前面再叠加 WAF/反代限流。登录表单的密码 / 魔法链接 / OAuth 请求由浏览器直接提交
Supabase Auth，应用层只能限制登录入口页与 demo-login，Auth 调用本身仍受 Supabase 的速率策略约束。
配对授权请求还会按实例每小时 best-effort 清理已过期的 `token_device_codes` 行，清理失败不阻塞正常配对。

CLI 机制速查（完整说明见 `packages/cli/README.md`）：

- `tokenusage sync`：解析本地 AI 工具日志 → 上报；**未配对时只采集入队、不上报**，配对后
  `sync --drain` 自动补传积压，数据不丢；
- `tokenusage sync --watch`：常驻自动上报，默认 15 分钟一轮（`--interval <ms>`，最小 60000）；
  停止 = 终止进程，队列与水位已落盘；
- `tokenusage init`：注册每小时自动采集（Windows 计划任务 / macOS launchd / Linux systemd user
  timer）并维护自包含运行时副本；**升级 CLI 或切换 Node 版本后必须重跑**；
- `tokenusage status` / `doctor` / `reconcile --days 7`：自查令牌、队列、各工具接入与逐键对账；
- `tokenusage start`：本地查看器，浏览器看这台机器的监控盘（仅 127.0.0.1 + 一次性 URL token，
  前台运行，Ctrl+C 即停）——不配桌面端也能查本机数据。

**完成条件**：`/settings` 设备列表出现该机器，`/sync-runs` 有采集记录。

## 7. 验证闭环

回到 `<部署域名>/`：上报几分钟内仪表盘出现用量（汇总卡、日图、热力图、模型与设备分布）；
`/sessions`、`/projects`、`/wrapped`、`/pricing`、`/achievements` 可打开；`/settings` 的设备分区「实例诊断」
卡可自查端点健康。

**对账口径提示**：`token_usage_hourly.total_cost_usd` 是**哨兵列**——CLI 写入行恒为 0（只有
grok/cline 的厂商上报成本可能为正），真实费用在读取时按 curated + LiteLLM 定价实时计算。写
外部对账脚本时**不要对 `total_cost_usd` 求和**（读到 0 是「读取时才算」，不是「免费」）；请用
`total_tokens` / `billable_total_tokens`，或复刻读取时定价（`computeRowCost()`）。

## 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| CLI authorize 报 500 | 服务端缺 `TOKEN_USAGE_DASHBOARD_URL`，补上后 Redeploy |
| 魔法链接跳回登录页报链接无效 | Redirect URLs 没含 `<部署域名>/**`，或 Site URL 域名不符 |
| 登录后仪表盘无数据 | 采集端未配对或未 sync，回到第 6 步 |
| 邀请/魔法链接邮件收不到 | 内置 SMTP 限速；稍后重试或配自定义 SMTP |
| 新版 CLI 的 ingest 整批 500 | 漏跑 `20261103000000`（`project_key` 属 upsert 键） |
| `/projects` 全是「未归因」 | 口径为 `hourly` 时需采集机升级到带 `project_key` 的 CLI 并跑过一次 sync |
| 实例诊断某项异常 | 对照 `/settings` 实例诊断卡的目标与延迟；首次请求 1–2s 属冷启动；写入侧停摆看 `/sync-runs` |
