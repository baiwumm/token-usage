# 桌面端（`apps/desktop`）

Tauri 2 托盘伴生工具：**本机采集视角的实时监控台 + CLI 操作台**。依赖预算以
`docs/rewrite-plan.md` §4 为准，UI 规范仍先读 `docs/ui-spec.md`。里程碑与迭代的逐项验收记录见
`docs/archive/desktop-2026-11.md`。

## 1. 定位与分工

| | web（`apps/web`） | desktop（`apps/desktop`） |
| --- | --- | --- |
| 数据视角 | 账号级云端全景（所有设备） | 本机采集视角（`~/.tokenusage` 本地文件） |
| 数据面 | `/api/app/*` + 冻结契约端点 | 本地文件只读 + 子进程调 CLI + 公开只读 pricing overlay |
| 能力 | 趋势 / Sessions / 项目 / 成就 / 分享 | 今日用量、采集健康、一键 sync/doctor、通知、本机会话、成本与分享卡 |
| 离线 | 不可用 | 可用（pricing overlay 失败回落打包价目；用户点击深链时才打开浏览器） |

技术栈：Tauri 2 + Vite + React 19 + HeroUI 3 + Tailwind 4（与 `apps/web` 同构）。主题浅/深/系统
三态，跟随 `prefers-color-scheme`，不引 `next-themes`；窗口内容 zh-CN 单语。本机数据的按需查看
（含 macOS / Linux）由 CLI `tokenusage start` 本地查看器承载（`docs/local-viewer-plan.md`），
监控 UI 源码两端口共享（`packages/monitor-ui`）。

## 2. 架构硬边界

1. **CLI 是唯一采集与上传引擎**：desktop 对 `~/.tokenusage` 全只读（按字节偏移增量 tail，与 CLI
   自身读法一致），绝不写队列或配置，避免抢锁与语义分叉。
2. **动作一律子进程调 `tokenusage` 子命令**（sync / status / doctor / reconcile / pause / resume /
   device-login…），desktop 不重实现解析、对账或上传逻辑；CLI 未安装时引导
   `npm i -g tokenusage-cli`。
3. **契约面仅一条公开只读 GET**（2026-11-22 修订，此前为「零契约面」）：desktop 唯一请求的
   `/api/functions/*` 端点是 `token-usage-pricing`（公开、无鉴权、无密钥，见
   `docs/cli-contract.md` §2.16）——远端价目 overlay 按 24h 内存缓存拉取，失败回落打包价目表；
   仍不直连 Supabase、不把设备令牌带出 CLI 数据目录，「CLI 版本 ↔ 服务端版本配对演进」不受破坏。
4. **成本只读时计算**：移植 web 同源的读时计价引擎（`lib/pricing.ts`），费用与 web 同口径；
   2026-11-22 起叠加远端价目 overlay（云端 > selfhost > curated > seed，与 web/CLI 同优先级）；
   桌面不再展示账号成就页，只留 web 深链。

## 3. 数据面

| 文件 | 用途 |
| --- | --- |
| `~/.tokenusage/tracker/queue.jsonl` | 本机小时桶 last-wins 基线 → 今日/本周 tokens、来源构成（口径同 AGENTS 约束 8） |
| `…/session.queue.jsonl` | 会话元数据（Sessions 视图与分享卡） |
| `…/project.repos.state.json` | `project_key → 仓库 URL` 确认映射（与 `queue.jsonl` 的 `project_key` 行合并出项目视图） |
| `…/queue.state.json` | 上传偏移 → 队列积压健康 |
| `…/logs/sync.log`（JSONL，1 MiB 滚动一代 `.1`） | 最近一轮 sync：`phase:"finished"` 行带 tokens / buckets / inserted / skipped / sessions_uploaded / pending_bytes / duration_ms；错误行带 `error` |

