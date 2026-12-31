# 审计整改进度（临时交接文档）

> **临时文档：全部整改项完成、集成后全量验收通过、审计复核确认后，必须删除本文件。**
>
> 创建时间：2026-12-31 01:23（Asia/Shanghai）
> 审计基线：`main` @ `ffbe5384`
> 当前分支：`fix/release-ancestry` @ `e7df321`（代码修复提交）
> 本文件提交前工作区干净；本文件是新增的交接记录。

## 1. 验收与删除条件

只有同时满足以下条件后，才删除本文件：

- [ ] 第 4 节剩余整改项全部完成，或经审计人明确确认接受/降级。
- [ ] 所有修复分支已合入 `main`，或已明确归档为不采纳。
- [ ] 集成后的 `main` 执行 `pnpm verify` 全量通过。
- [ ] 安全、数据正确性、Web 性能、CLI/桌面端、UI/可访问性、运维发版复核通过。
- [ ] 审计人确认整改结果可接受。
- [ ] 删除 `docs/audit-remediation-progress-2026-12-31.md`。

本文件只用于跨设备交接，不是长期维护文档；不要把它并入正式需求或发布说明。

## 2. 已完成修复分支

以下分支均已完成实现、文档同步和提交前全量 `pnpm verify`，但**尚未合入 `main`**。

| 分支 | 提交 | 已完成内容 |
| --- | --- | --- |
| `fix/achievements-auth-cache` | `d03ce81` | 成就缓存按认证会话隔离，退出/切换账号时失效，避免跨账号复用缓存。 |
| `fix/auth-next-path` | `fb3a36e` | 严格校验登录 `next` 路径，拒绝协议相对、双斜杠、编码分隔符、反斜杠等歧义路径。 |
| `fix/trae-snapshot-lww` | `db83b74` | Trae 快照按新鲜度 last-wins，严格拒绝旧快照覆盖新快照，并修复回退扫描。 |
| `fix/source-scalability` | `90fcf47` | OpenCode/Codex 增量游标按文件路径隔离；徽章更新改为批量写入，消除逐条 N+1。 |
| `fix/request-body-streaming` | `64202c7` | API 请求体在流式读取时执行 1 MiB 上限，超限返回 413，避免先完整读入再拒绝。 |
| `fix/accessibility-regressions` | `76dbf6b` | 第三批可访问性回归：修复表单标签、弹窗标题、图标按钮名称、焦点与对比度问题。 |
| `fix/performance-regressions` | `6fe1835` | 缓存增加容量与 TTL 边界；详情弹窗按需加载；项目明细查询与图表裁剪。 |
| `fix/request-surface-performance` | `567635b` | 仪表盘刷新工作有界；来源部分失败可见；成就请求增加超时、重试与缓存版本。 |
| `fix/security-headers` | `c27bd1e` | Web 响应增加 HSTS、nosniff、Referrer-Policy、frame、Permissions-Policy 基线。 |
| `fix/demo-supabase-isolation` | `fa81bc8` | demo 启动/回调时校验 Supabase 项目身份，生产与 demo 密钥混用时 fail closed。 |
| `fix/pin-workflow-action` | `9951077` | 定价同步 Action 从可变 tag 固定到完整 commit SHA。 |
| `fix/source-failure-safety` | `61fd1cc` | Amp/Qwen/Warp/rollout/JSONL/SQLite 来源快照 fail closed，损坏输入不再被计为零。 |
| `fix/avatars-upload-limit` | `cc8f354` | 头像上传在 Supabase Storage 边界强制 2 MiB 上限。 |
| `fix/session-state-lww` | `ee96f57` | 账户会话状态增加数据库触发器与请求去重 last-wins，旧快照不能覆盖新快照。 |
| `fix/demo-cache-generation` | `5597dcf` | demo 重灌后通过单行 dataset generation 使认证读取、成就、公开页与 badge 缓存代际失效，并为可缓存响应补强 ETag。 |
| `fix/csv-streaming-export` | `19efced` | usage 与账户 sessions CSV 在原有行数/字节预算内分块编码，经 pull-based `ReadableStream` 输出，保留契约、元数据响应头和公式注入防护。 |
| `fix/teleagent-dumate-incremental` | `dd9ffd1` | TeleAgent / DuMate 复用 OpenCode v1/v2 增量 SQLite 游标，按数据库身份保存水位；解析成功后才推进，损坏库继续 fail closed，DuMate 保留 newest-copy 与 `sourceUpdatedAt` last-wins 语义。 |
| `fix/login-demo-rate-limit` | `06667fa` | `/login` 与 `/api/app/demo-login` 增加按 IP 进程内令牌桶限流；429 JSON 携带 `Retry-After`、剩余额度与 `no-store`。登录 `next` 在 trim/截断前拒绝全部 ASCII/C1 控制字符，封堵 TAB/LF/CR 规范化造成的外部跳转。 |
| `fix/ci-deployment-gate` | `cdcbc56` | CI 增加 `deployment-gate` 聚合 `verify`、Windows CLI 与 Rust 门禁；任一失败、跳过、取消或缺失都会使稳定检查失败，供 Vercel Deployment Checks 阻断生产部署。 |
| `fix/landing-deploy-verification` | `8246642` | Landing 部署在构建前写入公开 SHA + run 标记，EdgeOne 正常构建后按同一身份轮询验证；对齐 Node 与触发输入，关联分支前的旧生产检查会 fail closed，单次请求受 abort 与总时限约束。 |
| `fix/desktop-rolling-guard` | `b7378d7` | 桌面端滚动 Release 在覆盖 `latest.json` 与固定安装包前按 semver 校验当前版本；旧版、同版跳过，tag 漂移或当前清单损坏失败关闭。 |
| `fix/release-ancestry` | `e7df321` | CLI / 桌面端发版 tag 必须指向当前 `origin/main` 顶端；陈旧祖先、侧分支提交、缺失身份均在安装脚本前失败关闭，并纳入标准门禁回归。 |

