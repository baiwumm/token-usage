# 本地查看器（`tokenusage start`）

CLI 子命令：在本机起一个零依赖 node:http 服务，伺服监控 UI 并打开浏览器——
`http://127.0.0.1:<port>/t/<token>/`。与桌面端共享同一份监控 UI 源码
（`packages/monitor-ui`），数据面同源（`~/.tokenusage` 本地文件只读 + 子进程调 CLI），
三平台同一 npm 产物，无签名、无打包矩阵。

**定位**：按需**查看器**。前台进程，终端关了就停；托盘常驻、开机自启、后台通知、
自更新是桌面端（`apps/desktop`）的专属职责，本查看器不做。macOS / Linux 的
Tauri 桌面版推迟不立项（`docs/desktop-plan.md` §10），本机数据查看需求由本查看器覆盖。

## 1. 架构与共享

```
packages/monitor-ui          # 监控 UI 共享源码包（单一事实源，私有，不发 npm）
  ├─ src/components|lib|hooks  # 自 apps/desktop 迁入；纯逻辑测试随迁
  ├─ src/transport/            # ViewerTransport 接口 + Tauri/HTTP 两实现 + 能力位
  ├─ index.html + vite.config  # viewer SPA 入口，build → dist/
  └─ dist/                     # viewer 构建产物（gitignore；发版时复制进 CLI）
apps/desktop                 # Tauri 壳：main.tsx / app.tsx / styles + TauriTransport
                             # 托盘、自启、更新器、窗口几何 hooks 留在本层
packages/cli
  ├─ src/server/              # node:http 服务（纯 CJS，node --test）
  ├─ src/commands/start.js
  └─ vendor/monitor-ui/       # 发版时 CI 从 monitor-ui dist 复制（gitignore）
```

**transport 抽象**：hooks 不再直调 `@tauri-apps/api`，改从 context 取 transport。
接口保持与桌面 command 同形（`invoke("read_tracker_file", { relPath })`），迁移 diff
只动 import 与注入点，不动调用形状：

```ts
interface ViewerTransport {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  /** 仅 TauriTransport 提供（托盘联动事件）；HTTP 端 undefined。 */
  listen?(event: string, handler: (payload: unknown) => void): Promise<() => void>;
  capabilities: {
    tray: boolean;          // 托盘联动 UI（TrayNote、菜单事件监听）
    autostart: boolean;     // 设置里的「开机自启」项
    updater: boolean;       // 检查更新入口
    saveDialog: boolean;    // saveTextAs 走 OS 对话框（否则 Blob 下载）
    nativeNotify: boolean;  // 系统通知插件（否则 web Notification）
  };
}
```

- `TauriTransport`（apps/desktop）：包装 `invoke` / `listen` 与插件能力，全 true。
- `HttpTransport`（monitor-ui 内）：command 名 → endpoint 的映射（§4），capabilities
  除 `nativeNotify`（web Notification 仍可用）外全 false。

依赖预算零变化（rewrite-plan §4 不新增包）：node:http / child_process / fs /
crypto 全内置；monitor-ui 的依赖是 desktop 现有依赖的原位搬迁。

## 2. CLI 命令行接口

```
tokenusage start [--port <n>] [--no-open]
```

| 项 | 规则 |
| --- | --- |
| 端口 | `--port` > `TOKENUSAGE_VIEWER_PORT` > 默认 `8420`；被占用顺延 +1 找空闲；`--port 0` = 随机端口 |
| URL token | 每次启动 `crypto.randomBytes(24)` hex（48 字符），只在路径段生效；**不落盘**，进程退出即失效 |
| 浏览器 | 启动后打开默认浏览器（win32 `cmd /C start` / darwin `open` / linux `xdg-open`），`--no-open` 跳过 |
| 生命周期 | 前台运行，Ctrl+C 退出；不做 daemon（常驻是桌面端职责） |
| stdout | 打印最终 URL（含 token）、tracker 数据目录、退出提示 |

## 3. 数据面与能力矩阵

数据面与桌面端完全同构：`~/.tokenusage/tracker` 本地文件只读（8 MiB 整读上限、
2 MiB 尾窗、session sidecar 512 KiB 头窗语义照搬），CLI 子进程白名单调用，
零 Supabase、零云端契约依赖。

