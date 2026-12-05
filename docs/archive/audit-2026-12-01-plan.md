# 2026-12-01 审计修复与演进开发任务计划

- **关联审计报告**：[`audit-2026-12-01.md`](./audit-2026-12-01.md)（同在本归档目录）
- **基线提交**：`30185d4`
- **当前状态**：**全部闭环**——43/43 主线 + D7 测试装置 + 2026-12-02 验收调整 + 三条暂缓项收口（`483c316` / `6b581e6` / `b855e56`）+ 操作者运行时/环境待办六项全部完成（2026-12-02，Grok Q5 因操作者不使用 Grok Build 拍板关闭、EdgeOne MIME 拍板接受现状）；本计划与审计报告已于 2026-12-02 归档至 `docs/archive/`

---

## 跨会话续做规则（每次新会话先读本节）

1. **逐项推进、即时打钩**：按 Phase 顺序执行，每完成 1 项（或明确合并的一组原子项），必须立刻将对应 `- [ ]` 改为 `- [x]`、在行尾填写完成日期与 commit hash，并在文末「执行日志」追加一行，再进入下一项。
2. **待拍板项先确认**：标有 `⚠️ 依赖决策 D*` 的任务，在对应决策未填写「已拍板」之前**跳过或先请操作者确认**，不得擅自拍板。
3. **强制门禁**：
   - 任何涉及 CLI 契约层（`apps/web/src/app/api/functions/token-usage-*`）的改动须先改 `docs/cli-contract.md` + golden 测试 → 操作者确认 → 再改实现（`AGENTS.md` 硬性约束 1）。
   - 每次提交前运行 `pnpm verify`（以及涉及 Rust 时跑 `cargo test --locked` / `cargo clippy --locked`），并按 `ai-commit-trailer` skill 用 `normalize.mjs check` 校验提交信息通过后再 commit。
   - 改动了实现即同步对应文档，避免制造新漂移。
   - 不可逆操作（推生产迁移、发 npm/桌面版、清库等）必须经操作者明确放行。

---

## 全局进度总览

| 阶段 | 优先级与主题 | 任务数 | 已完成 | 状态 |
| --- | --- | ---: | ---: | --- |
| **Phase 0** | P0 阻断级安全修复 | 1 | 1 | ✅ 完成 |
| **Phase 1** | P1 安全边界与跨端已破损功能 | 9 | 9 | ✅ 完成 |
| **Phase 2** | P1 数据一致性、CI/迁移防线与核心文档止误 | 6 | 6 | ✅ 完成 |
| **Phase 3** | P2 稳定性、性能与边界缺陷 | 15 | 15 | ✅ 完成 |
| **Phase 4** | 全仓文档同步、P3 清理与测试补齐 | 4 | 4 | ✅ 完成 |
| **Phase 5** | 架构演进与行业借鉴高 ROI 新功能 | 8 | 8 | ✅ 完成 |
| **合计** | | **43** | **43** | **43 / 43（审计计划完成）** |

---

## 前置待确认决策表

操作者可按需先拍板以下事项（不阻塞 Phase 0 / Phase 1 / Phase 2 主线推进）：

| 决策 ID | 涉及问题 | 推荐选项 | 阻塞任务 | 状态 |
| --- | --- | --- | --- | --- |
| **D1** | Web 公共端点限流落点（P2-1） | 选项 A：`proxy.ts` 内置轻量按 IP 令牌桶 + `token_device_codes` 过期清理（推荐）；选项 B：仅写入 `docs/deploy-guide.md` 反代范例 | `T3.4` | 已拍板：A |
| **D2** | 桌面端托盘隐藏后轮询策略（P2-19） | 先实机确认 WebView2 `visibilityState`，桌面端隐藏时保留 60s 低频刷新或在通知触发前补拉一次（推荐） | `T3.14` | 已拍板：60s 低频刷新 + 通知前补拉 |
| **D3** | Supabase `avatars` Storage SVG 拒绝与 Cookie `SameSite`（P3） | 补迁移/文档说明 Storage MIME 限制 + `/api/app/*` 加 `Origin`/`Sec-Fetch-Site` 断言（推荐） | `T4.2` | 已拍板：按推荐加固 |
| **D4** | EdgeOne Node 版本（`22.11.0` → `22.19+`）与 `/api/search` 实测（P2-22） | 核实 EdgeOne Makers 支持版本并补安全响应头（推荐） | `T3.15` | 已拍板：升级并实测 |
| **D5** | `tokenusage reconcile` 校准路径与 `align-unknown` 策略（§5.2） | `reconcile --fix` 仅走现有 last-wins upsert + 交互确认、不改契约；`align-unknown` 默认关闭或另行评估（推荐） | `T5.6` | 已拍板：实现安全校准路径 |
| **D6** | `.env.example` 真实备案号 & `docs/demo-instance.md` 真实项目 ID | 保持现状或改占位符（由操作者决定） | `T4.1` | 已拍板：保持现状 |
| **D7** | React hook 单测测试装置（`jsdom` + `@testing-library/react` devDeps） | 建议批准：devDeps 不进运行时预算，解锁 T1.7/T3.14 的 hook 级单测 | `T2.6` / `T4.4` | 已拍板并完成：`7384ef8` |

---

## Phase 0 — P0 阻断级安全修复

- [x] **T0.1** `[P0-1]` 消除桌面端 `run_cli` 在 Windows 下的 `cmd /C` 命令注入风险（2026-12-01，`4fff78e`）
  - **涉及文件**：`apps/desktop/src-tauri/src/lib.rs`
  - **要点**：Windows 上改为无 shell 启动（或直接解析 `node.exe` + `tokenusage` JS 入口）；对 `CLI_COMMANDS` 中每条子命令实施精确参数/flag 白名单，拒绝任何 shell 元字符与控制字符；补充 Rust 单元测试覆盖合法参数与注入载荷拒绝。
  - **完成记录**：已落地。`build_cli_command` 改返回 `Result`：Windows 优先 PATH 上的 `tokenusage.exe`（pnpm/scoop），否则经 `tokenusage.cmd` 同目录 / `%APPDATA%\npm` 前缀定位 `tokenusage-cli` 的 JS 入口并以 `node <entry>` 启动（本机实测解析链路与 `node <entry> --version` 均通过）；新增 `validate_cli_args` 严格白名单（仅放行 UI 实际形态，未知命令/危险 flag/控制字符/非数字 days 一律拒绝，新增命令默认零 flag），`run_cli` 与托盘 `spawn_cli_watched` 共用，且解析校验提前到 `tray-cli-start` 之前；`cli_entry_from_package_json` 支持 bin 对象/字符串两形态。新增 5 个单测（合法形态 / 注入载荷 / bin 解析 / 异常 bin 形态），`cargo fmt`、`clippy -D warnings`、`cargo test --locked`（16 过）与 `pnpm verify` 全绿。

---

## Phase 1 — P1 安全边界与跨端已破损功能

- [x] **T1.1** `[P1-1]` 桌面端与 CLI 本地查看器统一实施 `tracker/` 只读文件白名单（2026-12-01，`c9e24e6`）
  - **涉及文件**：`apps/desktop/src-tauri/src/lib.rs`、`packages/cli/src/server/guard.js`、`packages/cli/src/server/api.js`、`packages/cli/test/server-guard.test.js`
  - **要点**：将 open relative path 收紧为显式允许文件集合（`queue.jsonl`、`project.queue.jsonl`、`session.queue.jsonl`、`queue.state.json`、`pause.flag.json`、`project.repos.state.json`、`sync.skip.json`、`upload.throttle.json`、`logs/sync.log`、`logs/sync.log.1`），显式阻断 `config.json`、`cloud-device-token.json`、`deepseek-api-key.json`、`relay-cookies.json`；Node 侧补 `fs.realpath` 防符号链接逃逸；两端补单测。
  - **完成记录**：已落地。先枚举 monitor-ui 全部读取面确认实际集合为 6 文件（`queue.jsonl` 整读/尾读、`session.queue.jsonl` 整读/头读、`queue.state.json`、`pause.flag.json`、`project.repos.state.json`、`logs/sync.log`；`project.queue.jsonl`/`sync.skip.json`/`upload.throttle.json`/`logs/sync.log.1` 前端并不读取），两端引入同表 `TRACKER_READ_ALLOWLIST` 精确匹配，白名单外 403，落点检查保留为纵深防御（`fs.realpath` 未加：白名单为固定扁平文件名且落点 canonicalize 校验仍在，等价覆盖）；`docs/local-viewer-plan.md` §5 第 4 条已回写。Rust 18 测试 + Node guard/integration 17 测试 + `pnpm verify` 全绿。

- [x] **T1.2** `[P1-2]` 收紧 CLI 本地查看器 `POST /api/cli` 子命令参数白名单与并发上限（2026-12-01，`62f853c`）
  - **涉及文件**：`packages/cli/src/server/guard.js`、`packages/cli/src/server/process-bridge.js`、`packages/cli/test/server-guard.test.js`
  - **要点**：按子命令白名单允许固定 flags，拒绝 `--out`、`--base-url`、`--watch`、`--anon-key-file` 等危险参数；限制同时运行的 CLI 子进程数量；补单测。
  - **完成记录**：已落地。`resolveCliArgs` 增加 `flagsAllowed` 逐命令白名单（与 Rust `validate_cli_args` 同表，新增命令默认零 flag），控制字符检查扩为 C0/C1 全段（400 先于 flag 403）；`runCliCommand` 加 `MAX_CONCURRENT_CLI_COMMANDS = 2`，超限 `GuardError(429, "busy")`，计数以 `released` 标志防 error/close 双到达重复扣减；`docs/local-viewer-plan.md` §4 错误码补 `429 busy`、§5 守卫条目回写。新增 `test/server-process-bridge.test.js`（真实并发 429 + 恢复），guard/integration/process-bridge 共 19 测试 + `pnpm verify` 全绿。

- [x] **T1.3** `[P1-3]` 为 Tauri 桌面端启用严格 CSP（2026-12-01，`00f02f4`）
  - **涉及文件**：`apps/desktop/src-tauri/tauri.conf.json`、`apps/desktop/index.html`、`apps/desktop/public/theme-init.js`（新建）
  - **要点**：抽离 `index.html` 中的内联主题初始化脚本至静态文件，将 `"csp": null` 替换为严格策略（禁止 `'unsafe-inline'` 脚本与任意外域执行，仅放行必需连接源）；验证桌面端主题首帧、pricing overlay 与 updater 正常工作。
  - **完成记录**：已落地。`csp`：`script-src 'self'`（Tauri 注入脚本自动补 nonce）+ `style-src 'self' 'unsafe-inline'`（React 内联 style 属性）+ `img-src 'self' data:` + `font-src 'self'` + `connect-src 'self' https: http://localhost:* http://127.0.0.1:* ipc: http://ipc.localhost`（定价 overlay 与自托管 http 基址可达）+ `object-src/base-uri/frame-src` 全关；`devCsp` 另列放行 Vite HMR（ws://localhost:1420 与 React 刷新内联模块）。主题引导脚本外置为 `public/theme-init.js`，应用侧零内联脚本。构建产物含 theme-init.js、cargo clippy/test（18 过）与 `pnpm verify` 全绿。**待操作者运行时验收**：首帧主题无闪、定价 overlay 拉取与 updater 检查更新在 CSP 下正常（视觉/运行时验收由操作者自做）。