### 分支关系

- 除 `fix/session-state-lww` 外，上表分支均从 `main` @ `ffbe5384` 独立分出。
- `fix/session-state-lww` 包含 `fix/avatars-upload-limit` 的提交 `cc8f354`，不要重复合入头像修复。
- `fix/demo-cache-generation` 从 `main` @ `ffbe5384` 独立分出；`main` 仍停在 `ffbe5384`。
- `fix/csv-streaming-export` 从 `main` @ `ffbe5384` 独立分出；`main` 仍停在 `ffbe5384`。
- `fix/teleagent-dumate-incremental` 从 `main` @ `ffbe5384` 独立分出；`main` 仍停在 `ffbe5384`。
- `fix/login-demo-rate-limit` 从 `main` @ `ffbe5384` 独立分出；`main` 仍停在 `ffbe5384`。
- `fix/ci-deployment-gate` 从 `main` @ `ffbe5384` 独立分出；`main` 仍停在 `ffbe5384`。
- `fix/landing-deploy-verification` 从 `main` @ `ffbe5384` 独立分出；`main` 仍停在 `ffbe5384`。
- `fix/desktop-rolling-guard` 从 `main` @ `ffbe5384` 独立分出；`main` 仍停在 `ffbe5384`。
- `fix/release-ancestry` 从 `main` @ `ffbe5384` 独立分出；`main` 仍停在 `ffbe5384`。

## 3. 当前验收记录

`fix/session-state-lww` @ `ee96f57` 已执行全量 `pnpm verify` 并通过：

- Web：75 个测试文件，853 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：18 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

仅有既存的 Vite 大 chunk 警告，无新增失败。`fix/source-failure-safety` 的独立全量验证中 CLI 为 625 通过、1 跳过；Web/landing/monitor-ui/desktop 同样通过。

`fix/demo-cache-generation` @ `5597dcf` 已执行全量 `pnpm verify` 并通过：

- demo 脚本：2 个 generation RPC 回归测试通过。
- Web：75 个测试文件，856 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：18 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

迁移 `supabase/migrations/20261203000000_token_dataset_generation.sql` 尚未应用到任何环境；部署或下次重灌前必须先应用。脚本测试均使用 mocked fetch，不触达真实 Supabase。2026-12-31 本地验证期间，在补齐 seed 导入守卫前曾误触发一次 demo 重灌，并在 generation RPC 处中止；未触碰生产库，随后补齐守卫并重跑全部测试通过。

`fix/csv-streaming-export` @ `19efced` 已执行全量 `pnpm verify` 并通过：

- Web：75 个测试文件，850 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：18 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

CSV 定向测试为 5 个文件、58 个测试通过；ESLint、TypeScript 与独立代码复核均通过。回归测试在 Response body 层验证多块输出，不声称证明网络 flush 边界或端到端背压。仅有既存的 Vite 大 chunk 警告。

`fix/teleagent-dumate-incremental` @ `dd9ffd1` 已执行全量 `pnpm verify` 并通过：

- Web：74 个测试文件，848 个测试通过。
- CLI：618 个测试，617 通过、1 跳过。
- Landing：18 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

来源定向测试为 TeleAgent 16 个、DuMate 5 个，共 21 个测试通过；覆盖水位续读、边界重读、原位更新、替换库重读、损坏库 fail closed、重复 `sourceUpdatedAt` 去重、多来源合并与旧副本不回滚。ESLint、TypeScript、`node --check`、`git diff --check` 均通过；仅有既存的 Vite 大 chunk 警告。