**永不读取**：设备令牌文件、provider key store、配对码。配对状态只认
`tokenusage status --json` 的 `device_token_set` 布尔（经 `run_cli` 子进程，CLI 自己的判定），
webview 用 localStorage 缓存「这台机器配过对」以免每次启动跑 status；CLI 不在 PATH 时由缓存
决定，只有 CLI 的回答能把它翻回未配对。

只读命令：`read_tracker_head(rel, max_bytes)`（头部 ≤512 KiB，canonical 目录守卫），
用于最近会话——sidecar 按 `ended_at` 倒序重写（最新行在最前），尾读只会拿到最旧行。
`read_tracker_tail(rel, max_bytes)`（尾部 ≤2 MiB，返回 `{text, file_size}`）是 queue.jsonl
容量墙回退：queue 是只增的 last-wins 基线，超过 8 MiB 整读上限时监控盘改聚合最新尾部窗口，
`file_size` 保住 `queue.state.json` 偏移的整文件语义（pending 字节数照旧正确）。

## 4. UI 与命名

- 沿用 `docs/ui-spec.md` 的 Design Tokens、组件规则、三态与响应式、数字格式；窗口结构与托盘
  菜单规范见 ui-spec「桌面端」节。
- **组件命名与 web 同一登记制、同一后缀集合**（见 `AGENTS.md`「目录与命名」）：`-client.tsx` /
  `-body.tsx` / `-skeleton.tsx`、`-card.tsx` / `-cards.tsx`、`-section.tsx` / `-panel.tsx` /
  `-panels.tsx`、`-table.tsx` / `-bar.tsx` / `-row.tsx` / `-cells.tsx`、`-dialog.tsx` /
  `-dialogs.tsx` / `-tooltip.tsx`、`-header.tsx` / `-footer.tsx` / `-states.tsx`、
  `-helpers.ts` / `-filters.ts` / `-filter.tsx`、`use-*.ts`、`-chips.tsx` / `-summary.tsx` /
  `-strip.tsx` / `-preview.tsx` / `-note.tsx`、`-art.tsx` / `-logo.tsx` / `-icon.tsx`。
  新增后缀角色先回写本节再使用。拆分目录用 `index.tsx` 收口。
- **组件位置（2026-11-30 迁移后）**：监控 UI 源码（`components/monitor|pairing|sessions|share-card`、
  根级共享件、hooks、`lib/`）在共享包 `packages/monitor-ui`，桌面端与 CLI 查看器共用；桌面壳层
  只留 `src/app.tsx` / `src/main.tsx` / `src/styles/` 与 `hooks/use-window-geometry.ts`，经
  barrel `@token-usage/monitor-ui` 引用。本节登记制对两个包一视同仁。
- 入口件 `src/app.tsx`；monitor-ui 的 `src/lib/` 与桌面端 `src/styles/` 为纯逻辑，不在后缀集合内。
- 字体复用 web 的 Maple Mono CN 自托管子集（复制到 `public/fonts/`，零新依赖）。

## 5. 依赖

**前端（直接依赖）**：`react` / `react-dom` / `@heroui/react` / `@heroui/styles` /
`@tauri-apps/api` / `@tauri-apps/plugin-updater` / `@tauri-apps/plugin-process` + workspace 链接
`@token-usage/monitor-ui`。图标 / 图表 / 数字动效（`@gravity-ui/icons` / `recharts` /
`@number-flow/react`）由共享包 `packages/monitor-ui` 声明，桌面端不直接声明。
notification / autostart 仅保留 Rust 插件，不再有 npm 包装依赖。

**devDeps**：`vite` / `@vitejs/plugin-react` / `@tauri-apps/cli`；eslint / tailwind / prettier /
typescript / vitest 组与 web 同版本，Tailwind 走 `@tailwindcss/postcss`。另有
`tokenusage-cli`（workspace）——不被 JS import，作用是让 dev 进程的 PATH 里有 `tokenusage`
二进制（Rust 侧子进程调用在 `pnpm tauri dev` 下才能工作）。

