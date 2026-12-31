# 审计整改进度（临时交接文档）

> **临时文档：全部整改项完成、集成后全量验收通过、审计复核确认后，必须删除本文件。**
>
> 创建时间：2026-12-31 01:23（Asia/Shanghai）
> 审计基线：`main` @ `ffbe5384`
> 当前集成状态：第 4 节 #1–#11 整改项全部完成；全部 25 个远端 `origin/fix/*` 修复分支已集成到 `integration/audit-remediation-2026-12-31`（已推送 `origin/integration/audit-remediation-2026-12-31` 供远程查看）；集成全量 `pnpm verify` 真实退出码 0，六线复核已完成。
> **未合入 `main`**：本地 `main` 与 `origin/main` 均仍停在 `ffbe5384`，未做 force push；本文件按 §1 约定**暂不删除**，待操作者确认验收、合入 `main` 后再删除。

## 1. 验收与删除条件

只有同时满足以下条件后，才删除本文件：

- [x] 第 4 节剩余整改项全部完成，或经审计人明确确认接受/降级（#1–#11 代码与文档全部完成；控制台配置项已固化为代码门禁并列为操作者待办）。
- [ ] 所有修复分支已合入 `main`，或已明确归档为不采纳（**25 个 `origin/fix/*` 分支已全部合入 `integration/audit-remediation-2026-12-31`**，未合入 `main` 的分支数为 0；`main` 合入待操作者确认）。
- [x] 集成后的分支执行 `pnpm verify` 全量通过（集成分支 `7177cc2` 全量 `pnpm verify` 真实退出码 0；合入 `main` 后应再跑一次确认）。
- [x] 安全、数据正确性、Web 性能、CLI/桌面端、UI/可访问性、运维发版复核通过（结果见 §6）。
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
| `fix/migration-recovery-runbook` | `2352709` | 新增只读预检 SQL 与 `preflight-migrations.mjs`、仅允许本地一次性库的 `migration-rehearsal.mjs`（默认 dry-run）与 `docs/migration-recovery.md`；纠正全仓库“迁移全部幂等可重放”误导表述并标明 `20261113000000`（清表）与 `20261103000000`（非幂等主键）禁重放；新增 `scripts/ci/` 迁移安全与文档迁移计数一致性测试并接入 `pnpm verify`。 |
| `fix/test-port-guard` | `9a0cf02` | 新增测试专用 Fetch-safe 回环端口分配器（跳过全部 82 个 WHATWG Fetch/undici `badPorts`），接入 `FakeSupabase.listen()` 与 `legacy-alias-removed.test.ts` 的 `freePort()`，根治 Windows 动态端口 1024–15000 撞 `bad port` 导致的 `fetch failed` flake；附 4 个单元测试。 |
| `fix/selfhost-script-tests` | `bfdec1c` | `create-user.cjs`/`verify-two-device.cjs`/`verify-cross-device.cjs` 增加 `require.main` 守卫与依赖注入导出，互斥/非数字/缺值参数 fail closed；`verify-two-device` 的 `summary` 与 `account-devices` 统一 `from`/`to` 窗口并按 `machine_plus_account_sum` 对账；新增 `scripts/ci/` 3 个离线 mock 测试文件（37 例）接入 `pnpm test:ci` 与 `pnpm verify`，同步 `docs/invite-flow.md` 与 `scripts/README.md`。 |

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
- `fix/migration-recovery-runbook` 从 `main` @ `ffbe5384` 独立分出；`origin/main` 仍停在 `ffbe5384`（所有分支均只推送各自 `origin/fix/*`，未合并、未 force push）。
- `fix/test-port-guard` 从 `main` @ `ffbe5384` 独立分出；`origin/main` 仍停在 `ffbe5384`。
- `fix/selfhost-script-tests` 从 `main` @ `ffbe5384` 独立分出；`origin/main` 仍停在 `ffbe5384`。其 `package.json` 的 `test:ci` 与 `verify` 字符串与 `fix/ci-deployment-gate`、`fix/migration-recovery-runbook` 逐字一致；`scripts/README.md` 与 `fix/migration-recovery-runbook` 均有修改，合并时保留两侧增改。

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