| 能力 | desktop（TauriTransport） | viewer（HttpTransport） |
| --- | --- | --- |
| 今日 / 7 天 / 30 天 / 全部、项目、会话、采集健康度 | ✓ | ✓ |
| 一键 sync / pause / resume / doctor / status / reconcile / project-profiles | ✓ | ✓（同一 run_cli 白名单） |
| 订阅限额 + 耗尽 ETA（`status --limits --json`，默认关闭） | ✓ | ✓（同一 run_cli 白名单） |
| 上下文固定开销（`doctor --context-health --json`，默认关闭） | ✓ | ✓（同一 run_cli 白名单） |
| 设备配对 / 绑定（首次开箱引导） | ✓（spawn 子进程轮询） | ✓（server 进程内直调） |
| CSV / PNG 导出 | OS 对话框 / 写 Downloads | Blob + `<a download>` |
| 通知（日报 / 阈值告警） | 系统通知（常驻） | web Notification（仅页面打开期间） |
| 托盘联动（菜单切换周期、托盘触发 sync 的状态回传） | ✓ | ✗（无托盘；页内操作是同步 await，无需事件回传） |
| 开机自启 / 更新器 / 窗口几何恢复 | ✓ | ✗（随 npm 升级；无窗口概念） |
| 链接打开 | Rust `open_url`（https 白名单） | 页内 `window.open`（无 endpoint） |

## 4. 本地服务契约（v1）

所有 API 在 `/t/<token>/api/` 前缀下；静态资源 `GET /t/<token>/` 与
`/t/<token>/assets/*`。除注明外请求/响应均为 JSON；错误响应统一
`{ "error": "<machine-readable>" }`。返回结构以 `packages/monitor-ui/src/lib/` 与
`packages/monitor-ui/src/transport/` 的共享 TS 类型为唯一事实源（`InstanceConfig` /
`CliRunResult` / `DeviceLoginPoll` / `AuthCode`），HTTP 层不做字段改写。

| # | 方法 路径 | 参数 | 返回 | 对齐桌面 command |
| --- | --- | --- | --- | --- |
| 1 | GET `/tracker-paths` | — | `{trackerDir, hostname}` | `tracker_paths`（hostname 改用 `os.hostname()`，跨平台） |
| 2 | GET `/tracker` | `file=<relPath>&mode=full` | `{text: string\|null}`；超 8 MiB → 413 `too_large`；文件不存在 → 200 `{text: null}` | `read_tracker_file` |
| 3 | GET `/tracker` | `file=<relPath>&mode=head[&maxBytes=<n>]` | `{text: string\|null}`（不存在 → `{text: null}`） | `read_tracker_head` |
| 4 | GET `/tracker` | `file=<relPath>&mode=tail[&maxBytes=<n>]` | `{text: string\|null, fileSize: number}`（不存在 → 200 体 `null`，对齐 `Option<TailRead>` = None）（tail 默认 2 MiB） | `read_tracker_tail` |
| 5 | GET `/instance-config` | — | `InstanceConfig\|null`（退役 host 过滤照搬桌面端语义） | `read_instance_config` |
| 6 | GET `/cli-info` | — | `{available, version\|null}` | `cli_info` |
| 7 | POST `/cli` | `{args: string[]}` | `CliRunResult` `{resolved, exitCode, stdout, stderr}` | `run_cli`（白名单同 §5） |
| 8 | POST `/open-tracker-dir` | `{which: "data"\|"logs"}` | 204 | `open_tracker_dir` |
| 9 | POST `/device-login/start` | — | 204；已在运行 → 409 `conflict` | `device_login_start` |
| 10 | GET `/device-login/poll` | — | `DeviceLoginPoll`（camelCase） | `device_login_poll` |
| 11 | POST `/device-login/cancel` | — | 204 | `device_login_cancel` |

CSV / PNG 导出与页内链接在前端自足（Blob 下载 / `window.open`），**无对应 endpoint**；
托盘相关（`update_tray` / `tray_status`）与保存对话框（`save_file_as` /
`save_to_downloads`）不进 v1。

错误码：400 `bad_request`（参数缺失/非法）· 403 `forbidden`（host/token/白名单/路径
逃逸拒绝）· 404 `not_found` · 405 `method_not_allowed` · 409 `conflict` ·
413 `too_large` · 429 `busy`（`/cli` 并发超上限）· 500 `internal`。

## 5. 安全守卫（硬性验收项）

