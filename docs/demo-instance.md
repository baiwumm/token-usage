# demo 实例运维手册

公开演示实例 `https://demo.token-usage.cc` 的建库、部署、重置与排障。方案与决策见
[`docs/demo-instance-plan.md`](demo-instance-plan.md)；本册只讲「怎么操作」。

**边界（不可逾越）**：demo 与操作者生产实例 `app.token-usage.cc` 相互隔离
（官方域名决策 #19）。不同 Supabase 项目、不同 Vercel 项目、不同域名，代码同源。
下列任何一步都**不要**复用生产环境的 key。

## 0. 已部署实例（2026-11-16）

| 项 | 值 |
| --- | --- |
| Supabase 项目 | `ipvyswlsnnciomcfyyma`（Free 档） |
| Vercel 项目 | `token-usage-demo` · `prj_DNgbvV57ouNPbhkj4KQGmA7WjRxh`（Root `apps/web`） |
| 域名 | `https://demo.token-usage.cc` |
| 演示账号 | `apps/web/.env.demo.local`（gitignored，不入库） |
| 固定令牌 | 公开页 `tu_page_wGX96o5u_…` / 徽章 `tu_badge_L_EOXskEd…`（跨重灌不变） |
| 夜间重置 | `.github/workflows/demo-reseed.yml`，03:00 UTC |

两个已经踩过的坑：

1. **在仓库根跑 `vercel`** 会把仓库根链到生产项目 `token-usage` 并可能误部署；所有
   `vercel` 命令都在 `apps/web` 内执行（那里的 `.vercel` 指向 `token-usage-demo`）。
2. Vercel 现在给每个项目独立的 CNAME 目标（本实例是
   `dade1ad6f76af9b4.vercel-dns-017.com`），不是通用的 `cname.vercel-dns.com`；
   且本地路由器可能缓存 NXDOMAIN，域名刚生效时用
   `curl --resolve demo.token-usage.cc:443:<ip>` 验证。

## 1. 一次性建库

1. Supabase 新建项目（Free 档），记四组值：Project URL、publishable key、secret key、
   以及从 Project URL 提取的 20 位 project ref；
2. 建库（仅限**全新空库**首次建库：按文件名顺序执行，当前共 30 个文件；并非全部幂等，
   `20261113000000_token_public_badges_reset.sql` 会无条件 drop 徽章表、`20261103000000_token_hourly_project_key.sql`
   非幂等改主键，存量 demo 库严禁全量重跑、`db push --include-all` 或重放 `20261113000000_token_public_badges_reset.sql`）。
   **存量 demo 库补迁移 / 重置前**必须先跑只读预检
   `node scripts/admin/preflight-migrations.mjs --remote=<demo-project-ref>`，并按
   `docs/migration-recovery.md`（尤其 §2、§4、§5.8）核对集合差与备份，见 `docs/deploy-guide.md` §2：

```bash
npx supabase login
npx supabase link --project-ref <demo-project-ref>
npx supabase db push
```

3. Auth → **关闭 Allow new users to sign up**（演示账号由种子脚本创建，注册通道必须关闭）；
4. Auth → URL Configuration：
   - Site URL：`https://demo.token-usage.cc`
   - Redirect URLs：`https://demo.token-usage.cc/**`（通配，精确条目盖不住 `?next=`）
5. **demo 侧加固（偏离共享迁移，只在 demo 库执行）**：在 SQL Editor 摘掉 avatars 桶的
   三条写策略——demo 不需要头像上传（UI 已锁），留着等于把公共桶开放给任何持有演示会话
   的人当免费图床，且上传对象种子脚本不会清：

```sql
drop policy if exists "user upload own avatar" on storage.objects;
drop policy if exists "user update own avatar" on storage.objects;
drop policy if exists "user delete own avatar" on storage.objects;
```

   公共读策略（`public read avatars`）保留；**生产库不得执行**——生产头像上传依赖这三条。
   当前实例已于 2026-11-17 补执行，实测：持有演示会话上传被 RLS 拒绝
   （`new row violates row-level security policy`）。

**完成条件**：Table Editor 里有 13 张核心 `token_*` 表（加上可选的
`token_allowed_emails` 共 14 张）且**没有任何 policy**（storage 的
avatars 读策略除外，见第 5 步）。