`fix/migration-recovery-runbook` @ `2352709` 已执行全量 `pnpm verify` 并通过（`VERIFY_EXIT=0`）：

- `pnpm test:ci`：18 个测试通过（13 个迁移安全测试：14 位前缀唯一/排序、禁清表、非幂等迁移登记、预检 SQL 纯只读+`P0001` fail closed、runner 拒绝无目标/拒绝 `--password` 拼参/URL 脱敏/`--print-command` 不连库、pending 集合差绝不自动带 reset；演练目标硬拒绝远端/池化用户名/`--single-transaction`/`ON_ERROR_STOP`/dry-run/`--expect-failure-on` 拒绝 reset；5 个文档一致性测试：`deploy-guide.md` §2 迁移表与 `supabase/migrations` 1:1 且三处数量精确匹配、禁“全部幂等”表述、手册相对链接与章节锚点存在、`verify` 接线 `test:ci`）。
- Web：74 个测试文件，848 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：18 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

注意（已定位根因的环境 flake）：首次全量 verify 中 `tests/contract/legacy-alias-removed.test.ts` 有 3 个退役 GET 用例报 500（`SupabaseError: TypeError: fetch failed — Caused by: Error: bad port`），单独重跑 8/8 通过、全量重跑通过。根因：本机 Windows TCP 动态端口范围为 `1024–15000`（`netsh int ipv4 show dynamicport tcp`），覆盖 WHATWG Fetch/undici 的 `badPorts`（1024–15000 段内约 19 个端口：`1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,6665–6669,6679,6697,10080`）；`FakeSupabase.listen()` 或 `legacy-alias-removed.test.ts` 的 `freePort()` 用 `listen(0)` 抽中这些端口时，undici `fetch` 在连接前就抛 `bad port`。已在第 5 节列为集成前必须先修的独立小分支任务。

`fix/test-port-guard` @ `9a0cf02` 已执行全量 `pnpm verify` 并通过（`VERIFY_EXIT=0`）：

- Web：75 个测试文件，852 个测试通过（含新增 `tests/unit/test-port-guard.test.ts` 4 个测试）。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：18 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

说明：端口守卫文件 `http-port.ts` 的 `Server` 类型取自 `node:net`，以便同时兼容 `http.createServer` 与 `net.createServer`；ESLint（`--max-warnings=0`）、TypeScript 与构建均通过。

`fix/selfhost-script-tests` @ `bfdec1c` 已执行全量 `pnpm verify` 并通过（`VERIFY_EXIT=0`，ESLint 零 warning）：

- `pnpm test:ci`：37 个测试全部通过（`create-user-script.test.mjs` 11、`selfhost-cross-device.test.mjs` 14、`selfhost-two-device.test.mjs` 12，纯内存 mock，零真实网络与真实文件写入）。
- Web：74 个测试文件，848 个测试通过。
- CLI：611 个测试，610 通过、1 跳过。
- Landing：18 个测试通过。
- monitor-ui：25 个测试文件，203 个测试通过。
- Desktop：3 个测试文件，7 个测试通过。

### 集成后全量验收记录（`integration/audit-remediation-2026-12-31`）

全部 25 个 `origin/fix/*` 分支均通过 `git merge --no-ff` 合入集成结果（`git branch -r --no-merged HEAD --list 'origin/fix/*'` 结果为空）。最终代码提交 `7177cc2` 在 Windows 本机以 `cmd /c "pnpm verify > log 2>&1"` 直接读取 `$LASTEXITCODE` 验证，**真实退出码 `0`**（规避 PowerShell 末尾 `Write-Output` 覆盖 `$LASTEXITCODE` 的假象）：