**Rust crate**（cargo，不进 pnpm lockfile，`Cargo.lock` 入库 + CI `--locked`）：`tauri` 2
（tray-icon）+ `tauri-build` 2 + `tauri-plugin-notification` / `autostart` / `single-instance` /
`updater` / `process` + `dialog` 2.8.4（导出时自选保存位置，仅在 Rust 侧驱动，webview 不开
`dialog:*` 权限）。

**不引入**：`next` / `next-themes` / `zustand` 等 web 独有名。

能力面（`capabilities/default.json`）只给主窗口 `notification:default`、`autostart:default`、
`updater:default`、`process:default`；托盘、窗口、CLI 子进程都在 Rust。

## 6. 环境前置

- Rust stable（rustup，`x86_64-pc-windows-msvc`）+ MSVC Build Tools（C++ 工作负载）；WebView2
  Evergreen（Windows 11 内置）。
- **1420 端口**（Tauri devUrl，`strictPort`）可能落进 Hyper-V/WinNAT 动态保留段（表现为
  `EACCES ::1:1420`）。一次性修复（管理员）：`net stop winnat` →
  `netsh interface ipv4 add excludedportrange protocol=tcp startport=1420 numberofports=1` →
  `net start winnat`。
- CI 的 Ubuntu `verify` job 跑 desktop node 侧门禁（lint / tsc / test / build，并入根
  `pnpm verify`）；Windows `rust-gate` job 单独跑 `cargo fmt --check`、
  `cargo clippy --locked -- -D warnings`、`cargo check --locked` 与 `cargo test --locked`。

## 7. 里程碑与状态

| 里程碑 | 内容 | 状态 |
| --- | --- | --- |
| D1 脚手架 | workspace 加 `apps/desktop`；托盘 + 主窗口骨架 + close-to-tray；`sync.log` 解析；图标与资产；根 `pnpm verify` 并入 desktop | 已验收 |
| D2 本地监控盘 | 托盘菜单（今日 tokens、采集状态、Sync now、暂停/恢复、打开 web）；主窗口三段（strip / 来源构成 / 操作条）；三态齐全 | 已验收 |
| D3 配对与引导 | 首启向导：检测 CLI → 引导安装 → `device-login` → 等待批准 → 首同步统计；复用 CLI 配对流，不碰令牌 | 已验收 |
| D4 通知与常驻 | 每日汇总、连败/积压提醒（阈值可配）、自启动、单实例、ThemeToggle 三态 | 已验收 |
| D5 发版 | Windows NSIS + tauri updater（Ed25519）、Rust 编译门禁进 CI | 已验收（`desktop-v0.1.0`） |
| D6–D11 | 用量构成、使用节奏、头部与统计卡、趋势与来源构成、会话与分享卡、窗口状态记忆、项目 / 模型筛选、设置目录入口、托盘周期切换 | 已验收（0.2–0.4 系列） |

桌面端依赖的 `project-profiles` 子命令随 `tokenusage-cli@0.5.5+` 提供（本地查看器 `tokenusage start`
需 0.9.0+，两者共用同一份 `packages/monitor-ui`），其他机器升级 CLI 后即可同步 web
编辑的项目显示名与 logo。

## 8. 明确不做

跨端偏好同步；webview 嵌入云端登录态（另行立项）；云端探活；Projects 全页与全库筛选；账号
成就页与公开徽章（只留 web 深链）；pet/quota 类桌面 widget，以及任何改写本地队列、配置或新增
契约端点的改动。

## 9. 发版流程

发布流水线 `release-desktop.yml`，机制对齐 `release-cli.yml`：

- **tag 触发**：`desktop-v*`，tag 必须指向当前 `origin/main` 顶端提交（陈旧祖先拒绝发布）；三处版本强校验
  （`apps/desktop/package.json` = `src-tauri/tauri.conf.json` = `src-tauri/Cargo.toml` = tag）。
  GitHub 使用 tag 提交中的 workflow，旧 tag / 历史 run 不受新校验追溯约束；不得重跑旧 tag，重发前须让
  tag 指向当前 main 并确认 workflow 已包含该校验。
  守卫只保证校验瞬间的 tip；校验后到人工 publish draft 期间也应冻结 main，避免安装包变陈旧。