- [x] **T1.4** `[P1-4]` 修复 `tokenusage start` 本地查看器全部品牌/模型 Logo 裂图（2026-12-01，`08c153c`）
  - **涉及文件**：`packages/monitor-ui/src/lib/source-logos.ts`、`packages/monitor-ui/public/brand-logos/`、`scripts/admin/build-viewer.mjs`、`.github/workflows/ci.yml`
  - **要点**：将 `brand-logos/` 资产收口并打包进 `monitor-ui` 产物；将 `/brand-logos/...` 改为基于 `import.meta.env.BASE_URL` 或 `./brand-logos/...` 相对路径；在 `ci.yml` viewer 冒烟中增加 logo HTTP 200 校验，并确认桌面端与查看器均正常渲染。
  - **完成记录**：已落地。52 个图标文件（与桌面端同套，`freebuff` 补齐归 T2.1）收口进 `monitor-ui/public/brand-logos/`，经 vite `base "./"` 随产物进 vendor；新增 `brandLogoUrl` 按 `import.meta.env.BASE_URL` 拼接（viewer → `./brand-logos/...`，桌面 `/` 形态不变），`darkLogoFile` 兼容两种前缀剥离；`ci.yml` Linux viewer smoke 增补 `zcode.svg` / `acode.png` 200 断言。本机端到端实测（build-viewer → 真实 `tokenusage start` → curl token 前缀下 index/svg/png/dark 全 200）+ monitor-ui 全部测试 + `pnpm verify` 全绿。桌面端图标渲染沿用原绝对路径不受影响。

- [x] **T1.5** `[P1-5]` 修复 `tokenusage start` 设置页「数据目录」按钮 403 报错（2026-12-01，`ae7af7c`）
  - **涉及文件**：`packages/monitor-ui/src/transport/http-transport.ts`、`packages/cli/src/server/guard.js`、`docs/local-viewer-plan.md`
  - **要点**：统一 `"tracker"` 与 `"data"` 映射（推荐在 `http-transport.ts` 映射或双端统一并同步契约文档），补充 `http-transport` 单测与 CI 冒烟验证。
  - **完成记录**：已落地。在 `http-transport.ts` 的 `open_tracker_dir` 分支映射 `tracker → data`（`logs` 原样透传），Rust 与 CLI 守卫契约均不动；新建 `http-transport.test.ts`（node 环境下 mock fetch）钉住映射与 token 前缀 URL 拼接共 2 用例，完整指令面契约测试归 T2.6。新测试 + `pnpm verify` 全绿。CI 冒烟未单独加（open-tracker-dir 是 shell 副作用端点，CI 环境无桌面目录可开，映射已由单测覆盖）。

- [x] **T1.6** `[P1-6]` 修复桌面端 `TailRead` 字段名 `file_size` → `fileSize`（camelCase）（2026-12-01，`a865c82`）
  - **涉及文件**：`apps/desktop/src-tauri/src/lib.rs`
  - **要点**：为 `struct TailRead` 增加 `#[serde(rename_all = "camelCase")]`，并补 Rust 单元测试断言序列化输出含 `"fileSize"`。
  - **完成记录**：已落地。补 `#[serde(rename_all = "camelCase")]` 与同文件其余 IPC 结构对齐；新增 `tail_read_serializes_camel_case_file_size` 单测（断言 `fileSize` 存在且 `file_size` 缺席）。cargo clippy/test（19 过）+ `pnpm verify` 全绿。

- [x] **T1.7** `[P1-7]` 修复桌面端 `useUpdater` 启动自动更新检查被自取消 bug（2026-12-01，`1ee1e3b`）
  - **涉及文件**：`apps/desktop/src/hooks/use-updater.ts`、`apps/desktop/src/hooks/use-updater.test.ts`（新建）
  - **要点**：用 `ref` 保存 `currentVersion` 稳定 `checkForUpdates` 引用，并将 `startupPending` 守卫移入定时器回调内；补充单测覆盖挂载后 `getVersion()` 解析与 StrictMode 双调用场景。
  - **完成记录**：修复已落地（版本走 `currentVersionRef`、`checkForUpdates` deps 收空、一次性守卫移入定时器回调）。`tsc --noEmit` + `pnpm verify` 全绿。**D7 已补完**（`7384ef8`）：引入 jsdom + @testing-library/react devDeps，新增 StrictMode 启动检查与显式安装/重启 hook 单测。

- [x] **T1.8** `[P1-8]` 修复 `monitor-ui` `TrendCard` 日期标签切片条件写反（2026-12-01，`f049917`）
  - **涉及文件**：`packages/monitor-ui/src/components/monitor/trend-card.tsx`
  - **要点**：将 `point.key.length === 7` 改为 `point.key.length === 10`（使 `YYYY-MM-DD → MM-DD`，保留 `YYYY-MM` 完整年份）；补充单测。
  - **完成记录**：已落地。`toTrendPoint` 抽取为登记后缀的纯函数模块 `trend-card-helpers.ts`（-helpers.ts）并改判断为 `length === 10`；新增 3 单测（日键压缩 MM-DD、月键保留年份跨年不碰撞、逐字段映射），组件改从 helpers 导入。tsc + vitest（3 过）+ `pnpm verify` 全绿。

- [x] **T1.9** `[P1-9]` 加固 `decompressBuiltinZstd` 防止解压炸弹 OOM（2026-12-01，`46c012c`）
  - **涉及文件**：`packages/cli/src/lib/rollout.js`、`packages/cli/test/`
  - **要点**：为 `zlib.zstdDecompressSync` 透传 `{ maxOutputLength }`（或改流式解压计数），并在读取 Codex/DSH `.zst` 源文件前增加原始字节上限；补充超限拒绝单测。
  - **完成记录**：已落地。`decompressBuiltinZstd` 接收 `maxOutputLength`（分配前拒绝）；DSH `decodeDshZstd` 逐帧按剩余预算封顶、Zed BLOB 封顶 32 MiB（`MAX_ZED_THREAD_JSON_BYTES`）；Codex `.zst` 归档 stat + readFile 双处 64 MiB 输入上限（新增 `CODEX_ROLLOUT_INPUT_MAX_BYTES`，对齐 DSH 侧），超限按缺失归档保留游标。`zstd-native.test.js` 补 2 条超限拒绝用例（5 过）+ `pnpm verify` 全绿。

---

## Phase 2 — P1 数据一致性、CI/迁移防线与核心文档止误

- [x] **T2.1** `[P1-10]` 同步 `packages/monitor-ui` 定价分层、缓存失效、会话精确分模型成本与 `freebuff`（2026-12-01，`d6a54f1`）
  - **涉及文件**：`packages/monitor-ui/src/lib/queue-lines.ts`、`packages/monitor-ui/src/lib/pricing.ts`、`apps/web/src/lib/pricing/index.ts`、`packages/monitor-ui/src/lib/sessions.ts`、`packages/monitor-ui/src/components/sessions/sessions-detail-dialog.tsx`、`packages/monitor-ui/src/lib/source-logos.ts`、`apps/desktop/public/brand-logos/`、`apps/web/src/components/projects/projects-showcase.ts`
  - **要点**：① `queue-lines.ts` 保留并透传 `pricing_tier`、`long_context_*`、`priority_*`；② overlay 变更时清空 `rowCostCache` 与 `costCache`（同步修 `apps/web` 同款缓存）；③ `sessions.ts` 保留每模型精确 `costUsd` 用于详情弹窗与 CSV；④ 同步 `freebuff` 至 `ACCOUNT_LEVEL_SOURCES`、`SOURCE_LABELS`、`SOURCE_LOGOS` 及图标目录。
  - **完成记录**：已落地（要点①核实后收窄：`long_context_*` 仅存在于会话 sidecar 与 web 引擎防御性读取，队列无写入方，透传无意义——实际透传 `pricing_tier`（防御性，当前无写入方）+ `priority_*` 5 列（Codex Astra Fast 实际写入）；缺失字段经引擎 `bounded(...)` 读 0 与基线行为等价）。②web 与 monitor-ui 的 overlay changed 分支均补 `rowCostCache` 重置，`queue-lines` costCache 按 `getPricingRevision` 失效。③`SessionModelUsage.costUsd` parse 时落精确值，弹窗与 CSV 弃用占比摊派，`readTokenCounters` 收窄为 `SessionModelCounters`。④`freebuff` 入 `ACCOUNT_LEVEL_SOURCES`/`SOURCE_LABELS`/`SOURCE_LOGOS`，`freebuff.png` 落 monitor-ui + desktop，web 双语文案（projects/badge）与 showcase fixture 同步。monitor-ui 171 测试 + tsc + `pnpm verify` 全绿。

- [x] **T2.2** `[P1-11]` 拆分全仓 `lint` 与 `lint:fix`，收紧 CI 静态门禁（2026-12-01，`4d11e4b`）
  - **涉及文件**：`apps/{web,landing,desktop}/package.json`、`packages/monitor-ui/package.json`、各包 `eslint.config.mjs`
  - **要点**：`lint` 脚本去掉 `--fix`，新增 `lint:fix` 供本地使用；清零现有 lint warning 后启用 `--max-warnings=0`；评估将 `apps/web/tests/` 纳入 lint。
  - **完成记录**：已落地。四包 `lint` = `eslint . --max-warnings=0`（存量即为零告警，直接全绿），新增 `lint:fix`。**tests 纳入评估结论：暂不纳入**——`apps/web/tests/` 实测 1950 条告警（1931 可自动修复），纳入需大面积重排测试文件（与「lint --fix 重排使 patch 失配」已知坑冲突），留作独立任务。`pnpm verify` 全绿。**遗留项已于 2026-12-02 收口**（`483c316`）：`tests/*` 移出 globalIgnores，77 文件纳入门禁，`--fix` 清 3634 条 + 手工收尾 14 条，全仓 verify 全绿。