- demo 脚本测试（`pnpm test:scripts`）：11 个测试全部通过（2 个缓存代际测试 + 9 个实例隔离 / 入口守卫测试，入口守卫保留一份且导出完整）。
- Web：`eslint . --max-warnings=0` 零告警、`tsc --noEmit` 通过、Vitest **91 个测试文件 953 个测试全部通过**、`next build` 成功。
- CLI：**638 个测试，637 通过、1 跳过、0 失败**。
- Landing：**30 个测试全部通过**，构建成功。
- monitor-ui：**25 个测试文件 203 个测试全部通过**，构建成功。
- Desktop：**3 个测试文件 7 个测试全部通过**，构建成功。
- `pnpm test:ci`（`scripts/ci/*.test.mjs`）：**73 个测试全部通过**（迁移安全 13、文档一致性 5、自托管脚本离线测试 37、CI 部署门禁 3、Landing 部署验证与标记 11、发版祖先校验 4）。
- 补充检查：全仓活跃文档引用的 `scripts/*` 与 `supabase/migrations/*` 路径 **0 缺失**、`scripts/README.md` 对全部脚本与测试文件 **0 遗漏**；`git diff origin/main...HEAD` 无 JWT / token 等真实机密模式命中、无临时文件或日志入库（仅 `.env.example` / `.env.demo.example` 占位模板正常更新）。仅有既存的 Vite 大 chunk 提示，无新增失败。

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
   - 见第 2–3 节。`/login` 与 `/api/app/demo-login` 按 IP 限流（查询参数变体共享同一桶），返回稳定的 429 JSON 与限流响应头；对 `/login` 而言限流先于 query canonicalization（307 收敛），非契约页面上 demo 配置 / 只读写闸门 / 跨源守卫先于限流（`src/proxy.ts`）。登录 `next` 同时拒绝全部 ASCII/C1 控制字符，避免 WHATWG URL 规范化后跨域跳转。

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

9. **迁移前置检查与备份/恢复手册（已完成）**
   - 见第 2–3 节。手册 `docs/migration-recovery.md` §1–§6 覆盖核心原则与迁移分类、升级前只读预检（生产/demo 目标、ledger 查询、备份）、本地一次性库三场景演练、ledger 漂移与 `migration repair` 处置（含 4 个集成新增迁移）、`§5` 逐项 BLOCK/WARN 修复手册与 demo 特别检查单、`§6` 备份/回滚与事故恢复。
   - 验收：本地一次性库失败迁移与恢复演练流程已固化为 `migration-rehearsal.mjs`（支持 `--existing-through`、`--expect-failure-on`、`--cleanup-sql`、Pass 2 重跑与 `--verify-sql`）并有 CI 参数/安全守卫测试；真实库只读预检与远端备份演练需操作者持真实凭据执行（脚本 fail closed 拒绝远端写入）。

10. **自托管校验脚本测试（已完成）**
    - 见第 2–3 节。`scripts/ci/` 下 37 个离线 mocked 用例通过根 `pnpm test:ci` 接入 `pnpm verify`（含此前 `fix/ci-deployment-gate` 的 workflow 测试、`fix/migration-recovery-runbook` 的迁移安全测试同样由 glob 自动纳入）。三个脚本已加 `require.main === module` 守卫、拒绝含糊/非数字参数（`--password`/`--invite` 互斥、`--password-value` 必须搭配 `--password`、`--expect-total`/`--expect-device` 拒绝 NaN/空值/负数、带值 flag 缺值即报错），`loadEnv` 支持 `infisical run --env prod --` 注入且不修改 `process.env`。
    - `docs/invite-flow.md` 与 `scripts/README.md` 已同步新的参数校验与测试说明。真实写库对账脚本仍只由操作者手动执行。