## 2. Vercel 项目

| 字段 | 值 |
| --- | --- |
| 仓库 / 分支 | `baiwumm/token-usage` · `main` |
| Root Directory | `apps/web` |
| Include files outside the root directory | **Enabled**（pnpm workspace 根在仓库根） |
| Framework | Next.js（自动识别） |

环境变量：

```text
NEXT_PUBLIC_SUPABASE_URL              = https://<demo-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY  = sb_publishable_…
SUPABASE_SECRET_KEY                   = sb_secret_…            # 服务端专用
TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF  = <demo-project-ref>      # 必须与 URL 中的 ref 完全一致
TOKEN_USAGE_DASHBOARD_URL             = https://demo.token-usage.cc
TOKEN_USAGE_DEMO                      = on                     # 只读闸门
NEXT_PUBLIC_TOKEN_USAGE_DEMO          = on                     # 横幅与禁用态
TOKEN_USAGE_DEMO_EMAIL                = demo@token-usage.cc    # 演示账号
TOKEN_USAGE_DEMO_PASSWORD             = <强随机口令>            # 服务端专用
```

**完成条件**：`https://<vercel-domain>/api/functions/token-usage-public-config` 返回
`supabase_url` 指向 **demo** 项目。

> 配置护栏：`TOKEN_USAGE_DEMO=on` 且 `TOKEN_USAGE_DASHBOARD_URL` 命中生产域名、
> 缺少演示账号口令、或 Supabase URL 与 `TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF`
> 不一致时，页面、公开页与 API 在读取数据前直接 500（`Demo instance misconfigured`）；
> `/login` 保留为静态说明页，不会渲染表单。种子脚本在任何网络请求前执行同一 ref 校验。

## 3. 域名

1. Vercel → Project → Domains → 添加 `demo.token-usage.cc`（同账号已拥有 `token-usage.cc`，
   通常无需 TXT 校验）；
2. DNSPod 加 CNAME：`demo` → `vercel domains verify` 输出的目标
   （本实例为 `dade1ad6f76af9b4.vercel-dns-017.com`，每个项目不同）；
3. 等 Vercel 签发证书（通常几分钟）。

子域沿用主域 `token-usage.cc` 的备案，不需要单独备案。

## 4. 首次灌数据

```bash
cp apps/web/.env.demo.example apps/web/.env.demo.local   # 填入 demo 项目三组 key、project ref 与账号
node scripts/demo/seed.mjs --dry-run                     # 离线试跑：不联网、不建号、不写库
node scripts/demo/seed.mjs                               # 真写（自动读 .env.demo.local）
```

种子脚本只认 `apps/web/.env.demo.local`、仓库根 `.env.demo.local` 或 `--env-file`，
**拒绝读取通用的 `.env.local`**（那里是生产实例的值，跑一次就清库）；必须 `--force` 才能越过。

脚本会：确保演示账号存在 → 只清该账号的行 → 写入 120 天确定性数据（3 台设备、2298 个
小时桶、约 430 条会话、约 490 条采集记录、公开徽章与公开页配置）→ 全部写入完成后递增
`token_dataset_generation`，使服务端缓存与仪表盘数据版本代际失效 → 打印摘要与公开链接。

可用参数：`--days <n>`、`--seed <int>`、`--dry-run`、`--env-file <path>`、`--force`。

**安全护栏**：未设 `TOKEN_USAGE_DEMO=on`（且未 `--force`）拒绝运行；项目里有多个用户时
拒绝清表；`TOKEN_USAGE_DASHBOARD_URL` 指向生产实例时拒绝运行；Supabase URL 必须是
`https://<ref>.supabase.co`，且 `<ref>` 必须与 `TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF`
完全一致（`--force` 也不能越过），因此在任何 Auth / PostgREST 请求之前就会拦住串库。

**完成条件**：脚本打印 `Seed complete.`，且输出的 `/u/<page_token>` 可打开。

## 5. 每晚重灌（保活）

`.github/workflows/demo-reseed.yml` 每天 03:00 UTC 跑一次，同时承担 Supabase Free 项目
的闲置保活（7 天无活动会被暂停）。

GitHub → Settings → Secrets and variables → Actions：