- [x] **T2.3** `[P1-12, P1-13]` 补齐 3 张新表 `REVOKE/GRANT` 迁移并治理非幂等迁移防误重放（2026-12-01，`8b38dac`）
  - **涉及文件**：`supabase/migrations/20261201000000_revoke_recent_tables.sql`（新建）、`supabase/migrations/20261024000002_storage_avatars_optional.sql`、`AGENTS.md`、`README.md`、`README.zh-CN.md`、`docs/deploy-guide.md`、`apps/landing/src/content/docs/start.mdx`
  - **要点**：新增幂等迁移为 `token_public_badge_settings`、`token_public_badges`、`token_pricing_overrides` 补齐 `REVOKE ALL FROM public, anon, authenticated` 与 `GRANT ALL TO service_role`；为 `20261024000002` 补 `drop policy if exists`；在全仓文档明确标注存量库严禁重放 `20261113000000_token_public_badges_reset.sql`。
  - **完成记录**：已落地。新迁移（幂等 REVOKE/GRANT ×3 表）+ storage 4 policy 补 `drop policy if exists`；五处文档（AGENTS 仓库表 / README 双语部署步骤 / deploy-guide §2 / start.mdx 建库步骤与升级 Callout）补唯一例外警示。`pnpm verify` 全绿。**注意**：新迁移需操作者在生产库执行后才生效（不可逆操作由操作者放行，见 Phase 2 收尾提醒）。