11. **文档同步（已完成）**
    - 已在 `fix/migration-recovery-runbook` 完成：纠正全仓库误导性“迁移全部幂等可重放”表述、迁移表与文件 1:1 对齐并由 `docs-consistency.test.mjs` 门禁锁定。
    - 集成收尾已补齐（提交 `0b634ba`、`7177cc2`）：
      - 全部文档迁移数量统一为 **30** 个（`docs/deploy-guide.md` §2 表 30 行 1:1 + `全新库共 30 个`、`docs/launch-runbook.md`、`docs/demo-instance.md`、`docs/demo-instance-plan.md` 同步更新并注明全新库 vs 存量库集合差规则）；清除 `README.md`、`docs/launch-runbook.md` 等残留的“26 / 28 个迁移”硬编码。
      - `docs/cli-contract.md` §1.6 / §2.1 纠正“代码层不做速率限制”的过期表述，写明 `device-flow-authorize` 进程内令牌桶（容量 10、每分钟回填 10）与 `429`（含 CORS 头）契约，并补 `rate-limit.test.ts` proxy 层回归；§2.4 统一 `account_session_states` 严格 `>` LWW 口径。
      - `docs/demo-instance-plan.md` §5 补充 `demo-login` proxy 限流说明。
      - `docs/rewrite-plan.md` §3 补齐 `token_dataset_generation` 表、`token_account_session_states` 严格 LWW、`token_public_badges` 名称判重部分唯一索引；§7 回写 2026-12-31 审计整改交付摘要（未引用临时交接文档）。
      - `scripts/README.md` 清除合并造成的重复段落，补齐 `admin/sync-pricing.mjs`、`ci/deployment-gate.mjs`、`demo/seed-generation.test.mjs` 与全部 10 个脚本测试文件的覆盖说明（离线测试 37 例）。
      - 验证：脚本/迁移引用 0 缺失、`scripts/README.md` 清单 0 遗漏，`pnpm test:ci` 73/73 与全量 `pnpm verify`（真实退出码 0）通过。

### 集成与收尾

12. **合并独立修复分支（已在集成分支完成；未合入 `main` 待操作者确认）**
    - 全部 25 个 `origin/fix/*` 分支已合入 `integration/audit-remediation-2026-12-31`（`fix/session-state-lww` 已含 `cc8f354` 头像上限，git 自动去重；`fix/test-port-guard` 基于早期集成分支创建，已在其祖先链中）。集成冲突与语义合并记录见 §5 末段。
    - 按约束 `origin/main` 与本地 `main` 保持 `ffbe5384` 不动，未做 force push。最终集成提交 `7177cc2` 已执行全量 `pnpm verify` 并通过（真实退出码 0）。

13. **最终复核与交付（六线复核已完成；待操作者验收后合 `main` 并删本文件）**
    - 已按安全、数据正确性、Web 性能、CLI/桌面端、UI/可访问性、运维发版六条线复核（结论见 §6）。
    - 按用户约束与 §1 条件，本临时文档**暂不删除**：待操作者确认验收并批准合入 `main` 后，将 `integration/audit-remediation-2026-12-31` 合入 `main`、复跑全量 `pnpm verify`，再删除 `docs/audit-remediation-progress-2026-12-31.md`。

## 5. 合并注意事项