1. **只绑 `127.0.0.1`**——启动即硬编码，不提供任何改绑选项；端口占用只顺延。
2. **Host 头校验**——仅接受 `127.0.0.1:<port>` / `localhost:<port>`（防 DNS rebinding），
   其余 403。
3. **随机 token 路径段**——`/t/<token>/` 前缀不匹配即 403；token 不落盘、不进日志。
4. **白名单三件**（照搬桌面端 Rust 守卫）：`file` 相对路径先过**精确文件
   白名单**（仅 UI 实际读取的 `queue.jsonl` / `session.queue.jsonl` /
   `queue.state.json` / `pause.flag.json` / `project.repos.state.json` /
   `logs/sync.log`——机密文件与数据同目录，落点检查拦不住，新文件须在
   guard.js 与 Rust `TRACKER_READ_ALLOWLIST` 同时登记），再兜底拒绝绝对路径
   成分与 `..`、解析后必须仍在 tracker 目录内；`/cli` 首元素限
   `sync` / `status` / `doctor` / `reconcile` / `pause` / `resume` /
   `project-profiles`（与桌面 `CLI_COMMANDS` 一致），flag 逐命令白名单
   （与桌面 `validate_cli_args` 同表；`status` 额外接受固定形态 `--limits --json`，`doctor` 额外接受固定形态 `--context-health --json`；`--out` / `--base-url` / `--watch` /
   `--anon-key-file` 一律拒绝），并发上限 2、超限 429 `busy`；
   `open-tracker-dir` 限 `data` / `logs`。
5. **静态伺服防穿越**——解析后的文件路径必须落在 dist 目录内；mime 白名单响应，
   未识别扩展名 403。
6. **方法与跨源**——仅 GET / POST，其余 405；不发送任何 CORS 头（同源消费）；POST 校验
   `Origin` / `Sec-Fetch-Site`，跨源写请求 403；API 响应 `Cache-Control: no-store`，并统一发送
   `Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`。

## 6. 测试与验收

| 层 | 内容 |
| --- | --- |
| 单测（`node --test`，随 CLI 包跑） | guard：Host/token/方法/三项白名单/路径逃逸逐条断言；tracker-io：`head_whole_rows` 边界用例逐条移植自 `apps/desktop/src-tauri/src/lib.rs` 既有 Rust 单测（含 0.4.2 的 newline 边界），8 MiB / 2 MiB / 512 KiB 上限语义；static：mime 与防穿越 |
| 集成（单测内起真实服务） | 随机端口启动 → token 页 200 → API 冒烟（tracker/instance-config/cli-info）→ 错误路径全码覆盖 |
| CI smoke | `ci.yml` CLI job（ubuntu + windows）：伪造 tracker 种子数据 → `tokenusage start --no-open --port 0` → 解析 stdout URL → 断言页面与 API → 结束进程 |
| 人工验收 | 本机（Windows）`pnpm build:viewer` 后运行 `tokenusage start --no-open`，对照桌面端过核心面：聚合数、项目、会话、采集健康、配对、导出、通知 |

## 7. 发版接线

- `release-cli.yml`：publish 前直接执行 `node scripts/admin/build-viewer.mjs`，由脚本构建
  `@token-usage/monitor-ui`（vite build）并复制 `dist/` → `packages/cli/vendor/monitor-ui/`
  （gitignore，不进 git 只进 npm 包，`files` 含 `"vendor/"`）。本地同逻辑命令：
  `pnpm build:viewer`。
- 版本：本地查看器已随 `tokenusage-cli@0.9.1` 发布；desktop 不因共享源码迁移单独发版，
  随下个功能版带出。
- 包体积（实测 2026-11-30，含 Maple Mono CN 字体后）：vendor 4 文件、落盘
  4.0 MiB（woff2 1.7 MiB）；JS gzip ≈ 462 KiB + CSS gzip ≈ 47 KiB，tarball
  增量 ~2 MB。首帧主题引导脚本与 body 主题类在 `monitor-ui/index.html`
  （镜像桌面端同款，含同 storage key），`viewer.css` 以 `@source` 显式
  覆盖 `src/` 与 `index.html`——改动壳文件时两处必须一起看。

## 8. 明确不做（v1）

daemon / 后台常驻与开机自启（桌面端职责）· 托盘 · 应用内更新器（随 npm）·
账号鉴权与远程访问（仅本机回环）· 多实例协调（第二个 `start` 得新端口新 token，
各自独立）· 非 127.0.0.1 绑定。