- **构建**：Windows runner + stable Rust；`tauri build`（NSIS + `createUpdaterArtifacts` 产出
  `.sig`）；Ed25519 私钥经 GitHub secrets 注入（`TAURI_SIGNING_PRIVATE_KEY` /
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`），公钥在 `tauri.conf.json`。**私钥文件是唯一本地副本，
  丢失后已装用户永远无法再收更新**（操作者持有，Agent 只代生成）。
- **发布**：`scripts/admin/desktop-release/assemble-updater-manifest.mjs` 组装 `latest.json`
  （安装包改名 `token-usage-desktop_<ver>_x64-setup.exe` 免 URL 空格编码，签名内联）；Release
  以 **draft** 创建、正文取 `CHANGELOG.md` 对应段。updater 端点读**专用滚动 Release**
  `releases/download/desktop-latest/latest.json`——本仓库同时发 CLI，`releases/latest` 会被
  `cli-v*` 占据且没有 latest.json。滚动 Release 由 `release-desktop-latest.yml` 维护：
   `release: published`（仅 `desktop-v*`）时先由 `rolling-release-guard.mjs` 下载并校验当前
   `desktop-latest/latest.json`：按 semver 只允许**严格更新**的版本覆盖上传（旧版、同版跳过，
   tag 与清单版本不一致或当前清单损坏则失败关闭），再上传该版 `latest.json`（`--latest=false`），
   同时把该版安装包镜像为固定名称
   `token-usage-desktop-x64-setup.exe`（落地页 Windows 下载按钮的稳定链接指向它）。
   防降级避免补发旧 tag 时把滚动端点与固定安装包回退。draft 不含可下载清单与固定安装包，
   **publish 即人工放行闸门**；
  `hooks/use-updater.ts` 把清单缺失降级为「尚未发布更新清单」。
- **日常步骤**：bump 三处 version + CHANGELOG 顶部补节 → push main（CI 全绿）→
  `git tag desktop-v0.x.y && git push origin desktop-v0.x.y` → CI 出 draft → 操作者 publish。

## 10. 已知问题与兜底

- **托盘注册**：充分条件是**应用进程完整性级别 ≥ 任务栏进程**。从 explorer 启动天然满足；
  手动对 exe 打 High 标签只是历史兜底手段，不是安装或升级后的必做步骤。只有应用被低完整性
  父进程拉起时才缺托盘，此时降级为「关窗只最小化」并在监控盘顶部显示 `TrayNote`。
- **队列容量墙**：queue.jsonl 是只增的 last-wins 基线，超过 `read_tracker_file` 的 8 MiB 整读
  上限后监控盘改用 `read_tracker_tail` 聚合最新 2 MiB 尾部窗口（最近窗口数据完整，「总计」口径
  偏小），并在监控盘顶部显示 `QueuePartialNote` 警示条引导 `tokenusage reconcile`；不再静默
  降级为全空。
- **系统通知**：依赖系统通知管道；验收时先确认系统通知总开关（UAC 关闭 + 管理员 shell 的机器
  上尤其容易整体关闭）。窗口隐藏到托盘后按 D2 保留 60 秒低频刷新；通知判定前若快照超过 60 秒
  会先补拉一次，避免旧快照漏报。
- **macOS / Linux**：桌面版**推迟不立项**（2026-11-30 操作者决策）：本机数据查看由 CLI
  `tokenusage start` 本地查看器覆盖（`docs/local-viewer-plan.md`）；Tauri 出包可行性与
  「无 Mac 设备」的验证路径（GH Actions macos runner 编译 + 冒烟 + 截图、云 Mac 租用做交互
  验收、Developer ID 签名 ¥688/年）已评估留档，待真实验证过的常驻需求出现再启动。