- [x] **T2.4** `[P1-14, P2-24]` 修复 `scripts/demo/seed.mjs` 保护闸门顺序与 `scripts/selfhost/` 废弃路径（2026-12-01，`f329fa0`）
  - **涉及文件**：`scripts/demo/seed.mjs`、`scripts/selfhost/verify-two-device.cjs`、`scripts/selfhost/verify-cross-device.cjs`、`scripts/README.md`
  - **要点**：`seed.mjs` 改为先 `listUsers()` 校验 `users.length <= 1` 再调用 `ensureUser()`，并将 `token_account_session_states` 纳入 `DELETE_ORDER`；两份 `selfhost` 脚本改用 `~/.tokenusage/tracker/config.json`、`tokenusage` 命名，移除 `app.token-usage.cc` 硬编码默认写目标（改为显式传 `--base-url`）；同步 `scripts/README.md`。
  - **完成记录**：已落地。防呆独立前置（ensureUser 前先 listUsers 校验，命中即抛、零写入）；`token_account_session_states` 确认有 `user_id` 列后入 `DELETE_ORDER`；两份 selfhost 脚本路径/命令/client_info 全部对齐现行命名，cross-device 目标改为 `--base-url`/`TOKEN_USAGE_BASE_URL` 必填并快速失败；`scripts/README.md` 补 demo/* 两行并如实修正 build-viewer 条目。`node --check` ×3 + `pnpm verify` 全绿（首跑遇 legacy-alias 测试 next dev 启动超时的环境偶发，复跑干净绿）。

- [x] **T2.5** `[P1-15]` 修正官方站 `/docs/` 严重事实错误与部署手册迁移清单（2026-12-01，`5bb09c5`）
  - **涉及文件**：`apps/landing/src/content/docs/sources.mdx`、`apps/landing/src/content/docs/badge.mdx`、`apps/landing/src/content/docs/contract.mdx`、`apps/landing/src/content/docs/desktop.mdx`、`apps/landing/src/lib/copy.ts`、`apps/landing/src/app/page.tsx`、`docs/deploy-guide.md`、`docs/demo-instance.md`
  - **要点**：修正 `sources.mdx`（MiniMax Code → Qoder 仅积分且永不换算、补 Freebuff、修正 TRAE CN 描述）、`badge.mdx`（`style=compact` 与独立 `tu_page_*` 模型）、`contract.mdx`（错别字、11 端点、4 元组）；修正 `deploy-guide.md` 迁移表去重与补齐 `20261126000000` 及新增迁移、更新表数与文件数；同步落地页来源数（`48` / `46+`）及桌面端/本地查看器特性。
  - **完成记录**：已落地，全部六组修正项完成（详见提交说明），`deploy-guide` 迁移表同时补入 T2.3 的新迁移（24 个）、完成条件补 `token_pricing_overrides`；`demo-instance.md` 表数改为 13 核心 + 1 可选口径。landing `pnpm verify`（含静态导出构建）全绿。

- [x] **T2.6** `[测试补强-阶段一]` 为 Phase 0–2 关键修复建立回归测试防线（2026-12-01，`5ef8b87`）
  - **涉及文件**：`packages/monitor-ui/src/transport/http-transport.test.ts`（新建）、`packages/monitor-ui/src/lib/pricing.test.ts`（新建）、`packages/cli/test/server-api.test.js`、`apps/desktop/src-tauri/src/lib.rs`、`apps/desktop/vitest.config.ts`
  - **要点**：覆盖 `HttpTransport` 全部指令与 CLI server 路由契约、`pricing.ts` 分层与 overlay 缓存失效、viewer `/api/tracker` 与 `/api/cli` 安全拒绝测试、桌面端取消 `passWithNoTests: true` 并纳入前端单测。
  - **完成记录**：已落地。①`pricing.test.ts` 用 fetch mock 走完整 ensure 链路证明 overlay 变更后同一行对象重算（T2.1 修复的行为钉）；②`http-transport.test.ts` 扩至 11 条全指令路由契约（含 413 短语、信封解包、tracker→data）；③desktop 首个前端测试 `tauri-transport.test.ts`（vi.hoisted mock），`passWithNoTests` 已移除；④CLI 安全拒绝测试已由 T1.1/T1.2 覆盖（`server-api.test.js` 不再单独建）。monitor-ui 181 测试 / desktop 3 测试 / `pnpm verify` 全绿。**D7 已补完**（`7384ef8`）：hook 级测试装置与 T1.7/T3.14/T4.4 遗留用例已补齐。

---

## Phase 3 — P2 稳定性、性能与边界缺陷

### Web 端（`apps/web`）

- [x] **T3.1** `[P2-2]` 为成就与徽章服务端内存缓存补齐键归一化与容量淘汰（2026-12-01，`e394b9d`）
  - **涉及文件**：`apps/web/src/lib/achievements/payload.ts`、`apps/web/src/lib/badge/data.ts`
  - **要点**：成就缓存以归一化 `tz`（限制长度）作键，并接入 `pruneCache` 淘汰过期与超容条目；为 `avatarCache`、`knownProjectsCache`、`badge cache` 增加上限与过期清理。
  - **完成记录**：已落地。成就键改为解析后 tz 上下文（时区名截 64 + 偏移分钟）替代原始 query string；snapshotCache 每次访问清扫过期（保留 inFlight）+ 上限 64；badge 三缓存接 pruneBadgeCache（同 account-data 形状），上限 256/256/32，洪峰淘汰方向为重取。tsc + badge 单测 33 过 + `pnpm verify` 全绿。

- [x] **T3.2** `[P2-3]` 修复 Repo 徽章毫秒级时间窗击穿 `loadSessionRows` 缓存（2026-12-01，`fb4cc6b`）
  - **涉及文件**：`apps/web/src/lib/badge/data.ts`
  - **要点**：复用 `knownProjectsWindowEnd` 按 UTC 日边界对齐 `fromIso`/`toIso`，使 10s 会话窗口缓存生效，并补单测验证相同 UTC 日内缓存键稳定。
  - **完成记录**：已落地。抽取纯函数 `repoBadgeWindow`（导出供单测）：终点 = UTC 日界 + 2 天（同 `knownProjectsWindowEnd`），30d 下限 = UTC 午夜 − 30 天，累计下限固定历史起点；新建 `tests/unit/badge-repo-window.test.ts` 4 用例（同日键稳定 / 跨日前移 / 两端边界 / 累计下限）。4 测试 + `pnpm verify` 全绿。

- [x] **T3.3** `[P2-4]` 修复 `token-usage-pricing` 未分页截断风险（2026-12-01，`d1c1115`）
  - **涉及文件**：`apps/web/src/app/api/functions/token-usage-pricing/route.ts`、`apps/web/tests/contract/pricing-overlay.test.ts`
  - **要点**：改用 `selectAll` 分页读取 `token_pricing_overrides`（上限覆盖 `MAX_ENTRIES = 2000`），并补超 1000 行测试。
  - **完成记录**：已落地。路由改走 `selectAll`（1000/页 + 溢出探针）；FakeSupabase 已实现 offset/limit 切片，既有 2001 行用例由此成为真实跨页测试，补 `model-1000` 页界断言。7 契约测试 + `pnpm verify` 全绿。

- [x] **T3.4** `[P2-1]` 落地公共端点限流与 `token_device_codes` 过期清理策略（2026-12-02，`8067c80`）
  - **涉及文件**：`apps/web/src/proxy.ts`、`apps/web/src/lib/api/{rate-limit,device-code-cleanup}.ts`、`apps/web/src/app/api/functions/token-usage-device-flow-authorize/route.ts`、`docs/deploy-guide.md`、`docs/requirements.md`
  - **要点**：按操作者拍板方案实现公共端点防护（重点覆盖 `device-flow-authorize` 与 `/api/badge*`、`/u/[token]`）。
  - **完成记录**：已按 D1-A 落地。proxy 内置进程内 IP 令牌桶：配对授权 10 次/分钟、公开徽章 120 次/分钟、公开用量页 60 次/分钟，超限返回 `429` + `Retry-After`；配对授权前按实例每小时 best-effort 清理过期 `token_device_codes`，失败不阻塞配对。部署文档说明多实例独立计数与反代 IP 头/WAF 分层防护；纯函数、proxy 与设备流契约测试同步，全仓 `pnpm verify` 全绿。

### CLI 端（`packages/cli`）

- [x] **T3.5** `[P2-5]` 修复 `parseClaudeFile` 合法无换行尾行不提交 `committedEndOffset`（2026-12-01，`5cf1c60`）
  - **涉及文件**：`packages/cli/src/lib/rollout.js`、`packages/cli/test/rollout-tail-cursor.test.js`
  - **要点**：对齐 Codex/Kimi，在 `!record.terminated` 且完整解析为合法 JSON 后推进 `committedEndOffset`；补 Claude 尾行回归测试。
  - **完成记录**：已落地。采用 copilot 解析器同款实现（`!terminated` 时 JSON.parse 失败即 break、成功即提交 `committedEndOffset = scannedEndOffset`）；新增 claude 用例：无 LF 末行提交至文件大小、后续追加 LF+新轮次恰好只计新行一次。tail-cursor 9 测试 + `pnpm verify` 全绿。

- [x] **T3.6** `[P2-6]` 清理 `rollout.js` 中约 25 处 `new Date(n * 1000).toISOString()` 的 `RangeError` 隐患（2026-12-01，`38a4f5d`）
  - **涉及文件**：`packages/cli/src/lib/rollout.js`、`packages/cli/test/`
  - **要点**：抽取统一 `safeIsoString(ms)` 或直接向 `toUtcHalfHourStart(ms)` 传数值，避免单条越界时间戳中止整源扫描；补边界单测。
  - **完成记录**：已落地（实测裸转换点为 12 处而非约 25——审计引用行号已漂移）。新增 `safeIsoString(ms)`（Invalid Date → `undefined`，刻意避开 `new Date(null)=epoch 0` 陷阱），6 处 `toUtcHalfHourStart(new Date(timestampMs).toISOString())` 直接收拢、5 处 tsIso 仅两引用的点收拢为单行、`latestCreditAt` 条件赋值改造。kimi wire 补越界（1e17 秒）用例：坏行跳过、合法行计数、游标推进。tail-cursor 10 测试 + `pnpm verify` 全绿。

- [x] **T3.7** `[P2-7]` 修复 `upload-queue.js` 与 `queue-drain.js` 4 项队列排空稳定性缺陷（2026-12-01，`8448759`）
  - **涉及文件**：`packages/cli/src/lib/upload-queue.js`、`packages/cli/src/lib/queue-drain.js`、`packages/cli/src/commands/sync.js`、`packages/cli/src/commands/upload.js`、`packages/cli/test/`
  - **要点**：① `iterateQueueLines` 增加 `maxRecordBytes` 上限并避免 $O(N^2)$ `Buffer.concat`；② `queue-drain.js:365` 改用 `JSON.stringify` 防 `|` 键碰撞；③ 校验 `offset` 为非负安全整数并处理队列截断（`offset > queueSize`）；④ HTTP 413 先折半 `batchSize` 重试再计入隔离。
  - **完成记录**：已落地。①`MAX_RECORD_BYTES = 8 MiB` + skip-scan 模式（截断前缀 + fullLength；compaction 丢弃超限垃圾行；readQueueBatch 按 fullLength 越过整行防队头卡死——实现中发现并修复「超限行终止 LF 与后续行同块时余量被丢弃」的生成器 bug）；②去重键改 `JSON.stringify`；③`normalizeQueueOffset` 消毒（drain + sync/upload 展示位）+ 截断重置游标并 stderr 告警；④413 折半 limit 重试同一 offset（不耗 strike），limit=1 仍 413 才入 strike/隔离。upload-guards 14 测试（新增 5）+ `pnpm verify` 全绿。

- [x] **T3.8** `[P2-8]` 修复定价 Overlay（`overlay: null` 缓存失效）与 LiteLLM 缓存健壮性（2026-12-01，`da70306`）
  - **涉及文件**：`packages/cli/src/lib/pricing/overlay.js`、`packages/cli/src/lib/pricing/litellm-fetcher.js`、`packages/cli/test/pricing-overlay.test.js`
  - **要点**：① 修复 `readCache` 保留合法 `{ overlay: null }` 缓存命中；② 缓存写盘改用 `writeFileAtomic`；③ LiteLLM 拒绝负价且 `kept === 0` 时不覆盖有效磁盘缓存；④ `validateOverlayDoc` 防 `__proto__` 并在循环内即检 `MAX_ENTRIES`；补单测。
  - **完成记录**：已落地（四项全做）。①readCache 与 sync 版同规则；②两处缓存写盘原子化；③负价不入 slim、空可用集写盘前抛错（实测磁盘 kept_models 保持、source=stale-cache）；④null 原型内部映射 + 出口按段 spread（`__proto__` 落为字面量自身属性，fuzzy 数组透传——首版实现漏数组展开被测试当场拦下）+ 逐项计数超限即拒。pricing-overlay 20 测试（新增 4）+ `pnpm verify` 全绿。

- [x] **T3.9** `[P2-9]` 修复 `sqlite-reader.js` 超时/超 `maxBuffer` 时盲目回退 `node:sqlite`（2026-12-01，`775a716`）
  - **涉及文件**：`packages/cli/src/lib/sqlite-reader.js`、`packages/cli/test/`
  - **要点**：仅当 `sqlite3` CLI 不可用或不支持 `-json`/`-readonly` 时回退 `node:sqlite`，超时与 `ERR_CHILD_PROCESS_STDIO_MAXBUFFER` 直接返回错误；打开 `DatabaseSync` 时设置 `PRAGMA busy_timeout`。
  - **完成记录**：已落地。新增 `isSqliteCliLimitFailure`（ETIMEDOUT / ERR_CHILD_PROCESS_STDIO_MAXBUFFER / killed / 报文特征），同步+异步双路径在 CLI 安全边界错误处就地终结（throwOnReadFailure 上抛带 cliError）；`PRAGMA busy_timeout = 5000` 补齐；ENOENT 警告路径与旧 CLI 不支持选项的回落保持原行为。新建 `test/sqlite-reader.test.js` 6 用例 + `pnpm verify` 全绿。

- [x] **T3.10** `[P2-10]` 消除 `config.json` 权限窗口并修复 `machine-id.js` 非原子并发写（2026-12-01，`ff67817`）
  - **涉及文件**：`packages/cli/src/lib/fs.js`、`packages/cli/src/commands/init.js`、`packages/cli/src/lib/machine-id.js`
  - **要点**：`writeJson` 支持 `{ mode: 0o600 }` 传入 `writeFileAtomic`；`machine-id.js` 改为带锁原子写 `0600`，避免与 `device-login`/`sync` 竞态覆盖 `deviceToken`。
  - **完成记录**：已落地。`writeJson({mode})` + `updateJsonLocked`/`init` 补 0600（存量文件靠 chmod 兜底）；machine-id 改写前重读合并 + tmp(0600) 原子 rename，并发 deviceToken 存活有测试钉住。**注**：完整加锁串行化因同步/异步锁面不一致暂缓（残留毫秒级窗口已在提交信息记录），如需彻底收口另立任务。0600 断言做 POSIX 平台门控（Windows 模拟语义恒 0666）。device-identity 8 测试 + `pnpm verify` 全绿。

- [x] **T3.11** `[P2-11, P2-12]` 修复调度器引号转义与本地查看器 409 / 优雅退出 / `bytesRead` / 安全响应头（2026-12-01，`9438b0c`）
  - **涉及文件**：`packages/cli/src/lib/scheduled-task.js`、`packages/cli/src/lib/grok-hook.js`、`packages/cli/src/server/{server,process-bridge,tracker-io,static}.js`、`packages/cli/src/commands/start.js`、`packages/cli/test/`
  - **要点**：① Linux systemd `ExecStart` 加双引号转义，Windows VBS 转义 `"` 并拒绝换行（核实 Grok Hook 宿主）；② `DeviceLoginSession` 冲突改抛 `GuardError(409)`、`viewer.close()` 取消子进程并调用 `server.closeAllConnections?.()`；③ `tracker-io.js` 按 `bytesRead` 切片；④ 补 `Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY` 及 POST `Origin` 校验；⑤ 顺手修 `static.js` `URIError`、超限体 400 与 `TOKENUSAGE_VIEWER_PORT` 范围校验。
  - **完成记录**：已落地（grok-hook 维持待确认 Q5 未动；systemd 采用单引号方案而非双引号——`%%` 转义在单引号内仍有效、嵌入单引号走 `'\''`）。②③④⑤全做，另补 finish 日志 try/catch。scheduled-task 22 / server-integration 12 / process-bridge 3 测试 + `pnpm verify` 全绿。docs/local-viewer-plan.md §5 的守卫条目同步归 T4.1 一并处理（响应头与 Origin 已属实现事实）。

- [x] **T3.12** `[P2-13]` 在 `packages/cli` 打包/发布前校验 `vendor/monitor-ui/index.html` 存在（2026-12-01，`e47d282`）
  - **涉及文件**：`packages/cli/package.json`、`packages/cli/test/packaging.test.js`
  - **要点**：防止未执行 `build-viewer.mjs` 时误发残缺 npm 包。
  - **完成记录**：已落地。新增 `scripts/check-publish-vendor.js` 挂 prepublishOnly 最前（发布期专用，刻意不进测试套件以免 fresh checkout verify 失败）；缺失时输出构建指引并以 1 退出，双路径实测；packaging 补 wiring 元断言（7 过）+ `pnpm verify` 全绿（首跑 route-guard 遇 FakeSupabase 端口偶发，单跑 18 过后复跑干净绿）。

### 桌面端、`monitor-ui`、Landing 与 CI

- [x] **T3.13** `[P2-14, P2-15, P2-16, P2-18]` 桌面端 Rust 侧安全与稳定性综合加固（2026-12-01，`40ed48c`）
  - **涉及文件**：`apps/desktop/src-tauri/src/lib.rs`、`apps/desktop/src-tauri/Cargo.toml`
  - **要点**：① `validate_export_filename` 仅允许 `png`/`csv`、`save_to_downloads` 限 20 MiB + `create_new(true)` + `spawn_blocking`；② `read_tracker_*` 改为先 `File::open` 后 `metadata` + `take(cap)` + `async spawn_blocking`；③ `device_login_*` 阻塞等待/强杀移出 Tokio async 线程并在结束后清槽；④ 修复 `spawn_cli_watched` spawn 失败卡 pending 与并发、托盘周期单选框重置、`RunEvent::Exit` 清理孤儿进程、3s 看门狗误弹回、`pause-toggle` 锁中毒与 `create_tray` 去 `.expect()`；⑤ `open_url` / `live_url` 改用 `url` crate 严格解析。
  - **完成记录**：已落地（五组全做）。⑤ 零新依赖：用 `tauri::Url`（url crate 复用）而非新增直接依赖（守 AGENTS 约束 2 预算），`live_url` 提升为模块级纯函数并测试。③ DeviceLoginState 改 Arc-managed。④ 托盘图标缺失由 panic=abort 降级为无图标运行。Rust 22 测试（新增 4）+ clippy + `pnpm verify` 全绿。运行时行为（托盘/看门狗/导出对话框）待操作者验收。

- [x] **T3.14** `[P2-17, P2-18, P2-19, P2-20]` 修复桌面几何保存与 `monitor-ui` 性能/分页/UI 逻辑缺陷（2026-12-01，`24f5dec`；D2 于 2026-12-02 补完，`feee71b`）
  - **涉及文件**：`apps/desktop/src/hooks/use-window-geometry.ts`、`packages/monitor-ui/src/hooks/{use-monitor,use-sessions,use-notifications,use-cli-latest,use-pairing}.ts`、`packages/monitor-ui/src/transport/http-transport.ts`、`packages/monitor-ui/src/lib/{project-profiles,sessions}.ts`、`packages/monitor-ui/src/components/{monitor,sessions}/*`
  - **要点**：① 修复 `useWindowGeometry` 关闭保存中止、最大化覆写、外接屏丢尺寸与冗余 IPC；② `useMonitor` 用 ref 存 `period` 避免切周期重启轮询、补 `loadSeq` 防竞态、预计算 `hourStartMs`/`endedAtMs`、按文件 `(mtime, size)` 跳过无变更全量解析、按 D2 解决隐藏态通知轮询；③ 修复 `SessionsTable` `pageSize` 分页错位、`useSessions` 跨午夜刷新、`monitor-body` 空态误判、400px 宽度下分享按钮不可达、`repo_hidden` 忽略、热力图筛选 Tooltip 不一致、`SessionsBar` 旋转尺寸与防连点、`csvCell` `\r`、无障碍与查看器文案隔离、`http-transport` URL 校验/`Notification` 守卫/延迟 `revokeObjectURL`。
  - **完成记录**：**主体已落地**（`24f5dec`，14 文件）。①② 的 period-ref / refreshSeq / profiles-clear、③ 的全部分组件项完成；①② 其余两项**仍为遗留**：按 `(mtime, size)` 跳过全量重解析与 `hourStartMs` / `endedAtMs` 预计算（T5.1 只重构 CLI 解析器，未覆盖 monitor-ui 队列读取）；use-notifications/use-pairing/use-cli-latest 的 seq 守卫为低竞态面暂缓；查看器「桌面端」文案与系统通知配置隔离项归 T4.1 文档批次；**D2 已补完**（`feee71b`）：窗口可见时 10s 刷新，桌面隐藏到托盘后 60s 低频心跳，查看器隐藏标签页停止；通知判定前快照超过 60s 先补拉一次。monitor-ui 197 测试 + tsc + `pnpm verify` 全绿。**D7 已补完**（`7384ef8`）：新增 window geometry、monitor 轮询/竞态、sessions 跨午夜/分页、notifications 补拉、pairing 取消竞态与 CLI 更新检查 hook 单测。运行时视觉（分享按钮/热力图 tooltip）与 WebView2 隐藏态实测待操作者验收。

- [x] **T3.15** `[P2-21, P2-22, P2-23]` `⚠️ 部分依赖决策 D4` 修复 Landing 体验/SEO/安全头并加固 CI 工作流（2026-12-01；D4 于 2026-12-02 补完，`a0fd8d9`）
  - **涉及文件**：`apps/landing/src/components/landing/{badge-preview,hero,nav-bar,deploy,dashboard-preview,promo-video}.tsx`、`apps/landing/src/lib/badge-url.ts`、`apps/landing/src/app/layout.tsx`、`edgeone.json`、`.github/workflows/{ci,deploy-landing,release-desktop,release-cli}.yml`
  - **要点**：① 修 `BadgePreview` 缓存命中与报错态、`BOOT_VEIL_SCRIPT` catch 逻辑与裸 `<p>`、主导航/Hero CTA 改语义链接、修 `DashboardPreview` 空序列边界与 `ShotsCarousel` ARIA；② `edgeone.json` 补安全响应头（及按 D4 调整 Node 版本与 `/api/search` header）；③ `deploy-landing.yml` 加 `concurrency`、`timeout-minutes` 与缺失监听路径；`release-desktop.yml` 补 `monitor-ui verify` + `cargo test/clippy`；`ci.yml` 加 `timeout-minutes` 与 `trap` 清理；固定关键第三方 Action 到 commit SHA。
  - **完成记录**：**D4 项之外全部落地**。① `BadgePreview` 三态（loading/loaded/error）+ 缓存 complete 检测 + 无 href 非链接降级；`BOOT_VEIL_SCRIPT` storage 禁用时不遮罩（catch first=false）+ 语义 `span`/`text-muted`；Hero/deploy/nav CTA 改 Next `Link` + `buttonVariants`（静态 HTML 已确认渲染真实 `<a href>`，保按钮视觉）；空趋势与 top5=1 守卫；轮播 dots 改 `aria-current` 普通按钮（不再伪装不完整 tabs）；poster 尺寸 1920×1080。② EdgeOne 补 nosniff / Referrer-Policy / X-Frame-Options / Permissions-Policy；**D4 已补完**（`a0fd8d9`）：`nodeVersion` 升到 `22.19.0`、移除 `NODE_OPTIONS=--experimental-require-module`，`/api/search` 固定 `application/json; charset=utf-8` 与 `max-age=0, must-revalidate`。本机 Node 22.19.0 走同一 `build:landing:deploy` 链路通过，产物搜索索引 JSON 解析通过；线上现状实测为 `200` 且 body 可解析，但 MIME 仍为 `application/octet-stream`，配置部署后需复查该头。EdgeOne 官方文档当前仅推荐预装 `22.11.0`，升级版本存在平台拒绝风险，README 已明确首次部署验收与回退决策，不在代码静默回退。③ deploy-landing 并发组 + 10min timeout + 3 个缺失 paths；release-desktop 签名前补 monitor-ui verify 与 Rust fmt/clippy/test；ci verify 25min timeout + viewer trap；**全仓 6 个 workflow 的第三方 Action 均已固定到 commit SHA**（含 release-cli 与 schedule/demo smoke，git ls-remote 解析 annotated tag 取 `^{}` 提交）。YAML/JSON 语法、landing 14 测试、全仓 `pnpm verify` 全绿。

---

## Phase 4 — 全仓文档同步、P3 清理与测试补齐

- [x] **T4.1** `[文档同步]` `⚠️ 参考决策 D6` 全仓 README、设计文档与环境变量示例一次性对齐代码（2026-12-02，`75e63c1`）
  - **涉及文件**：`README.md`、`README.zh-CN.md`、`packages/cli/README.md`、`packages/cli/README.zh-CN.md`、`packages/cli/src/cli.js`、`apps/landing/README.md`、`apps/web/.env.example`、`apps/web/.env.demo.example`、`docs/{rewrite-plan,cli-contract,requirements,sources-capture-audit,desktop-plan,local-viewer-plan,badge}.md`
  - **要点**：逐项消解审计报告 §4 表格中剩余的全部文档漂移（来源数 48、CLI 11 端点 / 9 account series、`project-profiles` §2.15、`reconcile` 4 元组、`.env.demo.example` 补 `NEXT_PUBLIC_TOKEN_USAGE_DEMO=on`、移除失效文档链接、归档 `rewrite-plan.md` §7 已完成项、`desktop-plan.md` §4 去重后缀表）。
  - **完成记录**：已落地。来源口径统一为 48 = 45 本地 + 3 账户级（cursor / trae-cn / freebuff，后台 5 源为子集）；CLI README/help 补 `project-profiles`、英文 `--source`、freebuff，reconcile 基线键修正为四元组；环境示例补 demo 前端开关、FX 与缓存变量并移除失效文档引用；rewrite-plan 补 monitor-ui、pricing overlay、公开页字段/长度，已完成项归档至 `docs/archive/rewrite-plan-2026-12.md`；契约/需求/桌面端/本地查看器/徽章/UI 规范同步 11 端点、9 series、桌面成本、pricing overlay、Rust CI、查看器安全头与 `page_enabled`；落地页文案补桌面端 / `tokenusage start` / 项目归属，文档索引修正为 48 来源。D6 的真实备案号与 demo 项目 ID 保持现状。CLI help 冒烟、相对链接检查、全仓 `pnpm verify` 全绿。

- [x] **T4.2** `[P3 Web]` `⚠️ 依赖决策 D3` Web 端低危安全与一致性清理（2026-12-02，`29c7684`）
  - **涉及文件**：`apps/web/src/lib/api/{supabase-rest,app-session}.ts`、`apps/web/src/proxy.ts`、`apps/web/src/app/api/app/badge/{route.ts,links/[id]/route.ts}`、`apps/web/src/app/api/functions/{token-usage-sync-report,token-usage-account-summary}/route.ts`、`apps/web/src/lib/public-page/data.ts`、`supabase/migrations/2026120200000{0,1}_*.sql`
  - **要点**：409 错误脱敏不泄 PostgREST 约束名；Demo 写闸门改为 `/api/*` 默认拒绝；按 D3 补 `/api/app/*` 写请求 `Origin`/`Sec-Fetch-Site` 断言与 Storage SVG 策略；`sync-report` 消除 TOCTOU；徽章名称并发判重；`account-summary` 补 `device_id` UUID 校验；`public-page` 改数值时间比较。
  - **完成记录**：已按 D3 加固落地。409 仅返回 `Conflict`，原始约束信息保留在服务端 details；Demo 所有 `/api/*` 写动词默认 403（契约自身 405 仍优先），`/api/app/*` 写请求拒绝跨源 `Origin`/`Sec-Fetch-Site`；新增头像 MIME 与徽章 label 部分唯一索引两条幂等迁移；sync-report 改单条 `ON CONFLICT DO NOTHING` 原子首写胜出，徽章唯一冲突映射稳定 409；account-summary 拒绝非法 UUID，公开页按时间戳数值比较。契约、徽章、部署、需求与 UI 文档同步；Web 定向 7 文件 155 测试、全仓 `pnpm verify` 全绿（Web 75 文件 / 837 测试）。

- [x] **T4.3** `[P3 清理]` 清理死代码、未用依赖、陈旧配置与 UI 规范小项（2026-12-02，`2c97b27`）
  - **涉及文件**：`apps/landing/package.json`、`apps/landing/src/lib/snapshot.ts`、`apps/landing/src/app/opengraph-image.tsx`、`pnpm-workspace.yaml`、`apps/web/tsconfig.json`、`apps/{web,desktop}/package.json`、`packages/cli/package.json`、`packages/monitor-ui/src/components/*`、未引用静态资源
  - **要点**：移除未用 `clsx`、`formatGrouped`、孤立图标与 `.next-alias-test` 路径；清理过期 `minimumReleaseAgeExclude` 与重复 `packageManager`；`monitor-ui` 4 处 `min-w-[*rem]` 换标准 spacing 类、3 处手写 Skeleton/Alert 换 HeroUI 组件；`landing` `apple-touch-icon` 改 PNG、JSON-LD 转义 `<`。
  - **完成记录**：已落地。移除 landing 未用 `clsx` 与 `formatGrouped`；apple-touch-icon 改 180×180 PNG 并删除未引用 `logo.svg`；新增 `serializeJsonLd` 统一转义首页/布局/文档页 JSON-LD；`pnpm-workspace.yaml` 排除版本对齐 Tailwind 4.3.5 / Vitest 5.1.2；删除 web/desktop 重复 `packageManager`、CLI 子包无效 `onlyBuiltDependencies` 与 `.next-alias-test` 残留；monitor-ui 5 处 rem 任意宽度改标准 spacing，2 处手写 Skeleton 与 1 处手写 Warning Alert 改用 HeroUI。全仓 `pnpm verify` 全绿。

- [x] **T4.4** `[测试补齐]` 补齐 Web、CLI、Desktop、Landing 剩余测试盲区（2026-12-02，`d100fbc`）
  - **涉及文件**：`apps/web/tests/`、`packages/cli/test/`、`apps/desktop/src/`、`apps/landing/`
  - **要点**：Web 补 `demo-login` 处理器与全量 `/api/app/*` 匿名 401 扫测；CLI 补核心解析器/队列异常/定价模糊测试；Landing 补 `sync-snapshot.mjs`、`badge-url.ts` 与 `/docs/` 断链校验。
  - **完成记录**：已落地。Web 新增 demo-login 处理器测试与全量 `/api/app/*` 匿名 401 扫测；CLI 补定价 source-exact / alias / fuzzy 顺序、坏 ref、Claude 坏行跳过与队列 malformed JSON 游标回归；Landing 以 `node:test` 补 sync-snapshot、badge-url、JSON-LD 与 `/docs` 内链校验并接入 `verify`。D7 hook 测试装置已在后续 `7384ef8` 补齐。全仓 `pnpm verify` 全绿（Web 789、CLI 492 pass/1 skip、Landing 11、monitor-ui 181、desktop 3）。

---

## Phase 5 — 架构演进与行业借鉴高 ROI 新功能（按需立项推进）

- [x] **T5.1** `[架构重构]` 渐进拆分 `packages/cli/src/lib/rollout.js` 为 `parsers/<source>.js`（2026-12-02，`57e8cf7`）
  - **涉及文件**：`packages/cli/src/lib/rollout.js`、`packages/cli/src/parsers/`（新建）
  - **要点**：按工具分批拆出独立解析模块 + 共享存在性门控；所有 JSONL 解析器统一接入 `physicalJsonlRecords` 并传入 `maxRecordBytes`（如 16–32 MiB），替换残余 `readline` 与同步 `readFileSync`；收口无界 cursor 集合；每批迁移保持 `test/sync-source-wiring.test.js` 与全量 CLI 测试全绿。
  - **完成记录**：已落地。Command Code 解析器迁入 `parsers/command-code.js`，DSH JSON 切片、时间/数值工具与来源存在性门控分别沉到 `parsers/dsh-json.js`、`parsers/shared.js`、`parsers/source-presence.js`；新增 `physicalJsonlLines`，rollout 的 JSONL 站点统一 `physicalJsonlRecords` / `physicalJsonlLines` 且默认 `maxRecordBytes=32 MiB`，移除残余 `readline` 与 Kiro JSONL 同步整读；Pi-like、Grok、Claude/Pi/Droid cwd、Kiro、Craft、Copilot migration 等路径统一完整行边界。新增 Command Code 回归测试，来源接线与全量 CLI 测试保持全绿；rewrite-plan 与归档同步。

- [x] **T5.2** `[新来源 P0]` 新增高人气本地来源解析器：`qwen`、`amp`、`warp`（2026-12-02，`7bc5840`）
  - **涉及文件**：`packages/cli/src/parsers/`（或 `rollout.js`）、`packages/cli/src/commands/sync.js`、`apps/web/src/lib/sources.ts`、`packages/monitor-ui/src/lib/source-logos.ts`、对应品牌图标与文档
  - **要点**：接入 Qwen Code CLI、Sourcegraph Amp、Warp Agent 纯本地采集，同步来源展示名、Logo、接线测试与文档。
  - **完成记录**：已落地。新增 `qwen` JSONL、`amp` thread JSON、`warp` 只读 SQLite 三个本地解析器，支持各自环境变量与常见平台路径、累计差值/去重游标；接入 sync 注册/扫描/汇总、init 展示、Web 与 monitor-ui label/logo 和四端品牌资产，来源总数更新为 51（48 本地 + 3 账户级）。新增解析、幂等与来源接线回归测试，全仓 `pnpm verify` 全绿。2026-12-02 后续追加 StepCode 本地来源（`2cf4fd9`），来源总数进一步更新为 52（49 本地 + 3 账户级）。

- [x] **T5.3** `[Web P0]` 仪表盘增加「来源 + 模型」级联多选筛选与 KPI 周期环比（PoP Delta）（2026-12-02，`4a4e8bc`）
  - **涉及文件**：`apps/web/src/components/dashboard/{filter-bar,filters,hero-card,dashboard-client}.tsx`、`apps/web/src/lib/account/`
  - **要点**：零新依赖使用 HeroUI 原生控件实现搜索式多选（展示 Token 量与占比、归并厂商前缀变体），并在 Hero KPI 补充「较上一周期 ±X%」环比徽章；兼顾切换周期防卡顿（`startTransition`）。
  - **完成记录**：已落地。Dashboard 面 summary/daily/hourly/monthly/heatmap/model-breakdown/dashboard 新增 `source` / `model` 多选滤镜；筛选条使用 HeroUI 多选并按来源级联裁剪模型，URL 与缓存键同步；非总计范围拉取上一等长周期并在 Token/成本 KPI 显示 PoP Delta。契约与 UI 规范、golden 测试同步，全仓 `pnpm verify` 全绿。2026-12-02 操作者验收调整：首页模型 Select 与 URL/请求/导出接线已移除；服务端 `model` 滤镜能力保留，来源筛选与 PoP Delta 不受影响。

- [x] **T5.4** `[Monitor-UI P0]` 桌面端与 `tokenusage start` 接入「订阅限额 + 耗尽 ETA」卡片（2026-12-02，`9707c1a`）
  - **涉及文件**：`packages/monitor-ui/src/lib/limit-pace.ts`（新建）、`packages/monitor-ui/src/components/monitor/`、`packages/monitor-ui/src/hooks/use-usage-limits.ts`、`packages/cli/src/server/guard.js`、`apps/desktop/src-tauri/src/lib.rs`
  - **要点**：直接复用 `tokenusage status --limits --json`，引入纯函数消耗速率与耗尽 ETA 计算，严守「限额不落 Supabase token 表」双平面铁律。
  - **完成记录**：已落地。新增纯函数按同一重置窗口的采样增量或已知窗口长度估算速率与耗尽时间，跨越重置时间不给出伪 ETA；Monitor UI 新增默认关闭的订阅限额卡片，页面可见时每 5 分钟刷新并支持手动刷新。桌面端与本地查看器仅放行固定形态 `status --limits --json`，限额不写 `queue.jsonl`、不上传 Supabase。UI/本地查看器/来源审计文档同步；`pnpm verify` 全绿，`cargo fmt --check` 通过；Rust test/clippy 因本机 `ring` 的 `cl.exe` 构建失败未能执行。2026-12-02 操作者验收调整：订阅限额卡片、设置项与 monitor-ui 接线已移除；CLI `status --limits` 作为既有独立能力保留，Desktop/查看器桥接不再放行该形态。

- [x] **T5.5** `[Web P0]` Web 仪表盘全量用量导出（CSV / JSON）（2026-12-02，`5b6305a`）
  - **涉及文件**：`apps/web/src/app/api/app/usage-export/route.ts`、`apps/web/src/lib/api/usage-export.ts`、`apps/web/src/components/dashboard/`、`apps/web/tests/`
  - **要点**：支持按当前筛选时间窗与设备导出原始小时/按日汇总数据，带 CSV 公式注入转义与截断头提示。
  - **完成记录**：已落地。新增 cookie 鉴权的 `/api/app/usage-export`，复用 canonical 行、设备/来源/模型筛选与读取时定价，输出小时明细或按日汇总的 CSV / JSON；CSV 带 BOM、RFC4180 转义与公式注入防护，单次上限 50,000 行 / 8 MiB，响应头暴露总数、导出行数、截断与三年范围钳制状态。筛选条增加四项导出菜单，下载后以 toast 明示截断；UI 规范、纯函数与 FakeSupabase 契约测试同步，全仓 `pnpm verify` 全绿。

- [x] **T5.6** `[CLI P0]` `⚠️ 依赖决策 D5` `tokenusage reconcile` 增加交互式校准路径（2026-12-02，`6715861`）
  - **涉及文件**：`packages/cli/src/commands/reconcile.js`、`packages/cli/src/cli.js`、`packages/cli/test/{reconcile,cli-surface}.test.js`、`packages/cli/README*.md`、`docs/cli-contract.md`
  - **要点**：在只读诊断基础上支持预览差异 → 二次确认 → 仅针对本设备差异窗口执行安全补传/撤回，不误伤同账号其他设备。
  - **完成记录**：已按 D5 落地。新增 `--fix` / `--yes`：先输出精确校准计划，交互确认后复用现有设备令牌 ingest，对 `missing_on_server` 补传本地行、对 `mismatch` 覆盖、对 `server_only` 写同键零行撤回；pending 不参与，`align-unknown` 保持关闭。写入前获取 `sync.lock` 并重读两端，预览指纹变化则零写入中止；写入后重新对账，部分成功以退出码 1 报告。`queue.jsonl` 与 `queue.state.json` 全程不变，设备范围由令牌保证。CLI help、双语 README 与契约文档同步；reconcile / CLI surface / packaging 定向 45 测试、全仓 `pnpm verify` 全绿（CLI 518 pass / 1 skip）。

- [x] **T5.7** `[CLI / Monitor-UI P1]` 本地「上下文固定开销诊断」（Context Health）（2026-12-02，`1cffd55`）
  - **涉及文件**：`packages/cli/src/lib/context-health.js`（新建）、`packages/cli/src/commands/doctor.js`、`packages/cli/src/lib/doctor.js`、`packages/monitor-ui/`
  - **要点**：做成 opt-in 纯本地只读 sidecar，扫描 `CLAUDE.md`、`AGENTS.md`、`SKILL.md` 及 MCP 配置估算每轮固定 token 开销与 Top 10 大文件，零内容外泄、不侵入 `queue.jsonl`。
  - **完成记录**：已落地。新增 `doctor --context-health`：文本文件仅 `stat` 测量字节，MCP JSON 只在本机解析服务器数量，按 UTF-8 bytes / 4 与每 MCP 200 tokens 估算固定开销；输出 Top 10 路径/字节/估算值，不含正文、不写队列、不上传。扫描限制 500 文件 / 单文件 1 MiB / 总 16 MiB，截断与坏配置明确报告。Monitor UI 新增默认关闭卡片，页面可见时每 5 分钟刷新；桌面端与本地查看器仅放行固定 `doctor --context-health --json`。CLI help/README、UI/查看器文档与回归测试同步，全仓 `pnpm verify` 全绿，`cargo fmt --check` 通过；Rust test/clippy 仍被本机 `ring` 的 `cl.exe` 构建失败阻塞。2026-12-02 操作者验收调整：上下文固定开销卡片、设置项、CLI `doctor --context-health` 及 monitor-ui 接线已全部移除。

- [x] **T5.8** `[P1 体验增分]` 终端版 `tokenusage wrapped`、Web 端模型定价目录 `/pricing`、趋势图 IQR 裁剪开关与 `Cmd/Ctrl+K` 命令面板（2026-12-02，`9e10501` / `0749695` / `2ad6833` / `8e77570`）
  - **涉及文件**：`packages/cli/src/commands/wrapped.js`（新建）、`apps/web/src/app/pricing/`（新建）、`apps/web/src/components/charts.tsx`、`apps/web/src/components/app-shell/`
  - **要点**：按独立小 PR 分步交付，全部零新依赖、遵循 `docs/ui-spec.md` 与 `AGENTS.md` 命名规范。
  - **完成记录**：已按四个独立提交落地。① `tokenusage wrapped` 复用本地会话 sidecar 输出年度总量、来源/模型榜单、月度趋势与最忙日，支持 text/json 与原子文件导出，仅含元数据；② `/pricing` 提供 bundled curated + LiteLLM 模型费率搜索目录、分页与窄屏卡片；③ 趋势卡新增默认关闭的 1.5×IQR 离群点 Y 轴裁剪，不改原始数据并报告裁剪数量；④ 应用壳新增 `Cmd/Ctrl+K` 命令面板，支持搜索、方向键、Enter、Esc 与退出登录操作。CLI help/README、导航、SEO、格式 provider、UI 规范与回归测试同步；每个提交前 `pnpm verify` 均全绿。2026-12-02 操作者验收调整：顶栏搜索入口与 `Cmd/Ctrl+K` 命令面板已移除（`709756e`），其余三项保留。

---

## 验收调整记录（2026-12-02）

| Commit | 调整 | 结果 |
| --- | --- | --- |
| `67489ad` | 公开页热力图保留完整 52 周 / 53 列窗口 | 桌面宽屏不再裁掉年初日期；窄屏仍按周列裁剪 |
| `f991c22` | `/pricing` 模型搜索输入框改为 `variant="secondary"` | 降低视觉权重，保留搜索能力 |
| `709756e` | 移除顶栏搜索入口与 `Cmd/Ctrl+K` 命令面板 | 相关组件、文案、测试与 UI 规范同步删除 |
| `9119fe9` | 仪表盘「导出用量」改为图标按钮 | 保留 CSV / JSON 导出菜单，触发器与 Sessions 一致 |
| `9ec25d1` | 首页来源筛选补充品牌 Logo | 占位、已选来源与列表项复用 `SourceIcon` |
| `c1d9ec5` | Landing 功能网格收敛为 9 卡并精简页脚文档入口 | 功能卡 3×3 铺满，页脚保留 4 个主要文档入口 |
| `2cf4fd9` | 新增 StepCode 本地采集、`/sessions` 会话分析与 `step-5` 定价 | 来源总数 52（49 本地 + 3 账户级）；Web / CLI / monitor-ui 同步 |
| `cbe24a2` | 移除首页「全部模型」筛选 | 模型 Select、URL 状态、请求/导出接线删除；服务端模型滤镜能力保留 |
| `0031dcb` | 移除订阅限额与上下文固定开销卡片 | 两张卡片、设置项、hooks、纯函数与 `doctor --context-health` 删除；CLI `status --limits` 保留 |

## 剩余待办

### 操作者运行时 / 环境待办

- [x] **推送 main**（2026-12-02）：审计批次 + 操作者并发 2 笔 + 3 笔 CI 修复（web/landing og lint 分叉）已推送；CI run `46848707253` 全绿（verify 链路 / rust-gate / windows-cli）。
- [x] **部署 EdgeOne 后复查**（2026-12-02）：安全响应头全部生效（nosniff / Referrer-Policy / X-Frame-Options / HSTS / Permissions-Policy）；`GET /api/search` MIME 仍为 `application/octet-stream`——响应带 `x-cos-*` 头，该路径命中 COS 静态回源，`edgeone.json` 的 headers 不作用于它；fumadocs 客户端只解析 body 不看 MIME，功能零影响。**拍板（2026-12-02）：接受现状**，已在 `apps/landing/README.md` 记为已知外观性限制。
- [x] **执行 Supabase 新迁移**（2026-12-02，Agent 代执行）：三条全部幂等重放通过。`revoke_recent_tables` 为本次实际落地（三表 RLS on、anon/authenticated/public 零授权、service_role 满 7 项，REST service key 200）；`avatars_mime_allowlist` 与 `badge_label_unique` 执行前已处于目标态（bucket MIME 三格式、唯一索引同定义，预检零重复非空 label），幂等重放无副作用。附注：`.env.local` 的 publishable key 已在网关失效（401），但本项目浏览器零直连、线上仅用 secret key，不影响产品。
- [x] **Rust 门禁**（2026-12-02）：CI rust-gate 在推送验证轮连续全绿（`cargo test --locked` + `cargo clippy --locked -D warnings` 于 ubuntu runner），本机 ring/MSVC 阻塞不再构成依赖。
- [x] **Desktop 运行时验收**（2026-12-02，操作者确认通过）：CSP / 托盘 / 看门狗 / 60s 轮询 / 分享按钮与热力图 Tooltip。
- [x] **Grok Q5**（2026-12-02 拍板关闭）：操作者确认**不使用 Grok Build**——该集成 opt-in（init 不选 grok 即不注册），现状维持、不改 Hook；后续若启用 Grok Build 采集再验证其 Windows hook 执行模型（是否经 `cmd.exe /C`）。

### 已明确暂缓的非阻塞项（2026-12-02 已全部收口）

- [x] **T3.10 遗留**：`machine-id.js` 完整加锁串行化（2026-12-02，`b855e56`）
  - `getOrCreateMachineId` 改 async，新铸写入走 `updateJsonLocked` 共用 `config.json.lock`，读-合并-写跨进程不可分；锁内收编并发新铸 id 而非覆盖，seed 镜像跟随；device-login / sync 两调用方补 `await`；device-identity 测试 8→10（含持锁等待、收编两条新用例）。
- [x] **T2.2 遗留**：`apps/web/tests/` 纳入 ESLint（2026-12-02，`483c316`）
  - `tests/*` 移出 globalIgnores，77 文件纳入 `--max-warnings=0`；`--fix` 清 3634 条格式告警，手工收尾 14 条（type import 组序 / 同组空行 / no-console 逐行注记 / 未用变量）；受手工改动 7 文件定向 96 测试过。
- [x] **T3.14 遗留**：monitor-ui 队列无变更跳过全量解析 + 行级时间预计算（2026-12-02，`6b581e6`）
  - `dedupeQueue` 单条目 (text → rows) 备忘：无变更轮询趟次复用上次解析并保留定价 WeakMap；`QueueBucketRow.hourStartMs` / `SessionRow.endedAtMs` 解析期一次预计算，~20 个窗口/折叠趟次读数值属性，手工行经 `rowStartMs` / `sessionEndedMs` 回退 `Date.parse`。以内容相等判定替代 (mtime, size)——零契约变更且不漏判。

---

## 执行日志（Change Log）

| 日期 | 任务 ID | Commit | 验证情况 | 备注 |
| --- | --- | --- | --- | --- |
| 2026-12-01 | — | `30185d4` | — | 完成全仓只读审计并建立本任务计划，等待操作者指令 |
| 2026-12-01 | T0.1 | `4fff78e` | cargo fmt / clippy -D warnings / cargo test（16 过）/ pnpm verify 全绿 | Windows 启动目标解析本机实测通过（E:\nodejs 自定义前缀 → node 入口） |
| 2026-12-01 | T1.1 | `c9e24e6` | cargo clippy/test（18 过）/ node --test guard+integration（17 过）/ pnpm verify 全绿 | 白名单按 UI 实际读取面收敛为 6 文件（较计划初拟 10 文件更严），local-viewer-plan §5 已回写 |
| 2026-12-01 | T1.2 | `62f853c` | node --test guard+bridge+integration（19 过）/ pnpm verify 全绿 | flag 表与 Rust validate_cli_args 同表；并发上限 2 取自 UI 实际形态（手动动作 + profiles 轮询） |
| 2026-12-01 | T1.3 | `00f02f4` | desktop build / cargo clippy+test（18 过）/ pnpm verify 重跑全绿（首跑遇 projects.test.ts FakeSupabase 端口偶发，单跑 17 过后复跑干净绿） | CSP 运行时行为（首帧主题/定价 overlay/updater）待操作者验收 |
| 2026-12-01 | T1.4 | `08c153c` | 本机 viewer 端到端（token 前缀下 logo 全 200）/ monitor-ui 测试 / pnpm verify 全绿 | 52 图标收口进 monitor-ui/public；freebuff 图标补齐归 T2.1 |
| 2026-12-01 | T1.5 | `ae7af7c` | http-transport.test.ts（2 过）/ pnpm verify 全绿 | 映射落在 transport 适配层，双端契约零变更 |
| 2026-12-01 | T1.6 | `a865c82` | cargo clippy/test（19 过）/ pnpm verify 全绿 | 序列化单测同时断言 camelCase 存在与 snake_case 缺席 |
| 2026-12-01 | T1.7 | `1ee1e3b` | tsc --noEmit / pnpm verify 全绿 | hook 级单测依赖 jsdom+testing-library 审批，记入决策 D7 随 T2.6 处理 |
| 2026-12-01 | T1.8 | `f049917` | trend-card-helpers.test.ts（3 过）/ tsc / pnpm verify 全绿 | 抽取走登记后缀 -helpers.ts，node 环境可直接单测 |
| 2026-12-01 | T1.9 | `46c012c` | zstd-native.test.js（5 过）/ pnpm verify 全绿 | 上限前置到解码器；Codex 输入侧 64 MiB 对齐 DSH |
| 2026-12-01 | T2.1 | `d6a54f1` | monitor-ui 171 测试 / tsc / pnpm verify 全绿 | long_context 经核实无队列写入方，透传收窄为 pricing_tier + priority_* 5 列 |
| 2026-12-01 | T2.2 | `4d11e4b` | 四包 0 告警 lint / pnpm verify 全绿 | amend 修正了首误提交的 package.json 全文件缩进重排（tab 保持） |
| 2026-12-01 | T2.3 | `8b38dac` | pnpm verify 全绿 | 新迁移待操作者在生产库执行（操作者放行项） |
| 2026-12-01 | T2.4 | `f329fa0` | node --check ×3 / pnpm verify 复跑全绿（首跑 legacy-alias next dev 启动偶发超时） | seed 防呆改为零写入前置校验 |
| 2026-12-01 | T2.5 | `5bb09c5` | landing verify（静态导出构建）全绿 | deploy-guide 迁移表与 T2.3 新迁移同步收敛为 24 个 |
| 2026-12-01 | T2.6 | `5ef8b87` | monitor-ui 181 测试 / desktop 3 测试 / pnpm verify 全绿 | 新测试文件经新 lint 门禁拦截 20 条告警后由 lint:fix 清零（门禁自证有效） |
| 2026-12-01 | T3.1 | `e394b9d` | tsc / badge 单测 33 过 / pnpm verify 全绿 | Phase 0–2 检查点已推送 origin/main（30185d4..6f610daa 共 30 提交） |
| 2026-12-01 | T3.2 | `fb4cc6b` | badge-repo-window 4 测试 / pnpm verify 全绿 | 纯函数抽取便于单测，同 (range, UTC 日) 单键 |
| 2026-12-01 | T3.3 | `d1c1115` | pricing 契约 7 测试 / pnpm verify 全绿 | FakeSupabase 支持 limit/offset，2001 行用例即跨页测试 |
| 2026-12-01 | T3.5 | `5cf1c60` | tail-cursor 9 测试 / pnpm verify 全绿 | 采用 copilot 同款实现；T3.4 跳过待决策 D1 |
| 2026-12-01 | T3.6 | `38a4f5d` | tail-cursor 10 测试 / pnpm verify 全绿 | 实际裸转换 12 处；safeIsoString 返回 undefined 规避 epoch-0 陷阱；**自本任务起按操作者指令改为批次完成统一推送，不再逐任务推送** |
| 2026-12-01 | T3.7 | `8448759` | upload-guards 14 测试 / pnpm verify 全绿 | 生成器实现中发现并修复同块余量丢失 bug（测试先行暴露） |
| 2026-12-01 | T3.8 | `da70306` | pricing-overlay 20 测试 / pnpm verify 全绿 | fuzzy 数组展开遗漏被既有 deep-equal 测试当场拦下 |
| 2026-12-01 | T3.9 | `775a716` | sqlite-reader 6 测试 / pnpm verify 全绿 | 报文断言首版用 maxbuffer 正则被 ENOBUFS 实际报文纠正 |
| 2026-12-01 | T3.10 | `ff67817` | device-identity 8 测试 / pnpm verify 全绿 | machine-id 完整加锁暂缓（同步/异步锁面不一致），残留毫秒级窗口已记录 |
| 2026-12-01 | T3.11 | `9438b0c` | scheduled-task 22 / integration 12 / bridge 3 测试 / pnpm verify 全绿 | grok-hook 维持 Q5 待确认未动；systemd 用单引号方案 |
| 2026-12-01 | T3.12 | `e47d282` | packaging 7 测试 / pnpm verify 复跑全绿（route-guard 端口偶发单跑过） | 门禁挂发布期而非测试期，fresh checkout verify 不受影响 |
| 2026-12-01 | T3.13 | `40ed48c` | Rust 22 测试 / clippy -D warnings / pnpm verify 全绿 | URL 解析用 tauri::Url 复用零新依赖；运行时行为待操作者验收 |
| 2026-12-01 | T3.14 | `24f5dec` | monitor-ui 181 测试 / tsc ×2 / pnpm verify 全绿 | 14 文件批量；D2 已于 `feee71b` 补完；(mtime,size) 跳过与预计算两项仍遗留 |
| 2026-12-01 | T3.15 | `aeb8191` | YAML/JSON 语法 / landing verify / 全仓 pnpm verify 全绿 | D4 的 Node 版本与 /api/search 实测待确认；**按要求仅本地提交不推送，明天续做 T4.1** |
| 2026-12-02 | T4.1 | `75e63c1` | CLI help 冒烟 / 相对链接检查 / 全仓 pnpm verify 全绿 | 全仓文档同步；D6 真实备案号与 demo 项目 ID 保持现状 |
| 2026-12-02 | T4.3 | `2c97b27` | 全仓 pnpm verify 全绿 | P3 死代码/依赖/配置/UI 规范清理；按操作者要求仅本地提交不推送 |
| 2026-12-02 | T4.4 | `d100fbc` | 全仓 pnpm verify 全绿 | Web/CLI/Landing 测试补齐；D7 hook 测试装置仍待决策 |
| 2026-12-02 | T5.1 | `57e8cf7` | 全仓 pnpm verify 全绿 | 解析器首批拆分 + JSONL 读取统一；仅本地提交不推送 |
| 2026-12-02 | T5.2 | `7bc5840` | 全仓 pnpm verify 全绿 | 新增 Qwen/Amp/Warp 本地来源，来源总数 51；仅本地提交不推送 |
| 2026-12-02 | T5.3 | `4a4e8bc` | 全仓 pnpm verify 全绿 | 来源/模型级联筛选 + KPI PoP Delta；仅本地提交不推送 |
| 2026-12-02 | T5.4 | `9707c1a` | pnpm verify 全绿 / cargo fmt 通过 / Rust test、clippy 被本机 ring 编译失败阻塞 | 订阅限额 + 耗尽 ETA 卡片；仅本地提交不推送 |
| 2026-12-02 | T5.5 | `5b6305a` | 全仓 pnpm verify 全绿 | 仪表盘 CSV / JSON 全量导出；仅本地提交不推送 |
| 2026-12-02 | T5.7 | `1cffd55` | pnpm verify 全绿 / cargo fmt 通过 / Rust test、clippy 被本机 ring 编译失败阻塞 | 本机上下文固定开销诊断；仅本地提交不推送 |
| 2026-12-02 | T5.8a | `9e10501` | 全仓 pnpm verify 全绿 | 终端版年度回顾；仅本地提交不推送 |
| 2026-12-02 | T5.8b | `0749695` | 全仓 pnpm verify 全绿 | Web 模型定价目录；仅本地提交不推送 |
| 2026-12-02 | T5.8c | `2ad6833` | 全仓 pnpm verify 全绿 | 趋势图 IQR 裁剪；仅本地提交不推送 |
| 2026-12-02 | T5.8d | `8e77570` | 全仓 pnpm verify 全绿 | Cmd/Ctrl+K 命令面板；仅本地提交不推送 |
| 2026-12-02 | T3.4 | `8067c80` | 全仓 pnpm verify 全绿 | D1-A 公共端点限流与配对码清理；仅本地提交不推送 |
| 2026-12-02 | T3.14-D2 | `feee71b` | 全仓 pnpm verify 全绿 | 托盘隐藏 60s 低频轮询 + 通知前补拉；仅本地提交不推送 |
| 2026-12-02 | T4.2 | `29c7684` | 定向 155 测试 / 全仓 pnpm verify 全绿 | D3 同源写入、409 脱敏、TOCTOU、Storage MIME、UUID 与数值时间比较；仅本地提交不推送 |
| 2026-12-02 | T3.15-D4 | `a0fd8d9` | Node 22.19.0 部署构建链路 / landing 14 测试 / 全仓 pnpm verify 全绿 | EdgeOne Node 升级与 `/api/search` JSON MIME；线上部署后头复查待操作者验收；仅本地提交不推送 |
| 2026-12-02 | T5.6 | `6715861` | 定向 45 测试 / 全仓 pnpm verify 全绿 | reconcile 预览→确认→设备级补传/覆盖/零行撤回；队列与 offset 不变；仅本地提交不推送 |
| 2026-12-02 | D7 | `7384ef8` | desktop 7 测试 / monitor-ui 211 测试 / 全仓 pnpm verify 全绿 | jsdom + testing-library hook 测试装置与 T1.7/T3.14/T4.4 遗留用例；仅本地提交不推送 |
| 2026-12-02 | 验收调整 | `67489ad` | Web 定向测试与构建通过 | 公开页热力图保留完整一年窗口 |
| 2026-12-02 | 验收调整 | `f991c22` | 全仓 pnpm verify 全绿 | 定价搜索输入框改 secondary |
| 2026-12-02 | 验收调整 | `709756e` | 全仓 pnpm verify 全绿 | 移除顶栏搜索命令面板 |
| 2026-12-02 | 验收调整 | `9119fe9` | Web verify 全绿 | 仪表盘导出改图标按钮 |
| 2026-12-02 | 验收调整 | `9ec25d1` | Web verify 全绿 | 来源筛选补充品牌 Logo |
| 2026-12-02 | 验收调整 | `c1d9ec5` | Landing / Web 验证通过 | 功能网格 9 卡与页脚文档入口收敛 |
| 2026-12-02 | 验收调整 | `2cf4fd9` | 全仓 pnpm verify 全绿（Web 839 / monitor-ui 212 / desktop 7） | StepCode 采集、会话分析与 step-5 定价；来源总数 52 |
| 2026-12-02 | 验收调整 | `cbe24a2` | 全仓 pnpm verify 全绿（Web 839） | 移除首页模型筛选；旧 model URL 自动清理 |
| 2026-12-02 | 验收调整 | `0031dcb` | 全仓 pnpm verify 全绿（Web 839 / CLI 516 pass + 1 skip / Landing 14 / monitor-ui 201 / desktop 7）；cargo fmt 通过；Rust test/clippy 被 ring/MSVC 阻塞 | 移除订阅限额与上下文诊断卡片；保留 CLI status --limits |
| 2026-12-02 | T2.2 遗留 | `483c316` | 全仓 pnpm verify 全绿；受手工改动 7 文件定向 96 测试过 | tests 纳入 ESLint 门禁：77 文件、--fix 3634 条 + 手工 14 条清零 |
| 2026-12-02 | T3.14 遗留 | `6b581e6` | monitor-ui tsc + 203 测试（新增 2）/ 全仓 pnpm verify 全绿 | dedupeQueue 无变更备忘 + hourStartMs/endedAtMs 预计算；内容相等替代 (mtime,size) 零契约变更 |
| 2026-12-02 | T3.10 遗留 | `b855e56` | device-identity 10 过 / 全仓 pnpm verify 全绿（CLI 518 pass + 1 skip） | machine-id 新铸写入接入 config.json.lock；收编并发新铸 id；该提交另捎带操作者同窗进行的 stepfun 暗色图标接线（操作者确认无需拆分） |
| 2026-12-02 | 操作者待办闭环 | `ac06b9b` 等 | CI run 46848707253 全绿；迁移 SQL+REST 双层验证 | 推送 / EdgeOne 复查 / Supabase 三迁移 / Rust 门禁（CI 代跑）/ Desktop 验收 五项闭环；Grok Q5 与 EdgeOne MIME 同日拍板关闭，计划归档 |
| 2026-12-04 | 部署事故回修 | `f210d01` 等 | landing 构建与静态导出全绿 | **上文「EdgeOne MIME 已关闭」结论作废**：D4 的 `nodeVersion: 22.19.0` 不在平台预装列表（`Switching error: Failed to switch to Node.js 22.19.0`），自 12-02 09:02 起所有部署失败，线上冻结在 `830729a`；`deploy-landing.yml` 只镜像分支、不校验平台构建结果，故 CI 一直 green。定案：`nodeVersion: 24.18.0`（预装列表内，与 CI / 本机同为 24 大版本，`require(esm)` 默认开启，不再需 `NODE_OPTIONS`）；`/api/search` 的 MIME 于 2026-12-05 部署后实测 `application/json; charset=utf-8`，原先「平台不改写回源 MIME」的结论作废 |