- `fix/achievements-auth-cache` 与 `fix/request-surface-performance` 都修改成就缓存：应合并“认证隔离 + generation/retry + 容量边界”，不要机械覆盖。
- `fix/source-scalability` 与 `fix/source-failure-safety` 都修改 CLI 来源采集：应同时保留“增量游标”和“损坏输入 fail closed”语义。
- `fix/performance-regressions` 与 `fix/request-surface-performance` 都修改仪表盘/项目 UI：注意缓存版本、刷新边界和部分失败展示不要互相回退。
- `fix/demo-supabase-isolation` 与后续 demo 缓存代际整改会同时触碰 demo 启动、代理与种子流程：先完成身份隔离，再叠加缓存代际。
- `fix/demo-cache-generation` 与 `fix/demo-supabase-isolation` 都新增了 `test:scripts` 接线和 `seed.mjs` 导入守卫；集成时保留一份实现，并确保两个分支的 demo 脚本测试都进入 `pnpm verify`。
- `fix/session-state-lww` 已包含 `fix/avatars-upload-limit`，合并时避免重复应用 `cc8f354`。
- `fix/auth-next-path` 与 `fix/login-demo-rate-limit` 都修改 `next` 路径处理；集成时保留控制字符拒绝，不能回退到仅拒绝字面 `//` 与 `/\` 的旧实现。
- **会话快照 LWW 同刻语义冲突（集成必裁决，超出文本冲突）**：`fix/trae-snapshot-lww`（`db83b74`）与 `fix/session-state-lww`（`ee96f57`）都改 `dedupeStates`、`ingest.test.ts`、`ingest-normalize.test.ts` 与 `docs/cli-contract.md`，但 `snapshot_verified_at` **相等**时规则相反：`trae` 分支请求内 `>`（保留先出现项）+ RPC `token_upsert_account_session_states` `where excluded.snapshot_verified_at > stored`（保留已落库先写行）；`session-state-lww` 请求内 `>=`（保留后出现项）+ PostgREST upsert + 触发器仅拦 `<`（同刻后写覆盖）。已核实 CLI 本地真源 `packages/cli/src/lib/account-usage-dedup.js:113` `upsertAccountSessionStates` 为 `rowMs > storedMs`（**严格大于才覆盖，同刻保留先写入行，重放为 no-op**）。集成应以 CLI 严格 `>` 口径统一 `dedupeStates`、RPC、PostgREST/触发器兜底、契约文档与测试（注意 `fix/trae-snapshot-lww` 的迁移时间戳为 `20261230000000`，`fix/session-state-lww` 触发器迁移为 `20261231000001`，两者若都保留须调整触发器函数为严格 `>` 语义或明确合并去重为一个 RPC+触发器组合，避免同刻规则分裂）。
- `test:ci` / `package.json` 接线：`fix/ci-deployment-gate` 与 `fix/migration-recovery-runbook` 的 `package.json` 中 `"test:ci": "node --test scripts/ci/*.test.mjs"` 与 `verify` 文本完全一致（glob 自动包含各分支新增的 `scripts/ci/*.test.mjs`）。`fix/migration-recovery-runbook` 的 `scripts/ci/docs-consistency.test.mjs` 会强制迁移数量同步：集成 4 个新增迁移（`20261203000000_token_dataset_generation.sql`、`20261230000000_token_account_session_states_lww.sql`、`20261231000000_avatars_file_size_limit.sql`、`20261231000001_token_account_session_states_lww.sql`）后，`supabase/migrations` 变为 **30 个**，集成时必须在 #11 中同步更新 `docs/deploy-guide.md` §2 迁移表 + `全新库共 30 个`、`launch-runbook.md` `当前目录共 30 个迁移文件`、`demo-instance.md` `当前共 30 个文件`。
- **测试端口撞 undici bad port（已修，集成时务必合入）**：已在 `fix/test-port-guard` @ `9a0cf02` 完成：`apps/web/tests/helpers/http-port.ts` 硬编码完整 82 个 WHATWG Fetch `badPorts` 并导出 `isFetchAllowedPort` / `pickFetchSafePort` / `listenOnFetchSafePort`（抽中禁口时先 `server.close()` 再重试，不向被测端口发探测请求），已接入 `FakeSupabase.listen()` 与 `legacy-alias-removed.test.ts` `freePort()`。集成时合入本分支即可消除该环境 flake。
- 迁移手册引用锚点已固定（后续 #11 / #12 引用 `docs/migration-recovery.md` 时请用以下标题前缀）：`## §1 核心原则与迁移分类`、`## §2 升级前只读预检`（§2.1–2.5）、`## §3 本地一次性库预演（三场景）`（§3.1–3.5）、`## §4 Ledger 漂移与 migration repair 处置`（§4.1–4.3，其中 §4.2 `badge_reset_replay_guard`、§4.3 `ledger_schema_drift`）、`## §5 预检 BLOCK / WARN 逐项修复手册`（§5.1 `badge_reset_legacy_pending`、§5.2 `badge_display_name_length`/`badge_label_length`、§5.3 `badge_page_token`/`badge_label_unique_per_user`、§5.4 `hourly_pk_state`、§5.5 `sessions_account_level_source`（旧 `token_sessions` 行内 CHECK 已禁 `cursor`/`trae-cn`，预 `20261126000000` 库插入测试只能用 `freebuff`/`FreeBuff`）、§5.6 `devices_machine_unique`/`devices_active_unique`/`badge_token_last4_length`、§5.7、§5.8 demo 特别检查单）、`## §6 备份、回滚与事故恢复`（§6.1–6.3）。`preflight-migrations.mjs` 的 dry-run/SQL 预览 flag 为 `--print-command`（不会连接真实库）。
- 所有分支提交前均按 `ai-commit-trailer` 规范检查；合并提交如由 AI 参与，继续使用本会话规范身份。

### 本次实际集成裁决与冲突处理记录

- **会话快照 LWW 严格 `>` 统一（五处一致）**：`dedupeStates`（`apps/web/src/lib/ingest/normalize.ts`）取 `>`（同刻保留数组靠前）；ingest route 改调原子 RPC `token_upsert_account_session_states`（`20261230000000` 内 `row_number()` 按 `snapshot_verified_at desc, position asc` 选批内胜者，`where excluded.snapshot_verified_at > stored`）；兜底触发器迁移 `20261231000001` 函数体改为 `if new.snapshot_verified_at <= old.snapshot_verified_at then return old`（拦截一切同刻或旧值直接 upsert 覆盖）；`fake-supabase.ts` RPC 模拟与契约文档 §2.4 同步为严格 `>`，与 CLI 本地 `upsertAccountSessionStates` 一致。
- **CLI 来源游标 + 失败安全合并**：`amp.js` / `warp.js` / `rollout.js` / `new-sources.test.js` 等文本冲突按“增量游标正常推进 + 损坏文件/解析异常 fail closed 且不推进该源游标”原则合并（失败快照返回 throw 而非空桶，已持久化旧游标仅在完整成功后提交）；`teleagent-dumate-incremental` 自动合入并复用增量 SQLite 游标。`docs/sources-capture-audit.md` 同时保留两侧增量与失败安全说明。
- **仪表盘缓存与成就缓存共存**：`dashboard-data-cache.ts` 合并为“内存条目同时校验 `isStoredEntry` 容量/TTL（15 分钟 TTL、5 分钟时钟超前）、`version` 与可选 `achievementGeneration`”，sessionStorage 同规则；缓存键 `user + range/tz/device/source`；成就槽位独立缓存键绑定 generation。`cli-contract.md` §2.14 与 `ui-spec.md` 相应段落合并保留两侧描述。
- **徽章白名单回落与批量更新**：`app/api/app/badge/route.ts` 先算 `fallbackBadgeIds`（`project` 命中被移除白名单项），非空时执行**一次** `update(..., [["user_id","eq",...],["id","in",fallbackBadgeIds]])` 批量更新，替代逐条更新且保留 `supabase-rest.ts` 的 `in` 数组类型校验（非数组抛 500 `SupabaseError`）；`fake-supabase.ts` 采用支持引号剥离的 `in` 匹配实现，单测保留干净的 `in` 更新断言。`request-surface-performance` 的部分失败可见 / 刷新有界与 `performance-regressions` 的缓存容量边界均保留。
- **认证 / 登录合并**：`next-path.ts` 同时拒绝控制字符与 `//`、`/\`、编码分隔符，随后单独提交移除了一处合并产生的重复控制字符正则。`demo-cache-generation` 与 `demo-supabase-isolation` 的 `seed.mjs` 入口守卫合并为一个 `isMainModule()`，同时导出 `runSeed`/`ensureTarget` 等；两个分支的 demo 测试均在 `test:scripts` 下通过（11/11）。`login-rate-limit.test.ts` 的 demo-login 限流用例补齐合法 demo env（因 proxy 在 demo 页面路径先过 `demoConfigurationResponse` 再进限流），测试后完整恢复环境变量。
- **自托管脚本与测试**：`create-user.cjs` 保留参数互斥/缺值 fail-closed + 可注入 `runCreateUser` 与 `require.main` 守卫；`verify-two-device.cjs` 采用同一 `from`/`to` 窗口的 `summary` 与 `account-devices` 对账（替换旧 `device_view` 口径，与其测试一致）；离线测试不连真实网络、不写真实文件。`package.json` 的 `verify` 串联合并去重为：`pnpm test:scripts && web verify && cli test && landing verify && monitor-ui verify && desktop verify && pnpm test:ci`（`test:scripts` 在开头跑一次，不在末尾重复）。`docs/demo-instance.md` 合并保留 20 位 ref 提取与 30 个迁移说明及只读预检 / 恢复手册指引；`AGENTS.md` 文档地图指向 `docs/migration-recovery.md`。

## 6. 六线复核结果

1. **安全（通过）**
   - 限流与跳转：`device-flow-authorize` 10/min/IP（带 CORS 的 429）、`/login` 30/min、`/api/app/demo-login` 10/min（查询参数共享桶）均有 proxy 级测试覆盖；`next` 拒绝控制字符、协议相对与反斜杠歧义路径并有 canonical 收敛。自托管反代覆盖 `X-Forwarded-For`/`X-Real-IP` 的信任边界已在 `docs/deploy-guide.md` §6 明确说明。
   - 响应头与载荷：`security-headers` 的 HSTS、`nosniff`、Referrer-Policy、`X-Frame-Options: DENY` 等基线经 `security-headers.test.ts` 通过；请求体流式读取 1 MiB 上限（413）与头像 Storage 2 MiB `file_size_limit` 生效；CSV 公式前缀（`= + - @ \t \r`）加 `'` 转义。
   - demo 隔离与泄漏检查：demo 页面、API、登录、seed 均强制校验 `TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF` 与 URL ref 完全一致，拒绝非 `https://*.supabase.co` 或自托管含糊地址；全量 diff 无真实机密模式命中。
2. **数据正确性（通过）**
   - LWW 口径：`account_session_states` 的批内去重、原子 RPC、DB 触发器、测试模拟与契约文档/CLI 本地去重全部统一为严格 `snapshot_verified_at` 更大才覆盖（同刻保留先写入行）；小时桶 last-wins 对账基线未改动。
   - 来源安全：Amp/Qwen/Warp/rollout/JSONL/SQLite 损坏或发现错误时不推进游标、不以零值污染统计（相关 fail-closed 测试全过）；TeleAgent/DuMate 游标按数据库身份隔离、解析成功后才推进，DuMate `sourceUpdatedAt` 严格更新副本胜出。
   - demo 代际：seed 全部删写完成后调用 `bump_token_dataset_generation()`；data-version 在 generation > 1 时带 `g<n>|` 前缀，确保整表重写（含空表）也使版本号变化。
3. **Web 性能（通过）**
   - 徽章批量 `in` 更新消除 N+1；来源增量游标与规模化查询减少重复扫描；仪表盘缓存同时具备容量/TTL/时钟偏移上界、版本与 generation 校验、来源维度键与筛选切换中止；成就请求有超时/重试与共享缓存失效。CSV 在 10,000 行 / 4 MiB 预算内编码并经 pull-based `ReadableStream` 下发、`cancel()` 释放引用（注：为满足精确 `X-Export-Total` 与 `ended_at` 全局排序，源行仍在服务端窗口内载入排序，窗口受 `MAX_RANGE_DAYS` 上限约束，并非无界内存导出）。
4. **CLI / 桌面端（通过，真实安装包项留待实测）**
   - CLI 全量 638 测试（637 过、1 跳过）通过，覆盖增量游标、失败安全、参数与错误分类守卫。`release-cli.yml` 与 `release-desktop.yml` 均在安装依赖前刷新 `origin/main` 并执行 `check-release-ancestry.mjs`（tag 必须等于当前 `origin/main` 顶端），有 4 个 CI 测试覆盖接线与陈旧/侧分支拒绝。
   - 桌面端 `release-desktop-latest.yml` 覆盖前经 `rolling-release-guard.mjs` semver 比较（旧版/同版跳过、tag 漂移/清单损坏 fail closed），测试与桌面端 verify（7/7）通过；真实安装包 updater 本地降级仍需真实安装环境验证（见 §7）。
5. **UI / 可访问性（通过）**
   - `accessibility-regressions` 已合入（表单标签、弹窗标题、图标按钮名称、焦点与对比度）；Web 953 个测试与 `--max-warnings=0` ESLint 全过；`ui-spec.md` 合并保留缓存/成就门与可访问性条目且缩进层级一致。
6. **运维发版（代码门禁通过，控制台配置待操作者执行）**
   - 迁移共 30 个，`deploy-guide.md` §2 表与目录 1:1 对齐，非幂等重放禁令（`20261113000000` 清表、`20261103000000` 主键）与恢复手册锚点由 5 个 `docs-consistency` 测试持续锁定；只读预检与本地演练脚本及参数安全测试齐备（13 个迁移安全测试通过）。
   - `ci.yml` 的 `deployment-gate` 聚合 `verify`、Windows CLI 与 `rust-gate` 结果并 fail closed；`deploy-landing.yml` 部署前后写入并轮询验证同 SHA / run 身份标记；发版 workflow 固定 action SHA 与祖先校验均已接入。根 `verify` 串起全部 7 段门禁并在本机真实退出码 0 跑通。

## 7. 已知非阻塞项与待操作者执行事项

### 已知非阻塞项

- 桌面端 updater 的本地降级行为尚未验证，需要真实安装包环境确认。
- GitHub ruleset、Vercel、EdgeOne 控制台设置未通过只读代码审计确认，需在部署平台复核。
- 以下属于既有产品 backlog，不是本次审计整改阻塞项：队列按月分片、keyset 分页/预聚合、curated 价目补全、Cursor 真实成本、`deep_thinker` 成就阈值复议。

### 待操作者确认 / 执行事项（Agent 未代做）

1. **确认验收并合入 `main` + 删除本文件**：审阅 `origin/integration/audit-remediation-2026-12-31`（当前代码提交 `7177cc2`）后，将其合入 `main` 并在推送前再跑一次 `pnpm verify`；合入验收后删除 `docs/audit-remediation-progress-2026-12-31.md`。
2. **数据库迁移（生产 / demo 各 4 个新增迁移，共 30 个）**：代码合并不会自动跑迁移。先按 `docs/migration-recovery.md` §2 做只读预检与备份，按 §3 在本地一次性库演练，再对存量库按 `supabase_migrations.schema_migrations` 集合差**只增量执行缺失的 4 个迁移**：
   - `20261203000000_token_dataset_generation.sql`（demo 缓存代际表；非 demo 生产实例执行亦无害，但生产不走 seed）
   - `20261230000000_token_account_session_states_lww.sql`（严格 LWW RPC）
   - `20261231000000_avatars_file_size_limit.sql`（avatars 桶 2 MiB 上限）
   - `20261231000001_token_account_session_states_lww.sql`（严格 LWW 兜底触发器）
   严禁在存量库全量重放，尤其严禁重跑 `20261113000000`（drop 徽章表）与 `20261103000000`（非幂等改主键）。demo 库若本次重灌，按 `docs/demo-instance.md` §4 准备 demo 专用 env（`TOKEN_USAGE_DEMO=on`、`TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF` 与 URL ref 一致，或用 `--env-file` 指向 demo env 文件，切勿指向 `.env.local`），先跑 `node scripts/demo/seed.mjs --dry-run` 再真写 `node scripts/demo/seed.mjs`；seed 会自动递增 `token_dataset_generation` 使缓存代际失效。若只补迁移不重灌 demo，可调用一次 `select public.bump_token_dataset_generation()`（service-role / SQL Editor）使缓存代际前进。
3. **Vercel 控制台**：在 Production Deployment Checks → Required Checks 中加入 `deployment-gate`（否则 CI 红灯仍可能被 Vercel 的 bypass 规则跳过）。
4. **EdgeOne 控制台**：把 Landing 生产关联分支切换为 `landing-release` 并保留自动部署（首次切换前 `deploy-landing.yml` verify 因旧标记不匹配失败属预期 fail closed，切换后重跑即可）。
5. **GitHub 发版纪律**：新 tag 打在最新 `main` 顶端，不重跑旧 workflow；tag 校验后到人工 publish draft 期间冻结 `main`（详见 `docs/cli-release.md` / `docs/desktop-plan.md`）。
6. **自托管反代**：确认 Nginx / 网关覆盖写入 `X-Forwarded-For` / `X-Real-IP` 并剥离访客伪造头，避免按 IP 限流被绕过。

---

**再次提醒：全部整改代码、集成 `pnpm verify` 与六线复核均已通过；本文件按规则保留至操作者确认验收并合入 `main` 后再删除。**