`fix/login-demo-rate-limit` @ `06667fa` 已执行全量 `pnpm verify` 并通过：

- Web：75 个测试文件，863 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：18 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

登录定向测试为 6 个文件、73 个测试通过；覆盖 429 JSON、`Retry-After`、剩余额度、`no-store`、IP 桶隔离、时间恢复、查询参数变体、HEAD 策略、公开页面限流、demo 正常登录，以及 TAB/LF/CR/NUL/DEL/C1 控制字符 `next` 收敛。ESLint、TypeScript、`git diff --check` 与独立代码复核均通过；仅有既存的 Vite 大 chunk 警告。

`fix/ci-deployment-gate` 已执行全量 `pnpm verify` 并通过：

- CI 脚本回归：3 个测试通过，覆盖全成功放行、任一平台失败拒绝、跳过/取消/缺失 fail closed，以及 workflow 的稳定 `needs` / `always()` 接线。
- Web：75 个测试文件，863 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：18 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

代码侧门禁已完成；Vercel 控制台仍需操作者把 `deployment-gate` 加入 Production Deployment Checks 的 Required Checks，控制台设置不属于本次代码审计可验证范围。

`fix/landing-deploy-verification` @ `8246642` 已执行全量 `pnpm verify` 并通过：

- CI 脚本回归：11 个测试通过，覆盖构建输入、Node 对齐、标记写入、run 身份、陈旧标记拒绝、hung 请求中止与标准门禁接线。
- Web：75 个测试文件，848 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：19 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

独立复核确认 public → `out` 的标记链路可用，且只接受与本次 workflow run 完全一致的 SHA / run 身份。EdgeOne 控制台首次关联 `landing-release` 前，verify 会因旧生产标记不匹配而按预期失败；切换关联分支后重跑即可。仅有既存的 Vite 大 chunk 警告。

`fix/desktop-rolling-guard` @ `b7378d7` 已执行全量 `pnpm verify` 并通过：

- 桌面端发布定向测试：8 个测试通过，覆盖 semver 数值比较、prerelease、非法版本、升级/降级/同版、tag 漂移、损坏清单、CLI 退出码、首次发布与 workflow 接线。
- Web：74 个测试文件，848 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：24 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

首次全量门禁在 Web 测试阶段遇到一次 Windows Vitest worker 异常退出（`3221226505`）；对应测试文件单独重跑 4/4 通过，随后全量重跑退出码 0。ESLint、TypeScript、`node --check`、`git diff --check` 均通过；仅有既存的 Vite 大 chunk 警告。

`fix/release-ancestry` @ `e7df321` 已执行全量 `pnpm verify` 并通过：

- 发版守卫回归：4 个测试通过，覆盖当前 main 顶端、陈旧祖先、侧分支提交、缺失身份、无效 ref、annotated tag、remote-tracking ref 刷新，以及两个 workflow 在 install 前调用 guard 的接线。
- Web：74 个测试文件，848 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：24 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

两个 release workflow 都使用完整历史，并在版本与祖先校验前显式刷新 `origin/main`；校验晚于 guard 的残余竞态通过发布窗口纪律处理，文档已明确新 tag 不得重跑旧 workflow、校验后到人工 publish draft 期间冻结 main。`node --check`、`git diff --check` 与独立复核均通过；仅有既存的 Vite 大 chunk 警告。

## 4. 剩余整改项

### P1：数据与演示实例

本项已完成，见第 2–3 节。

### P2：性能与安全

2. **CSV 导出有界流式输出（已完成）**
   - 见第 2–3 节。usage 与账户 sessions CSV 均保持原行数/字节预算，在响应阶段逐块 UTF-8 编码并输出；表头、行数、BOM、空态、公式转义与元数据响应头回归通过。

3. **TeleAgent / DuMate 复用增量 OpenCode 游标（已完成）**
   - 见第 2–3 节。两个来源均复用 `readOpencodeDbMessagesIncremental`，按数据库身份与 rowid/更新时间水位保存游标；解析成功后才推进，损坏库继续 fail closed。
   - DuMate 保持 newest-copy Map 与 `sourceUpdatedAt` 语义；TeleAgent 日志与 DB 游标分区保存，互不覆盖。

4. **登录与 demo-login 限流（已完成）**
   - 见第 2–3 节。`/login` 与 `/api/app/demo-login` 在 canonicalization / demo 校验前按 IP 限流，返回稳定的 429 JSON 与限流响应头；登录 `next` 同时拒绝全部 ASCII/C1 控制字符，避免 WHATWG URL 规范化后跨域跳转。

### 发布与运维（HIGH / MEDIUM）

5. **Web 生产部署 CI 门禁（代码已完成，控制台待操作者配置）**
   - 见第 2–3 节。`deployment-gate` 聚合三个平台门禁并 fail closed；Vercel 需在控制台将它设为 Production Required Check，之后红色 `main` SHA 会等待 CI 通过或明确失败。