| 类型 | 名称 | 值 |
| --- | --- | --- |
| Secret | `DEMO_SUPABASE_URL` | `https://<demo-ref>.supabase.co` |
| Secret | `DEMO_SUPABASE_PROJECT_REF` | 与 `DEMO_SUPABASE_URL` 完全一致的 demo project ref |
| Secret | `DEMO_SUPABASE_SECRET_KEY` | demo 项目的 secret key |
| Secret | `DEMO_DEMO_PASSWORD` | 演示账号口令（与 Vercel 上一致） |
| Secret | `DEMO_EMAIL` | `demo@token-usage.cc`（演示账号邮箱；勿用 Variable——公开仓库的 Variables 任何人可读） |

启用前先本地手动跑通一次 §4；首次可用 `workflow_dispatch` 手动触发确认。

## 6. 自检清单

| 检查 | 期望 |
| --- | --- |
| 匿名打开 `https://demo.token-usage.cc/` | ≤2 跳直达仪表盘（proxy → demo-login → 302） |
| 顶部横幅 | 显示「演示实例 · 只读」及重置说明（无底色，与顶栏一起 sticky） |
| 匿名打开 `/login` | 302 到 demo-login 后进仪表盘；带任意 `?error=` 打开则渲染只读提示卡，**无表单** |
| 同一 IP 高频请求 `/api/app/demo-login` | 第 11 次起返回 `429 {"error":"Rate limit exceeded"}` 与 `Retry-After`；正常访问不受影响 |
| `POST /api/app/badge` | `403 {"error":"Demo instance is read-only"}` |
| `POST /api/functions/token-usage-ingest` | 同上 403 |
| `PUT /api/functions/token-usage-ingest` | `405 Method not allowed`（契约层先判） |
| 故意把 `TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF` 改成其它 ref | 页面 / 公开页 / API 返回 500 `Demo instance misconfigured`；seed 在联网前拒绝运行 |
| `/settings` 徽章与设备 | 新增/编辑/吊销/删除按钮禁用；徽章链接仍可复制 |
| `/device` | 批准按钮禁用并提示「演示实例不可修改」 |
| `/sessions` `/projects` `/sync-runs` `/wrapped` `/achievements` | 均有数据 |
| 浏览器网络面板 | 无 Supabase 数据表直连（仅认证流量） |

## 7. 重置与排障

- **数据没更新**：看 Actions 的 `Demo reseed` 最近一次运行；失败时本地按 §4 手动跑一次。
- **页面全部 500 `Demo instance misconfigured`**：演示账号口令缺失、
  `TOKEN_USAGE_DASHBOARD_URL` 写成了生产域名、Supabase URL 不是 hosted HTTPS `<ref>.supabase.co`，
  或它与 `TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF` 不一致。前两类修配置即可；串库风险
  必须同时核对 Vercel、本地 `.env.demo.local` 与 Actions Secrets 三处。
  护栏证明的是「配置的 URL 与声明的 ref 一致」，不能替操作者判断声明的 ref 是否真的属于
  demo；若两处都误填生产 ref，护栏会放行，`--force` 还会越过单用户检查。
- **匿名打开跳 `/login?error=demo_unavailable`**：演示账号不存在或口令与 Vercel 上不一致，
  重跑 §4（脚本会更新口令；每晚 reseed 也会自动把口令改回 env 值，最长 24h 自愈）。
  流量陡增时也可能因 Supabase Auth 对单 IP 的限流批量出现——Vercel 出口 IP 共享，属
  可用性抖动，稍后即恢复。
- **demo-login 返回 429**：应用层按 IP 限制为 10 次/分钟（GET / HEAD，查询变体共享桶），响应带
  `Retry-After`；等待窗口结束后重试。若返回的是 `/login?error=demo_unavailable` 而非 429，则按上一条
  排查演示账号或 Supabase Auth 限流。
- **数字全 0 / 成本全 0**：种子没跑完，或模型不在定价表内；`pnpm --filter @token-usage/web
  exec vitest run tests/unit/demo-seed-generator.test.ts` 会校验定价覆盖。
- **Supabase 项目被暂停**：Free 档 7 天无活动会暂停；恢复后重跑 §4。
- **换域名 / 退役 demo**：先改 `apps/landing/src/lib/demo-url.ts`、本文与 README，再在
  Vercel / DNSPod 解绑。属于不可逆操作，先与操作者确认。