6. **Landing 部署验证与触发路径（已完成，控制台首次关联待操作者执行）**
   - 见第 2–3 节。构建失败不能镜像；lockfile/工作区/根脚本/`.npmrc` 变更会触发；EdgeOne 构建后必须返回同一 SHA 与 run 身份的公开标记，超时或陈旧标记都会失败。
   - 操作者需在 EdgeOne 将生产关联分支切换为 `landing-release` 并保留自动部署；首次切换前的 verify 红灯是预期 fail closed，切换后重跑即可。

7. **桌面端滚动安装包防止旧版本覆盖（已完成）**
   - 见第 2–3 节。`release-desktop-latest.yml` 在上传前下载当前 `desktop-latest/latest.json`，由 `rolling-release-guard.mjs` 按 semver 判定；旧版、同版跳过，tag 与清单版本不一致或当前清单损坏则失败关闭。
   - 验收：非更新版本不能覆盖 `latest` 工件；已有最新版本不被降级。

8. **CLI / 桌面端发版祖先校验（已完成）**
   - 见第 2–3 节。tag 对应提交必须与刷新后的 `origin/main` 顶端完全一致；陈旧祖先、侧分支提交和缺失身份都在安装脚本前失败关闭。
   - 验收：当前 main 顶端允许，陈旧祖先、侧分支提交与无效 ref 均终止发布。

9. **迁移前置检查与备份/恢复手册**
   - 补充迁移前约束查询、备份、scratch restore 演练和部分失败恢复步骤，覆盖 demo 与生产。
   - 验收：按手册可在副本库完成一次失败迁移与恢复演练。

10. **自托管校验脚本测试**
    - `scripts/` 当前被 `pnpm verify` 排除，跨设备对账工具缺少自动化覆盖。
    - 验收：纯函数与 mocked API 测试进入 `pnpm verify`；真实写入测试仍只由操作者手动执行。

11. **文档同步**
    - 清理已失效的文档引用，将本清单中的整改结果回写 `docs/rewrite-plan.md` §7 或对应专题文档。
    - 验收：文档描述与最终实现、迁移数量、发版流程一致。

### 集成与收尾

12. **合并独立修复分支**
    - 逐项 cherry-pick/rebase，优先处理重叠文件，见第 5 节。
    - 每合并一批执行相关测试，最终在集成后的 `main` 执行全量 `pnpm verify`。

13. **最终复核与交付**
    - 按安全、数据正确性、性能、CLI/桌面端、UI/可访问性、运维发版六条线复核。
    - 确认无回归后，再删除本临时文档。

## 5. 合并注意事项

- `fix/achievements-auth-cache` 与 `fix/request-surface-performance` 都修改成就缓存：应合并“认证隔离 + generation/retry + 容量边界”，不要机械覆盖。
- `fix/source-scalability` 与 `fix/source-failure-safety` 都修改 CLI 来源采集：应同时保留“增量游标”和“损坏输入 fail closed”语义。
- `fix/performance-regressions` 与 `fix/request-surface-performance` 都修改仪表盘/项目 UI：注意缓存版本、刷新边界和部分失败展示不要互相回退。
- `fix/demo-supabase-isolation` 与后续 demo 缓存代际整改会同时触碰 demo 启动、代理与种子流程：先完成身份隔离，再叠加缓存代际。
- `fix/demo-cache-generation` 与 `fix/demo-supabase-isolation` 都新增了 `test:scripts` 接线和 `seed.mjs` 导入守卫；集成时保留一份实现，并确保两个分支的 demo 脚本测试都进入 `pnpm verify`。
- `fix/session-state-lww` 已包含 `fix/avatars-upload-limit`，合并时避免重复应用 `cc8f354`。
- `fix/auth-next-path` 与 `fix/login-demo-rate-limit` 都修改 `next` 路径处理；集成时保留控制字符拒绝，不能回退到仅拒绝字面 `//` 与 `/\` 的旧实现。
- 所有分支提交前均按 `ai-commit-trailer` 规范检查；合并提交如由 AI 参与，继续使用本会话规范身份。

## 6. 已知非阻塞项

- 桌面端 updater 的本地降级行为尚未验证，需要真实安装包环境确认。
- GitHub ruleset、Vercel、EdgeOne 控制台设置未通过只读代码审计确认，需在部署平台复核。
- 以下属于既有产品 backlog，不是本次审计整改阻塞项：队列按月分片、keyset 分页/预聚合、curated 价目补全、Cursor 真实成本、`deep_thinker` 成就阈值复议。

---

**再次提醒：全部整改完成、集成验收通过、审计复核确认后，删除本文件。**
