# Changelog

本包（`tokenusage-cli`）的用户可见变更记录。发版时在顶部新增一节，
`## <版本号>` 行会被 release workflow 取作 GitHub Release 正文。

> 0.4.x 之前的条目为压缩摘要；细节与当时的验收记录见 `docs/cli-release.md`
> 与 `docs/archive/`。

## 0.14.1

2026-12-31。修复采集安全与增量读取，并同步最新定价种子：

- **来源采集失败关闭**：Amp / Qwen / Warp / rollout / JSONL / SQLite 来源快照在读取、
  解析或查询失败时抛错，不写队列、不推进游标，不再把部分读取误判成权威空快照；
  CodeArts Agent / SQLite 读取边界同步加固；
- **TeleAgent / DuMate 增量读取**：复用 OpenCode 增量 SQLite 游标，按数据库身份保存
  水位；解析成功后才推进，损坏库继续 fail closed；DuMate 保持 newest-copy 与
  `sourceUpdatedAt` last-wins 语义；
- **游标有界化**：来源游标增加容量与快照边界，避免长期运行无限增长；
- **定价种子**：同步 LiteLLM 最新快照（+281 模型、-5 移除、54 项重新定价），Web / CLI /
  monitor-ui 三份一致；历史行成本按新价重算；
- **工程清理**：移除已归档的一次性对账脚本及其测试；无契约 / DB 变更。

## 0.14.0

2026-12-28。新增本地来源 `lobsterai`（来源总数 73 = 70 本地 + 3 账户级，品牌合并后 70 项）：

- **LobsterAI 桌面端**：内嵌 DSH harness，读 Electron userData 下的
  `dsh-profile/sessions/**/session.v4.jsonl.zstd`（Windows `%APPDATA%/LobsterAI`、macOS
  `~/Library/Application Support/LobsterAI`、Linux `${XDG_CONFIG_HOME:-~/.config}/LobsterAI`，
  env `TOKENUSAGE_LOBSTERAI_HOME`），复用 DSH 增量内核（source/cursor `lobsterai`，别名
  `lobster-ai` / `lobster`），与 `dsh` / `quwork` 游标隔离；`kimi-k3.2-flash` 由 curated
  fuzzy `kimi-k3` 定价；不建项目桶（同 `dsh`）；
- **展示与文档**：Web / monitor-ui / 落地页登记 LobsterAI 的显示名、别名与 Logo
  （`lobsterai.png`，取自安装包 `resources/app-icon/512x512.png`）；来源墙 / README / UI 规范 /
  来源审计与计划 / CLI 契约中的来源计数统一为 73 raw / 70 canonical；零契约 / DB 变更。

## 0.13.1

2026-12-28。修 TeleAgent v3.4 采集（来源 `teleagent`，零契约 / DB 变更）：

- **TeleAgent v3.4 DB 面**：Windows 新版（v3.4.0-rc.1）把数据目录改到 XDG 布局
  `~/.local/share/TeleAgent/users/<owner>/`，日志不再写 `[cost]` 行，用量落到 OpenCode v1
  结构的 `teleagent.db`；新增 `resolveTeleAgentDbFiles` / `readTeleAgentDbMessages`，复用
  `readOpencodeDbMessages` + `parseOpencodeDbIncremental`，按实测口径（`total = input + output`、
  `contextUsage.categories` 之和等于 `input`、`reasoning <= output`）拆包含式 input/cacheRead
  与 output/reasoning，`session.directory` 补项目 `cwd`；
- **路径与兼容**：Windows 保留 `%LOCALAPPDATA%/TeleAgent/users` 旧位置并补 XDG 候选，
  macOS 也补 XDG 候选；旧日志解析器与 DB 面共存，`cursors.teleagent` 内状态互不覆盖。

## 0.13.0

2026-12-26。**新来源 2 个**（来源总数 72 = 69 本地 + 3 账户级，品牌合并后 69 项），全部本地直读、零凭据：

- `freecode`（Freecode 桌面端）：读 `~/.freecode/native/data/opencode/opencode.db`（OpenCode v2
  `session_message` + `session_v2`），复用 opencode 共享读取器与增量内核（source/cursor
  `freecode`，别名 `freecode-desktop` / `free-code`），项目归因走 `session_v2.directory`；
  `free` / `muse-ember` 保持 unpriced（成本 0 与行内 `cost: 0` 一致）。
- `quwork`（QuWork 桌面端）：DSH 内核参数化 `source` / `stateKey`（默认仍为 `dsh` /
  `cursors.dsh`，行为不变），读 `~/.qurwork-desktop-dsh/.dsh/sessions/**/session.v4.jsonl.zstd`
  （source/cursor `quwork`，别名 `qurwork` / `qurwork-desktop` / `quwork-desktop`）；
  `text_point_*` 积分表不读不换算；不建项目桶（同 `dsh`）。

同时：

- **欢迎屏来源清单**：`SUPPORTED_PROVIDERS` 对齐 `AUTO_SYNC_SOURCES` 的 72 项（移除过期的
  `Dots`，补上 Kimi、Qoder CN、Freebuff、Freecode、QuWork、CodeArts Agent、KinetAios、
  OpenSquilla、TeleAgent），并加数量/重名防漂移测试；
- **品牌与文档**：Web / monitor-ui / 落地页登记 Freecode 与 QuWork 的显示名、别名与 Logo
  （QuWork 含黑底白标亮色版 + 白底黑标暗色版）；README、UI 规范、成就方案、来源审计/计划与
  CLI 契约中的来源计数统一为 72 raw / 69 canonical；
- 仅来源与展示扩充，**零契约 / DB 变更**。

## 0.12.0

2026-12-19。**新来源 4 个**（来源总数 70 = 67 本地 + 3 账户级），全部本地直读、零凭据：

- `codearts-agent`（华为 CodeArts Agent）：读 `~/.codeartsdoer/codearts-data/opencode.db`，
  复用 opencode 读取器与增量内核，v1 `message` 与 v2 `session_message` 过渡期并存时按
  message 键折叠；口径为 opencode 六元组（input 不含缓存）。
- `kinetaios`（KinetAios）：读 `history.db` 的 `cost_log`，`tokens_in/out` 互不相交；
  **`amount` 是该行真实美元**，经内核 `costForEntry` 钩子写入 `total_cost_usd`，并登记为
  权威成本源（CLI / web / monitor-ui / web 的 `cost_source` 四处），读时定价不会覆盖账单。
  排除 `engine IN ('claudeCode','codex')`，避免与 claude/codex 源双计。
- `opensquilla`（OpenSquilla）：读 `sessions.db` 的 `usage_events`/`usage_event_items`
  （仅 `finalized`）；input 为含缓存的包含式，先拆出 cache read；reasoning 属 output 子集
  置 0 不双计；`event_id + ordinal` 去重，跨 Desktop/CLI 副本只计一次。
- `teleagent`（中国电信 TeleAgent）：按字节增量解析 `super-agent-server-*.log` 的
  `[cost]` 行；in 含 cacheRead 先拆；模型名按 request_id 关联 `GetModelCapabilities` 行，
  缺失记 `unknown`；成本恒 0 → 按读时定价估算；半行不推进游标、inode 变化/截断重读。

同时：

- **定价**：修 `packages/monitor-ui` 第三份定价副本的漂移（缺 `glm-5.4`），parity 测试
  扩到三份；新增 `scripts/admin/sync-pricing.mjs` 与每周 `pricing-sync` workflow（有差异才开
  PR，不自动合并）。**随本版首次重建种子：3,930 → 5,294 个模型**（+1,386 / -22 / 187 条调价，
  其中多数为图片与视频模型；种子变更会按新价重算历史成本）。
- **项目图标**：无自定义 Logo 的项目（含未归因组）由首字母改为文件夹图标，铺满 tile、
  无底色，与上传 Logo 一致。
- 仅来源与展示扩充，**零契约 / DB 变更**；`docs/sources-capture-audit.md` 已补 4 条口径与
  证据索引。

## 0.11.0

2026-12-18。**新来源 14 个**（来源总数 66 = 63 本地 + 3 账户级）：

- 复用 opencode 解析内核、带项目归因的四个：`qwenwork`（千问办公桌面端 SQLite）、
  `phanthy-code`（Phanthy Code SQLite）、`deveco`（DevEco Code SQLite）、
  `pi-desktop`（PI-Desktop SQLite `turns.usage_json`）；
- 独立读取器的五个：`loomy`（Loomy 桌面端 SQLite，包含式 input 拆出 cached）、
  `scix`（Scix 玻尔·科学空间事件溯源库 `brain.db`，按 `callId` join，disjoint usage
  不拆分、保持 unpriced）、`catpaw`（CatPaw 美团妙手 SQLite，忽略 `creditCost`、
  无工作区不写 `project_key`）、`office-raccoon`（Office Raccoon 商汤小浣熊事件流 JSONL）、
  `wps-comate`（WPS Comate `task-sessions/*.jsonl`，短名 `responseModel` 优先）；
- 复用既有内核的五个：`joycode`（JoyCode 桌面端 Codex fork rollout，复用 Codex 内核；
  pricing `reasoningIncludedInOutput` 补 `joycode`）、`free-pi`（Free Pi Pi 内核，与 `pi`
  零重叠）、`sclaw`（SClaw Pi harness，两根目录）、`deepai`（DeepAI Code Pi 内核，忽略
  恒 0 的 `usage.cost`）、`autoclaw`（AutoClaw 智谱澳龙，OpenClaw 同形，项目归因向上找
  仓库标记）。

均已接入 sync / init / status、Web 与 monitor-ui 的 label / logo、品牌资产与落地页
source wall；仅来源口径扩充，零契约/DB 变更。
- **勘误：`0.10.0` 条目里的 `doctor --context-health` 从未发布**。该诊断（`1cffd55`）在
  0.10.0 发版前已随上下文诊断卡片一起被 `0031dcb` 移除，0.10.0 的发布提交里既没有
  `context-health.js` 也没有对应参数，所以 0.10.0 的说明不必再提它。现在传这个参数会按
  未知选项拒绝：`Error: Unknown option: --context-health`，退出码 2。

## 0.10.1

2026-12-03。0.10.0 补丁：修 Pi 系列采集运行时报错。实装 0.10.0 的用户建议升级。

- **Pi / Prime Agent / Grok Build 采集中断修复**：`rollout.js` 的 JSONL 解析循环里，
  `for await (const record of physicalJsonlRecords(...))` 的循环变量与循环体内
  `const record = readEntry(entry)` 同名，同一块作用域内声明同名 `const` 让读取发生在
  TDZ 内，运行到首条记录即抛 `ReferenceError`，整源采集中止（`node --check` 语法合法，
  静态检查发现不了）。内部解析结果改名为 `parsedRecord` / `parsedUpdate`，覆盖普通
  Pi 会话、Pi 项目归因与 Grok updates 记录解析三处；走 `parseOmpLikeIncremental` 的
  OMP / OmO / StepCode 不受影响。新增回归测试
  `test/rollout-record-shadowing.test.js`。

升级说明：`npm i -g tokenusage-cli@0.10.1` 后跑一次
`tokenusage init --yes --no-integrations --no-open` 刷新运行时副本，再 `tokenusage doctor`
应全 OK。0.10.0 发布时该 bug 尚未修，装过 0.10.0 的机器需升到本版。

## 0.10.0

2026-12-02。新来源 + 本机诊断 + 一轮安全稳定收口，来源总数 52。零契约变更
（`docs/cli-contract.md` 的路径、字段与错误码未动），服务端无需同步升级。

- **新来源 4 个（来源总数 52 = 49 本地 + 3 账户级）**：
  - `qwen`：读 `~/.qwen/projects/**/chats/*.jsonl`，cached input 按子集口径、thoughts
    单独结算；
  - `amp`：按 thread JSON 采集，优先 `usageLedger.events`、缺失时回退 assistant
    message usage，支持 `AMP_DATA_DIR` / `TOKENUSAGE_AMP_HOME`；
  - `warp`：只读 Warp Agent SQLite（`WARP_DB_PATH` 或 macOS / Windows / Linux 常见
    路径），按 conversation id 做累计差值修正；
  - `stepcode`：读 `~/.stepcode/agent/sessions/**/*.jsonl`，复用 omp-like 增量解析与
    项目归因，reasoning 归入 output 不双计，无模型的 compaction 行跳过；三端同步
    step-5 定价（$1.00 / $2.70 / $0.10 per MTok，cache_write = input）。

  四个来源均已接入 sync / init / status、Web 与 monitor-ui 的 label / logo 与品牌资产。
- **`tokenusage wrapped`**：终端版年度用量回顾，复用本地会话分析 sidecar 输出年度总量、
  来源 / 模型榜单、月度趋势与最忙日；支持 text / json、年份选择与原子文件导出，只含
  元数据（不返回提示词、正文、文件内容或绝对路径）。
- **`reconcile --fix`**：安全校准路径——先预览漂移，`--yes` 二次确认后按设备令牌补传 /
  覆盖 / 零行撤回；写入前持 `sync.lock` 重读两端，写入后重新对账；队列与上传 offset
  不变，`--fix` 缺失时行为与旧版逐字一致。
- **`doctor --context-health`**：opt-in 只读诊断，测量 `CLAUDE.md` / `AGENTS.md` /
  `SKILL.md` / MCP 配置的固定 token 开销；只返回路径、字节数与估算值，不返回正文、
  不写队列、不上传，扫描有文件数与字节预算并报告截断。
- **解析器拆分（无行为变化）**：Command Code 解析器迁入 `src/parsers/command-code.js`，
  JSONL 读取统一走 `physicalJsonlLines` / `physicalJsonlRecords`（`maxRecordBytes`
  32 MiB，坏行跳过语义一致），移除残留 readline 与 Kiro JSONL 同步整读。
- **安全**：
  - zstd 解压上限前置到解码器（超限在分配前拒绝）：Zed BLOB 32 MiB、DSH 逐帧按剩余
    预算、Codex `.zst` 归档补 64 MiB 输入侧封顶；缺省 content-size 的损坏帧不再打穿
    sync 进程。
  - 本地查看器 `/api/cli` 逐命令限定 flag 形态（与桌面端 Rust 表同源），控制字符检查
    扩到 C0/C1 全段，子进程并发上限 2（超限 429 busy）。
  - tracker 桥接读取收紧为精确文件白名单（`queue.jsonl` / `session.queue.jsonl` /
    `queue.state.json` / `pause.flag.json` / `project.repos.state.json` / `logs/sync.log`），
    `config.json`、设备令牌等机密文件不再可经 webview 或查看器读走。
  - `config.json` 新建即 0600；machine-id 新铸写入接入 `config.json.lock` 完整串行化，
    锁内发现并发新铸 id 时收编而非覆盖。
  - 定价 overlay：`{overlay: null}` 合法缓存命中（无覆盖表实例不再每次 sync 外联）、
    两处缓存写盘改原子写、`__proto__` 键加固、LiteLLM 负价不入缓存且空表不覆盖磁盘缓存。
  - 调度器转义：systemd `ExecStart` 路径加单引号（`$HOME` 含空格不再被切碎），Windows
    VBS 模板双引号翻倍、含换行路径直接拒绝。
  - 查看器 409/退出/安全头：并发 `device-login start` 回 409、Ctrl+C 取消配对子进程并
    `closeAllConnections`、补 `Referrer-Policy: no-referrer` / `nosniff` / `X-Frame-Options`、
    跨源 POST 一律 403。
- **稳定**：
  - 队列排空四项——8 MiB 单行上限走 skip-scan（无 LF 巨行不再 O(N²) 撑爆内存）、
    批次去重键改 JSON（model / project 含 `|` 不再碰撞丢行）、`queue.state.json` 的
    NaN / 垃圾 offset 归零且队列截断时重置游标（不再永久卡死）、HTTP 413 先折半 limit
    重试同一 offset 再进隔离路径。
  - `sqlite-reader` 命中自身安全边界（30s 超时 / 50 MiB stdout）不再回退进程内
    `node:sqlite`，并补 `PRAGMA busy_timeout = 5000`。
  - 解析器时间戳统一走 `safeIsoString`，单条越界值不再让整源扫描中止、游标不落盘；
    `parseClaudeFile` 补齐尾行提交纪律，无尾换行文件不再每次全量重扫。
  - `prepublishOnly` 前置 `scripts/check-publish-vendor.js`：缺 `vendor/monitor-ui` 入口的
    残包不再可发布（`tokenusage start` 不会装上就报 assets missing）。

升级说明：`npm i -g tokenusage-cli@0.10.0`（Volta 机器用 `volta install`）后跑一次
`tokenusage init --yes --no-integrations --no-open` 刷新运行时副本，再 `tokenusage doctor`
应全 OK。新来源（qwen / amp / warp / stepcode）在升级前不会被采集。

## 0.9.1

2026-11-30。0.9.0 同日补丁：查看器观感与语义对齐桌面端。实装 0.9.0 的用户建议升级。

- **主题底色修复**：查看器 `index.html` 缺桌面端同款的首帧主题引导脚本与 body
  主题类（`bg-background` 等），亮色模式 body 落浏览器纯白而非 HeroUI 主题 token，
  且首帧有闪白；已逐字镜像并在暗/亮双态实测（暗 `oklch(0.12…)` / 亮 `oklch(0.97…)`）。
- **字体对齐**：补 Maple Mono CN 自托管字体（与桌面端同一 woff2 子集，1.7 MiB，
  unicode-range 逐字一致），整页等宽渲染与桌面端同貌；npm 包体积相应增大
  （tarball ~1.4 MB → ~3 MB）。
- **favicon**：补 logo 图标，浏览器标签页不再落默认图标。
- **缺文件语义**：tracker 文件不存在（如首次 pause 前的 `pause.flag.json`、全新
  机器）此前返回 500，现对齐桌面端 `NotFound → Ok(None)` 语义返回 200
  （full/head 体 `{text: null}`、tail 体 `null`），前端行为不变、服务端日志不再
  刷 500。

## 0.9.0

2026-11-30。新增 `tokenusage start` 本地查看器：本机起一个只绑回环的 HTTP 服务，在浏览器里
打开与桌面端同源的监控 UI（今日 / 7 天 / 30 天 / 全部、项目、会话、采集健康度、设备配对、
CSV/PNG 导出）。macOS / Linux 与 Windows 同一 npm 产物，无需桌面端即可查看本机采集状态
（`docs/local-viewer-plan.md`）。

- **`tokenusage start`**：`--port <n>`（默认 8420，占用顺延，`--port 0` 随机；环境变量
  `TOKENUSAGE_VIEWER_PORT`）/ `--no-open`。前台进程，Ctrl+C 退出即失效；不做托盘、自启与
  后台通知——常驻是桌面端（`apps/desktop`）的职责。
- **一次性入口**：URL 形如 `http://127.0.0.1:<port>/t/<token>/`，token 每次启动随机生成、
  不落盘、进程退出即失效；Host 头校验（防 DNS rebinding）+ tracker 路径逃逸拒绝 +
  CLI 命令白名单（与桌面端同一张表）三重守卫，零 CORS 头、仅回环绑定。
- **数据面只读**：tracker 文件整读 8 MiB 上限、队列容量墙自动降级 2 MiB 尾窗（语义与桌面端
  逐条对齐）；`run_cli` 仅放行 sync / status / doctor / reconcile / pause / resume /
  project-profiles；设备配对走服务进程内桥接。
- **UI 与桌面端同源**：共享包 `packages/monitor-ui`（本版起监控 UI 源码自 `apps/desktop`
  迁出共享，桌面端行为零变化）；托盘联动、开机自启、应用内更新在浏览器查看器中自动隐藏。

## 0.8.0

2026-11-26。新增 freebuff（Freebuff CLI / codebuff 后继）账户级用量采集，账户级
来源语义全链路覆盖三源。服务端需先应用 freebuff 的 token_sessions CHECK 迁移
（`20261126000000`）并部署含配套 web 改动的版本（本仓库 main `392532f` 起）；
旧服务端 + 新 CLI 组合同样安全——freebuff 只产出普通小时桶，无新 ingest 字段。

- **新来源 `freebuff`**：Freebuff CLI 本地只有会话客户端投影、无 token 消耗记录，
  用量取自 web 控制台 `GET freebuff.com/api/web/usage-summary`（Bearer = CLI 自身
  钥匙串令牌，Windows 凭据管理器条目 `freebuff-cli/<credentials.json 路径>`，
  PowerShell CredRead 读取；macOS / Linux 暂不支持，视为未配置）。
- **严格 opt-in**：`TOKENUSAGE_FREEBUFF_USAGE=1` 显式开启后才拉取；未开启 / 未装
  freebuff / 未登录 / 钥匙串不可读 → 探测失败静默跳过、零请求零报错；401/403 →
  重读钥匙串重试一次，再失败跳过本源且不动既有数据。轻量后台 sync 不跑本源。
- **日粒度精确值**：`lifetime.days[]`（账户本地时区日键，滚动 365 天窗）逐日写一
  桶：`hour_start = <date>T00:00:00.000Z`、model=unknown（接口无逐模型/逐会话
  token 拆分）、input=日总量、conversation_count=0；变更日才追加，窗口外旧日永
  不清零。跨设备同账号靠账户级整行 MAX 去重收敛。
- **首次采集回填**：第一个 sync 直接回填窗口内全部活跃日（本机实测 20 日
  358,324,098 tokens，逐日与控制台一致）。
- **积分面不导入**：接口的 `sessionCharges` / streak / costUsd（「省了多少钱」营
  销口径）均不入库，维持 `docs/sources-capture-audit.md` §2 双平面铁律。

## 0.7.1

2026-11-22。修复 0.7.0 的 overlay 磁盘缓存与 status 可观测缺口（真机验证时发现）。

- **磁盘缓存从未写入**：`ensurePricingOverlay` 的 `cachePath` 无默认值，sync 钩子只传
  `baseUrl`——每个 sync 都重新拉取且缓存文件不落盘（功能可用但 24h 缓存承诺未兑现）。
  现默认写入 `~/.tokenusage/cache/pricing-overlay.json`，24h 内的 sync 只读缓存不重拉。
- **`status --json` 的 overlay_\* 字段恒为 null**：overlay 拉取在 sync 进程内，status
  读不到。现在 status 前从磁盘缓存水合（`hydratePricingOverlayFromDisk`，零网络 I/O），
  $0 成本的「未拉到 overlay」与「本来就没价」分诊承诺兑现。
- 单测补水合三态（有效缓存/缺失/损坏）与默认路径形状。

## 0.7.0

2026-11-22。新增远端定价 overlay（`docs/cli-contract.md` §2.16）：curated 价目修正
不再依赖 CLI 发版，改到实例自有数据库的一行数据编辑，采集机下次 sync 即生效。
服务端需先应用迁移 `20261122000000_token_pricing_overrides.sql` 并部署含新端点的
web（写入面见 `docs/deploy-guide.md`「远端价目表」）；**不建表 / 空表 = 行为与本版
本之前逐字一致**。

- **新端点接入**：`GET /api/functions/token-usage-pricing`（公开只读）返回与打包
  `curated-overrides.json` 同构的覆盖文档 + 不透明 `revision`（同内容同值，可核对
  各机看到同一份价目）。
- **叠加优先级**：云端 overlay > 打包 curated > litellm（打包 seed 兜底）。键并集
  合并，同键以云端整条覆盖；fuzzy 为云端条目前置，保证云端修正不被旧前缀匹配遮蔽。
- **采集永不因价目失败而失败**：sync 周期按独立 24h 磁盘缓存节奏拉取
  （`~/.tokenusage/cache/pricing-overlay.json`）；拉取或校验失败沿用 last-good，
  无缓存时静默回落打包 curated。
- **可观测**：`status --json` 的 pricing meta 新增 `overlay_revision` /
  `overlay_source` / `overlay_entries` / `overlay_fetched_at`，$0 成本可区分「未拉到
  overlay」与「本来就没价」。

## 0.6.6

2026-11-19。定价数据补齐：匿名免费预览与免费 SKU 不再显示为未定价。零契约变更
（`docs/cli-contract.md` 未动，队列字段与桶主键不变），服务端无需同步升级。

- **免费预览模型按 $0 计**：`space-bunny` / `union-alpha` 是匿名免费预览模型，现在显式
  定价为 0，不会按 MiniMax M3.1 Flash 等付费 SKU 估算。
- **dsh 免费后缀**：`mimo-v2.6-flash:free`、`conatus-free` 等 DeepSeek Harness 的
  `:free` / `-free` 模型按 0 计，与 Cline/OpenCode 的 free 后缀规则一致。
- **三端同步**：web、CLI、桌面端的 curated 定价数据与 matcher 同步；仪表盘读时定价在
  web 部署后立即生效，CLI 本地 `status` / `doctor` 的定价口径随本版本更新。

## 0.6.5

2026-11-19。来源口径卫生：Trae 本地与账户级互斥，Kiro CLI 估算值显式标记。零契约变更
（`docs/cli-contract.md` 未动，队列字段与桶主键不变），服务端无需同步升级。

- **Trae 本地与账户级互斥**：`trae-cn` 账户级 API 与本地 `trae` 描述同一批会话，同时开启会在
  仪表盘双计（展示层都合并成 "Trae"）。现在本地存在 `Trae` / `TRAE SOLO` / `Trae CN` 数据库且
  `trae` 源启用时，跳过账户级 API 并打印一行说明；本地逐请求口径优先。
- **Kiro CLI 估算标记**：SQLite 的 `user_prompt_length` / `response_size` 与字符回退都是
  chars/4 估算，现在随桶携带 `usage_precision: "estimated"`；session 文件带真实
  `input_token_count` / `output_token_count` 时仍优先真实值，且一个桶不再包含估算贡献时清除标记。

## 0.6.4

2026-11-19。Trae 采集口径改为逐请求，修正 agent 工具循环下 10 倍以上的系统性少计。零契约变更
（`docs/cli-contract.md` 未动，队列字段与桶主键不变），服务端无需同步升级；升版后首次 sync 会重建
全部 `trae` 桶并由既有 last-wins 覆盖云端历史值。

- **逐请求优先**：`server_history_info` 的 `source='llm_default'` 每次模型请求一行，
  `extra_info.exact_prompt/output/reasoning/total_tokens` 是权威计数；`chat_turn.context.token_usage`
  只保留一轮里最后一次请求（`last_turn_total_tokens`），agent 工具循环中十几次请求只记最后一次。
  本机实测同一时段 7,827 次请求 11.6 亿 token vs 558 轮 8,621 万。准入校验：semantics 必须为
  `provider_raw_usage_completion_includes_reasoning`、`exact_usage_v1` 必须为 `chat_completion`、
  `prompt + completion == total`、`reasoning <= completion`，异常行计入 `recordsSkipped`。
- **按会话兜底**：某会话没有任何可用逐请求行时回退 `chat_turn`（本机 2 个 CN 旧会话；国际版/
  `TRAE SOLO` 旧构建只写 `token_usage` 总数、没有 `exact_*` 分项的会话仍按轮级口径）。同一会话
  绝不混算；被逐请求覆盖的会话会显式回撤旧的轮级贡献，避免重复计数。
- **账本升级**：`TRAE_CURSOR_VERSION` 2 → 3，旧账本无法回撤，首次 sync 清空并重建 `trae` 桶。
  旧构建的请求行在 SQL 层排除，不再刷 "unsupported usage metadata" 警告。
- **隐私不变**：只在 SQLite 内投影 token 计数与模型名，prompt、消息、标题、路径不出库；
  SQLCipher 快照读取与重试语义不变。

## 0.6.3

2026-11-17。运行时副本漂移自愈：全局 `npm i -g` 升级后，`<trackerDir>/app` 里那份给钩子与计划任务兜底的
运行时副本不再停在旧版本。零契约变更（`docs/cli-contract.md` 未动），服务端无需同步升级；对账基线
（`queue.jsonl` last-wins）与队列文件格式不变。

- **自动运行的 sync 会自愈陈旧副本**：`<trackerDir>/app` 此前只由 `tokenusage init` 刷新，全局升级后它
  一直停留在旧构建——写死的默认生产域、旧 legacy-host 表——而唯一在跑的比对（`doctor`）是个非致命
  warn。现在自动口味（计划任务、notify、watch）的 sync 在采集前比对副本标记与 CLI 版本，不一致就
  就地重装。重装走 staging + rename，用 `appDir.refresh.lock` 防并发，崩溃遗留的锁 5 分钟后自动
  回收；`TOKENUSAGE_SKIP_LOCAL_RUNTIME_COPY=1` 仍然跳过。无漂移时只多一次 stat + marker 读取，刷新
  失败只记日志、绝不让每小时采集失败。副本比 CLI **新**不算陈旧（刷新等于降级）。
- **`doctor` 的 `runtime.copy` 从 warn 升为 fail（critical）**：陈旧副本意味着计划任务跑的是旧代码。
  详情会写明下一次自动 sync 会自愈，或手动 `tokenusage init`。
- **`status` 显示副本版本**：文本模式多一行 `- Runtime copy: v0.6.2 (up to date)`，`--json` / `--light`
  多一个 `runtime_copy` 字段（`path` / `version` / `installed_at` / `ready` / `cli_version` / `stale`），
  陈旧时直接标 `STALE`。
- **启动契约统一为「谁新用谁」**：五个 spawn 点（计划任务 VBS/sh、notify 钩子、OpenClaw hook、
  OpenClaw session plugin、sync 的 auto-retry 子进程）此前各自手写「marker 存在 + 拷贝文件存在」
  的探测链，只有 Windows 计划任务那一支例外——它只判 `FileExists` 就烤死一个入口。现在所有点共用
  `lib/runtime-launch.js`：运行时副本在 `.runtime-ready` 里声明版本，已安装包在自己的 `package.json`
  里声明版本，高者胜，平手给已安装包（npm 是升级来源），无 marker 的副本不是候选，两路皆无才退回
  `npx`。计划任务只负责 `node sync-entry.js sync --from-scheduled`，仲裁收敛到生成的 resolver
  入口；VBS 不再点名任何 CLI 文件，`nvm` 全局前缀切换也不会再打偏。CommonJS 生成脚本内联这份
  lib，OpenClaw session plugin 是 ESM，改为写入同目录 `launcher.cjs` 再 import。

## 0.6.2

2026-11-17。仅元数据与文档：包页可发现性优化，零代码、零契约变更，已安装的采集端无需升级。

- **`homepage` 指向官网**：从 GitHub 子目录改为 `https://www.token-usage.cc`，npm 页面的
  主页入口直接落到站点。
- **`description` 重写**：明确覆盖 Claude Code / Codex / Cursor 等 40+ 工具与
  「一个账号、多台设备、自己的 Supabase」，替换原先偏内部的 “collector” 措辞。
- **`keywords` 扩充**：补 `claude-code` / `token-tracker` / `ai-cost` / `cost-tracking` /
  `observability` 等真实搜索词，移出无语义的单字 `token`、`usage`、`ai`。
- **README 改为英文主文档**：npm 页展示英文安装、命令与隐私边界；完整中文版移到
  `packages/cli/README.zh-CN.md`，两处互链。

## 0.6.1

2026-11-17。生产实例域名迁移配套：默认实例切换 `app.token-usage.cc`（操作者放行）。零契约
变更（`docs/cli-contract.md` 未动），自托管服务端无需同步升级。

- **`DEFAULT_BASE_URL` 换域**：新安装与未自定义实例的默认指向 `https://app.token-usage.cc`。
- **旧生产域名自动归位**：上一代生产域与更早的预发布域进 `LEGACY_TOKEN_USAGE_HOSTS`，配置里
  指向它们的存量安装视为未设置，自动落到新默认域；持久化的 `dashboardUrl` 同样归位，避免
  「Dashboard:」提示与 `doctor` 残留死链。
- 设备令牌与配对状态不受影响（同一 Supabase 后端，令牌不绑域名）。

## 0.6.0

2026-11-15。来源覆盖面的补齐 + 采集可诊断性。零契约变更（`docs/cli-contract.md` 未动），
服务端无需同步升级；对账基线（`queue.jsonl` last-wins）与队列文件格式不变。

- **`doctor` 新增 `sources.coverage`**：按 30 天窗口列出每个来源的最新小时桶、桶数与 token
  数，并把超过 7 天没有新行的源单列为 `silent`；只有整条队列都超过 7 天才降为 warn——闲置
  工具正常停写，与解析器坏掉外观一致，必须由人判断。此前回答「这个来源到底采到没有」只能
  临时扫队列。
- **WorkBuddy 限额接入 `status --limits`**（`workbuddy` / `workbuddyAi` 两个键）：国内版与
  AI 国际版各走自己桌面端的本地计费代理（wbipc），互不借用对方的 socket；订阅窗口取自配额
  汇总，奖励 credits 不算配额窗口；provider 预算耗尽时 abort 会拆掉 IPC socket。plan 标签
  原样透传（`Ultimate` / `Advanced` / `STANDARD` / `Free`），共享的 Title-Case 归一化会把
  `Free` 吞掉，因此与 grok / commandCode 同路跳过。
- **prime-agent 进入源注册表**：解析器早已存在但 id 没注册，`--source prime-agent` 直接报未知
  id，auto / background 同步也整源跳过，只有不带筛选的手动 `sync` 才采得到。同时补
  `astudio → acode` 别名——CLI 里集成叫 AStudio，`acode` 只是采集器 id。
- **修复 `sync --source <id>` 实际未限制扫描**：手动单源同步此前只校验了 id，随后仍然遍历全部来源
  （`--json` 里恒定 ~32,000 parsed files、固定 ~1.8s 底噪）；真正的源筛选只对带 `--auto` 的 hook/
  重试生效。现在 `--source` 也收窄扫描范围（本机实测 `--source kiro` / `--source zed` 从 31,785 个
  文件 / 1.8s 降到 0 个 / 0.4s），且单源运行不再跑跨源修复——这些修复会用解析到的文件集重建
  队列行，只喂一个来源可能把其它来源的桶当成过期数据。全量 `sync` 行为不变。
- **`sync --timing`**：打印扫描 / 上传 / 会话三段的耗时，长会话机器的慢环节不再靠猜。
- **旗标解析收敛为声明式 spec**：未知旗标统一走 `UsageError`（退出码 2），`--json` 下错误
  面与成功面同构；`project-profiles` 的请求补超时，避免桌面端调用挂死。
- **内部重构（无行为变化）**：八套 limits 的重复原语收敛到 `lib/limits-core`；队列抽排与
  批次读取、Codex / Grok / Zcode / Mimo / Droid / legacy 修复族各自拆成独立模块；`fs` 调用
  统一到 promises 版。

升级说明：无需任何动作，随下次计划任务自动生效。想让运行时副本也拿到本版，跑一次
`tokenusage init --yes --no-integrations --no-open`，随后 `tokenusage doctor` 应全 OK。

## 0.5.5

2026-11-11。新增只读子命令 `tokenusage project-profiles`（契约 §2.13），供桌面端伴生工具
读取 web 上编辑的项目显示名 / logo / 仓库。零破坏性变更：现有子命令行为、对账基线与队列
格式均不变，服务端只需部署含该 series 的版本（否则 CLI 报 `Unknown account series`，
桌面端静默降级）。

- **新增 `tokenusage project-profiles`**：不带参数，凭证解析与 `sync` 同一条路径（运行时
  配置 → `cloud-device-token` 文件，自定义 base 需配 anon key），把账号的项目档案以**单行
  JSON** 打到 stdout（`{"profiles":[{project_key, display_name, repo_url, repo_source,
  detected_repo_url, manual_repo_url, repo_hidden, logo_url, logo_upload_url}]}`）。诊断信息
  一律走 stderr + `UsageError`（退出码 2），stdout 始终保持可解析。
- **桌面端消费方式**：桌面经 `run_cli` 捕获该行并解析，挂载时与每 5 分钟刷新一次，用于把
  项目列表 / 项目详情的显示名、logo、仓库链接对齐 web；未配对、HTTP 失败或旧 CLI 均静默
  降级为队列 key + 字母方块，界面不空。

升级说明：装完即生效（无迁移动作）。Volta 托管的机器升级要跑 `volta install
 tokenusage-cli@0.5.5`（`npm i -g` 只更新 image-dir 副本，`volta run` 仍解析 packages
副本，见 `docs/cli-release.md` §十三/§十四）。

## 0.5.4

2026-11-09。tracker 目录写入被拒时的可诊断性与降级。零契约变更，服务端无需同步升级；对账
基线（`queue.jsonl` last-wins）与队列文件格式不变。

- **原子写的临时文件创建加短重试**：Windows 上过滤驱动或上一轮释放的收尾窗口会让 `*.tmp`
  创建偶发返回 `EPERM`/`EBUSY`；此前 `writeFileAtomic` 直接抛出，桌面端「立即同步」「暂停
  采集」以一行裸 errno 中断。现在与 `sync.lock` 同策略（3 × 150 ms），耗尽后才原样上抛。
- **写入失败附带可读提示**：`EPERM`/`EACCES`/`EBUSY`/`EROFS` 时错误挂一行
  `Hint: Cannot create files in <目录> (<code>) …`，点明「进程权限或完整性级别低于该目录」并
  给出处理方向；`bin/tokenusage.js` 打印 `Hint:`，桌面端 Alert 直接可见。
- **`pause` 标志改走 `writeFileAtomic`**：原先手写 `<file>.<pid>.tmp`，没有任何保护；
  `resume` 的 unlink 失败同样附带 hint。
- **skip 标记写入失败不再致命**：锁没拿到时若 `sync.skip.json` 写不进去，仍输出同义的
  `Sync skipped: … (<code>)` 并以 exit 0 结束——标记缺失只影响可观测面，不会把一次「跳过」
  升级成崩溃。

升级说明：无需任何动作，随下次计划任务自动生效；桌面端「立即同步 / 暂停」遇到这类拒绝时
从裸崩溃改为可读错误。

## 0.5.3

2026-11-09。同步锁稳健性 + 上游命令名残留清理。零契约变更，服务端无需同步升级；对账基线
（`queue.jsonl` last-wins）与队列文件格式不变。

- **sync.lock 瞬时创建被拒不再裸崩**：Windows 上过滤驱动或上一轮释放的收尾窗口，会让锁文件
  名的创建偶发返回 `EPERM`（或共享冲突的 `EBUSY`）——此前只把「名字已存在」（`EEXIST`）当作
  被占用，其余错误码直接抛出，桌面端「立即同步」会以一行裸 errno 中断。现在这两个错误码先
  做一轮短重试（3 × 150 ms，多数瞬时态自愈），仍未拿到锁则归入既有的「锁不可得」语义：写
  `sync.skip.json` 标记（`lock_busy` + 可读 detail）、正常退出，采集不被打断，持久性损坏也
  保持可观测。活锁持有者仍然只走 `EEXIST` 路径，行为不变。
- **上游 `tracker` 命令名残留清理**：`device-login` 的配对码过期提示此前让用户 re-run
  `tracker device-login`，而本 fork 的二进制叫 `tokenusage`——照着敲会得到「命令不存在」；
  源码内同类残留（注释里的 `tracker sync` / `tracker status` 等）一并改正，branding 守卫
  测试锁死回潮。

升级说明：无需任何动作，随下次计划任务自动生效；修复对桌面端「立即同步」立竿见影
（下一版桌面端随附的 CLI 同理）。

## 0.5.2

2026-11-08。上传队列防线：彻底消除「毒批/超大批次导致队头永久卡死」类故障。零契约变更，
服务端无需同步升级；对账基线（`queue.jsonl` last-wins）与队列文件格式不变。

- **上传行白名单重组**：`sanitizeBucketForUpload` 从「整行展开」改为按契约字段重建——
  生产者私有附加字段（`queuedKey` 指纹、解析器暂存字段等）不再上车，单一未知大字段无法
  再把请求体推向 1 MiB 上限；计数器钳制到 `Number.MAX_SAFE_INTEGER`，超界值不再换来
  确定性 400。
- **桶批字节预算**：`readQueueBatch` 在 512 KiB 原始字节处切批（会话通道 500 KiB 预算的
  同款先例），行数上限不再是唯一闸门。
- **400/413 连败逃生阀**：同一批次偏移连续 3 次收到 400/413（计数持久化在
  `queue.state.json`，跨进程累计）后，该批隔离到 `queue.quarantine.jsonl` 并推进偏移——
  从「无声卡死」降级为「有声丢弃」，`tokenusage reconcile` 会把这些键持续报为 drift 供
  人工判断；401/403/5xx 仍走常规退避重试，任意成功即清零计数。
- **models 省略可见**：sync 摘要新增「models omitted on N」计数（>32 模型或单模型恒等式
  失败而丢弃模型明细的会话数），这类会话此前静默按 0 计成本。

升级说明：无需任何动作，随下次计划任务自动生效；若历史上已有卡死批次，升级后第一轮
`sync` 即触发逃生阀完成隔离（检查 `queue.quarantine.jsonl` 并按需人工处理）。

## 0.5.1

2026-11-06。修复 Windows 计划任务在非提升权限安装下的静默降级 + `doctor` 新增计划任务自检。
零契约变更，服务端无需同步升级。

- **修复 Windows 计划任务注册**：`<LogonTrigger>` 缺少 `<UserId>` 时 `schtasks` 按「任意用户」解析，
  非提升权限的 `/Create /XML` 直接返回 `Access is denied`，整份定义被丢弃、退回纯 `-SC HOURLY`
  ——丢掉 `StartWhenAvailable` 睡眠后补跑、登录补采、失败重试与无限运行时长。现在登录触发写入
  当前用户；注册失败时先重试「无登录触发」的完整定义（保留补跑/重试/无限时长），再不行才退回
  纯每小时，摘要按原因区分 `logon_trigger_rejected` 与 `xml_rejected`。
- **`doctor` 新增 `schedule.registered` 自检**：读取已注册的计划任务（Windows 用
  `schtasks /Query /XML`，macOS/Linux 检查 launchd plist / systemd timer），发现降级定义或未注册
  直接告警并提示重跑 `tokenusage init`；检查项从 16 项增至 17 项。
- **升级提示**：0.5.0 在 Windows 上装过的机器升级后重跑一次 `tokenusage init --yes`，让计划任务
  换成带当前用户的完整定义，再用 `doctor` 确认。

## 0.5.0

2026-11-06。定价数据刷新 + WorkBuddy 项目归属 + 仓库地址上报（契约 v3）。服务端需先部署项目仓库
接口（`token_project_repos` / `ingest` 的 `projects` 字段）；旧服务端下仓库上报按「未支持」跳过，
其余功能不受影响。

- **定价数据重建**：两份 `seed-snapshot.json`（web + CLI）从 LiteLLM 上游重新生成
  （`generated_at` 2026-05-26 → 2026-11-06，2284 → 3930 个模型：新增 1996 / 删除 350 /
  调价 264）。费用在读取时现算，历史费用会随新价目变化。
- **WorkBuddy 项目归属**：项目 pass 与总量 pass 使用同一模型表达式，项目桶因此能与小时桶
  同键拆行（项目行 + 未归因余量）。状态新增 `projectAttributionVersion: 2`：升级后第一次
  同步只重扫 WorkBuddy 的项目游标并丢弃无 model 的旧项目桶，总量游标与对账基线不变，
  历史由项目 pass 自行回填。
- **仓库地址上报（契约 v3）**：`ingest` 新增可选 `projects` 数组。CLI 只上报 github.com /
  gitee.com 的规范地址，按 `project.repos.state.json` 的已确认状态差量上报；`null` 清除
  本设备此前上报的值；未确认（旧服务端的 400 / 404 / 405）视为未支持，条目留待下次同步。
  上报失败只记日志，不影响本次同步结果。
- **文档修正**：契约 §2.4 的归因覆盖表（WorkBuddy 已覆盖、`dsh` 未覆盖）；`/projects`
  口径说明不再引用过时的 77%；部署指南补充 0.5.0 的收益说明。

## 0.4.7

2026-11-05。CLI 输出面批次，零契约变更，服务端无需同步升级：命令自报设备身份 + 采集结果摘要补全。
一个账户有两台采集机（家机 / 公司机），而 `status` / `sync` 的输出正是被贴进发版清单与工单的
那段文字——以前它从不说「我是哪台机器」，也不说「传了多少 token」，于是「本机」与「另一台」
在文档里混成一团（`docs/cli-release.md` §四与§五之间「本机」的指代就翻转过一次）。

- **每条命令自报设备身份**：`status` / `sync` / `upload` / `reconcile` / `doctor` / `init`
  的文本输出都带一行 `- Device: <hostname> #<machine_id 前 8 位> (id <device_id>)`，未配对时
  显示 `(not paired)`；`reconcile` 另加 `Local device:` 与 `Cloud device:` 并列。
  设备名规则与契约 `docs/cli-contract.md` §2.2 一致（打印的是**默认名**；仪表盘里改过的
  云端当前名不改变这个稳定标识）。
- **`status --json` 新增 `device` 块**：`name` / `hostname` / `machine_id` / `device_id`；
  `--light` 表格新增 `Device` 与 `Device ID` 两行。
- **`doctor` 新增 `runtime.device_identity` 检查**：有 `machine_id` 记 OK，缺失记 warn；
  检查项数由 15 增至 16。
- **`sync` 摘要补全**：新增 token 数（`Uploaded: 2 rows (23,604,640 tokens), 0 skipped`）、
  会话数、积分、耗时、失败原因；会话上传原本单独打一行且排在汇总之前，现并入汇总。
  摘要抽成纯函数 `buildSyncSummaryLines` 以便单测。
- **数字统一千分位**：文件数 / 行数 / token 数按 `1,234` 输出。
- **自动运行日志**：`sync.log` 的 JSONL 补 `tokens` / `credits` / `sessions_uploaded` /
  `sessions_skipped` / `duration_ms` 字段（纯追加，不改既有字段）。
- **`upload` 命令**：加 `- Device:` 与 `- Credits in this upload:`。
- **身份种子回退**：`uninstall --purge` 删掉 `~/.tokenusage` 后，purge 存活的
  `~/.config/tokenusage/machine-id` 仍能恢复 `machine_id`，命令依旧认得出这台机器。
  身份计算全程只读，不生成也不改写 id。

## 0.4.6

2026-11-05。上游对齐补丁 + 限额面板落地：Cursor cache-only 行、Qoder credits/准入/时间戳、
Trae CN 双目录，Qoder Desktop 0.4.x 的限额改读本机 `main.log` 快照（带 provenance），
`status --limits` 首次把 18 家限额读数暴露出来。无契约变更，服务端无需同步升级。

- **Cursor 准入按 token 分量判断**：CSV 行改用 input / cache write / cache read / output 四列
  判断是否有用量，`Total Tokens=0` 的 cache-only 行不再被丢；0-token request-only 行仍按
  A8 决策不入库（会把 bot/automation 计成对话、凭空造出活跃日）。
- **Qoder credits 与准入**：credits 取 `credits` / `original_credits` 较大值；`billable:false`
  但 credits>0 的 0.4.x 行不再被丢；坏时间戳（> 8.64e15）按行丢弃，不再中断整源。
- **Trae CN 账户级目录**：同时发现 `TRAE SOLO CN` 与 `Trae CN`，优先已安装目录。
- **Qoder Desktop 0.4.x 限额快照**：扫 `main.log` 的 `[Auth] [AccountUsage]` 摘要
  （bundle-id 与旧 `Qoder[CN]` 两种布局、单文件逆向 8 MB 分块、7 天新鲜度、跨文件取最新行、
  旧 `renderer.log` 保留为回退），`cached_at` 记录快照自身观测时间而非读取时间。
- **`status --limits`（新增）**：opt-in 渲染 18 家 provider 的限额行（plan + 各窗口 +
  credits + provenance 的 source/stale/年龄），`--json` 输出 `limits` 键；默认 `status`
  仍是纯本地快路径。
- **文档校正**：Cursor CSV 的 Cost 列实际未接线（成本仍按 token × 定价估算），
  `docs/sources-capture-audit.md` 里 reported-first 的错误表述已改正。
- 回归测试：`qoder-log-limits`（7 例）、`status-usage-limits`（5 例），CLI 共 244 例全绿。

## 0.4.5

2026-11-04。一轮审计修复：`sync` 读队列时把契约 v2 的项目拆分行压回余量行、随后照旧推进
上传偏移，被归因的用量会永久丢失；上传确认、Windows 隐藏启动器编码与首同步统计也各有一处
缺陷。无契约变更，服务端无需同步升级。

- **队列批次不再丢项目行**：`readQueueBatch` 的去重键原来只有 `source|model|hour`，
  契约 v2 的拆分行（同键不同 `project_key`）会被合并成余量行并随偏移推进永久丢失；
  现键含 `project_key`，每行独立上传。
- **拆分行按服务端 basename 身份合并**：写出/合并项目拆分行时统一走共享的
  `lib/project-key.js`（`basenameKey()`），与服务端请求去重口径一致；同名不同 owner 的
  仓库不再互相覆盖。`reconcile` 对旧的 `owner/repo` 行做同样的归一，避免把正常数据报成漂移。
- **上传确认后才推进进度**：`ingest` 需响应含 `inserted` + `skipped`、session 上传需含
  `sessions_upserted` + `sessions_skipped`，才推进队列偏移 / watermark；未确认的 2xx
  响应按失败处理，下次 `sync` 重传而不是静默跳数据。
- **Windows 隐藏启动器改 UTF-16LE + BOM**：`run-sync-hidden.vbs` 按 wscript 期望的编码
  写入，含非 ASCII 字符的安装路径不再乱码或被截断。
- **首同步统计修正**：`init` 的首次同步统计跳过 `kind` 控制行，并把 `project_key` 纳入
  last-wins 键，项目用量不再被余量行盖掉。
- 回归测试：拆分行往返、basename 归一、VBS 编码、未确认 2xx 不推进偏移/watermark。

## 0.4.4

2026-11-04。契约 v2 落地：小时用量桶按项目名拆行（`project_key`），项目键向上回退到真实
项目目录；新增 DeepSeek 余额/状态卡、`status --json` 的计价出处块、`doctor` 计价覆盖自检；
curated 定价扩到 191 条，Cursor / Kimi / Grok 限额卡补磁盘缓存回退。旧 `tokentracker-*`
别名已在服务端移除，仍打旧路径的钉版客户端会得到有声失败（GET 404 / 写动词 405），本地队列不丢。

- **服务端 breaking：旧 `tokentracker-*` API 路径别名已移除**（契约 §1.5，2026-11-03
  操作者拍板）。指向本后端的钉版旧 CLI（tokentracker-cli@1.4.x）上传会得到
  GET 404 / 写动词 405——有声失败、本地 `queue.jsonl` 数据保留，升级到本包后随下次
  `sync` 补传，不丢历史。
- **桶级 `project_key`（契约 v2，2026-11-03）**：小时用量桶按项目名拆行——每个项目一行，
  再加一条 `project_key` 为空的余量行，两者相加等于原聚合值，不重复计数；无法归因的
  历史/账户级用量留在余量行（契约 §2.4）。
- **项目键父级回退（2026-11-04）**：`projectKey()` 不再把 `<repo>/.claude/worktrees/<id>`、
  `<repo>/worktrees/<id>`、`<project>/<session>/subagents` 这类工具目录当成项目名，而是向上
  取真实项目目录；qoder-cn 子代理转录继承记录里的 `cwd`。只影响新采集——历史键不回填
  （会话落库键含 `session_id`，同会话只更新不改名）。`~/.codex/worktrees/<id>` 无上游项目
  规则，保持旧行为。
- **新增 DeepSeek 余额卡与 DeepSeek 服务状态**：`status` 限额面板新增第 18 家提供商
  （pay-as-you-go 余额，含 12h TTL 磁盘缓存与 API key 指纹绑定，凭据错误不回退缓存），
  服务状态探测接入 status.deepseek.com。
- **`status --json` 暴露计价数据出处**：新增 `pricing` 块（数据来源、seed 快照日期、
  LiteLLM/curated 条目数），成本为 0 时可直接区分「未采集」与「未定价」。
- **`doctor` 新增计价覆盖自检**：近 7 天本地队列的桶/token 计价命中率、Top 未定价模型
  （零 token 的积分桶单独计数、不再误报），以及 unknown 模型「对齐到同时段主导模型」的
  只读 dry-run 预览（不改变任何历史归属）。
- **计价覆盖大幅扩充**：curated exact 91 → 191。同步上游新增的 29+9 条
  （claude-opus-4-5/4-6、gpt-5.4/5.5 系、kimi-k3.1-pro 等）；从参照项目选摘
  volcengine/alibaba-cn/xiaomi/muse 四组 69 条（署名见 `THIRD_PARTY_NOTICES.md`）；补
  Unisound `u2-flash` 与 StepFun `step-5-preview` 官价。本机 7 天窗口 token 计价覆盖率
  97.3% → 100%。
- **Cursor / Kimi / Grok 限额卡新增磁盘缓存回退**：请求超时或 5xx 时展示最近一次成功
  读数（卡片标 `stale` + 原 `cached_at`），不再整卡空白。缓存文件各为
  `cursor/kimi/grok-usage-limits-cache.json`（`~/.tokenusage/tracker/`，0600 原子写、
  只在成功时写、reset_at 已过期的窗口自动丢弃）；身份指纹绑定（cursor=规范
  userId、kimi=profile 标识、grok=JWT sub），换号不串用；凭据类错误（401/403/过期）
  不回退、原样上面板。**全部 limits 磁盘缓存的 stale TTL 统一为 12h**（含既有的
  claude/codex/opencodeGo/antigravity/qoder 五家与 DeepSeek 余额卡——额度/余额类读数
  一天内即过时；qoder 促销活动缓存 24h、opencodeGo 本地估算缓存 1h 属不同语义，不动）。
- 单测：`pricing-parity`（CLI/web 两份定价数据逐字节一致守卫）、`pricing-meta`、
  `pricing-coverage`、`deepseek-limits` / `deepseek-status`，以及
  `cursor/grok/kimi-limits-cache-fallback`（命中/过期/失败回退/换号不串用/凭据错误直通/
  无缓存失败，共 22 例）。

## 0.4.3

2026-11-01。两处只有真机首跑才暴露的问题：调度摘要依旧看不出拒绝原因（修的过程中又追出
一层 Windows 控制台代码页乱码），`reconcile` 把「还没上传」的桶报成漂移。

- **调度降级原因改取子进程输出**：`execFileSync` 的 `error.message` 以命令回显开头
  （`Command failed: schtasks /Create /XML C:\Users\...`），0.4.2 打印第一行时正好把
  真正的 `ERROR: Access is denied.` 挤出 200 字符窗口。现在优先读 `stderr` / `stdout`，
  再退回 message，统一折成一行（Windows / macOS / Linux 的注册、启停、卸载错误文案
  共用这一处）。
- **Windows 控制台代码页不再乱码**：只取 stderr 后又暴露一层——中文 Windows 的
  `schtasks` 按控制台代码页（936/GBK）写字节，Node 按 UTF-8 解出来是
  `: ܾʡ`。现按 `chcp.com` 报告的活动代码页（932/936/949/950）回退
  `TextDecoder` 重解，解不通才回到原 UTF-8 文本；65001 与单字节页原样直出。
  zh-CN 非提升 shell 下现在的摘要就是可读的 `错误: 拒绝访问。`。
- **`reconcile` 区分 pending 与 drift**：`queue.state.json` 上传偏移之后的本地桶记入
  `pending`，不计入漂移、不触发退出码 1——真机 `init` + 首跑曾报 5 个「漂移」，实际只是
  队列尾部尚未上传，一次 `sync` 后全部匹配。`--json` 新增 `upload_offset`、
  `counts.pending` 与 `pending[]`；真实漂移仍照常报出并退出 1。
- 单测：stderr 优先 / 多行折叠 / 超长截断、GBK 字节解出可读文本与解不通时回退、
  pending 分类、缺 `queue.state.json` 时全部按 pending、以及已上传行的真漂移仍失败
  （`test/scheduled-task.test.js`、`test/reconcile.test.js`）。

## 0.4.2

2026-11-01。`init` 的调度摘要不再只写 `degraded: xml_rejected`：现在把被拒的第一行原因
（如 `ERROR: Access is denied.`，超过 100 字符截断）一并打印，用户能据此判断是「需要
管理员权限」还是「任务定义本身有问题」。Windows：非提升 shell 下 `schtasks /Create /XML`
必然 `Access is denied`，降级路径照旧每小时采集（隐藏窗口）；要启用 catch-up / retry /
无执行时限，需以管理员身份重跑 `tokenusage init`。单测覆盖原因可见与超长输出截断。

## 0.4.1

2026-11-01。修复 `tokenusage reconcile` 在真实队列上的误报：队列行写的是
`conversation_count`（契约 §2.4 的线名），小时表列名是 `conversations`，按字段名直接比较
会把每一行都报成 `conversations local 0 → cloud N`（本机首跑 41/43 行误报）。现在按别名
归一后比较，真实差异仍照常报出。会话数比较读 `conversations`，缺失时回退
`conversation_count`（两者都没有按 0）。

## 0.4.0

2026-11-01。错误提示更友好（一行 `Error:` + `Hint:` 且不再刷堆栈），帮助信息改为
命令表驱动，新增 `upload` / `reconcile` 两条命令，`init` 可按工具挑选要接管的集成，
自动采集在 macOS / Linux 也改用系统原生调度；包内不再携带从未接线的本地服务模块。

- **用户输入错误统一为 `UsageError`**：未知命令 / 未知参数 / 非法取值只打一行
  `Error: ...` 加 `Hint:`，退出码 2，不再刷堆栈；`--debug` 才展开。
- **命令表驱动 help**：`tokenusage help <cmd>` 与 `tokenusage <cmd> --help` 对每条
  命令都有效，未知命令抛 `UNKNOWN_COMMAND`。
- **新增 `tokenusage upload`**：只刷本地队列、不扫描来源（`--drain` / `--force`
  抬批次上限，`--json` 输出结构），与 `sync` 共用 `drainQueueToCloud` 与
  `sync.lock`；`sync --upload-only` 为同一实现的别名。积压较多时不必再等全量扫描。
- **`--source` 严格校验**：非法 id 直接报错并列出可用列表（此前静默降级为全量扫描，
  容易误以为只采了某个来源）。
- **`sessions` 严格解析**：未知参数、缺值、非法 `--format` 均报错；`--out` 改为
  原子写（0600），避免脚本拿到半截 JSON / CSV。
- **`--watch` 失败退避**：连续失败按 1x → 2x → 5x 拉长间隔并在 stderr 提示，
  成功一次即归零；此前固定间隔会持续打服务端。
- **`init --integrations <ids|all|none>`**：可只接管部分集成；不带该参数时在交互
  确认里提供多选（空格切换 / `a` 全选 / `n` 清空），`--no-integrations` 仍等于
  `none`。12 个 hook 型集成逐个 gate，被动读取器不受影响。
- **移除浏览器登录期死参数**：`--email` / `--password` / `--device-name` /
  `--link-code` / `--no-auth` 改为报错并指向 `device-login`。
- **调度多平台**：Windows 计划任务改用 `schtasks /Create /XML` 定义
  （`StartWhenAvailable`、登录触发、失败重试 3 次、无执行时限；XML 被拒时回退
  `-SC HOURLY`）；macOS 用 launchd（`com.token-usage.sync`）；Linux 用 systemd
  user timer（`token-usage-sync.timer`，`Persistent=true`）。`pause` / `resume` /
  `uninstall` 走同一分发层。
- **`sync.log` 改 JSONL**：`{ts,msg,...}` 每行一条，带上 `phase` / `status` /
  `parsed_files` / `buckets` / `inserted` / `skipped` / `pending_bytes` 等结构化
  字段；TTY 输出仍是人类可读行，1 MiB 滚动一代不变。
- **清理死模块**：删除从未接线的本地服务模块图（`local-api.js` 与 18 个可达性为零
  的模块，约 550 KB），`normalizeQueueRow` 抽到 `src/lib/queue-row-normalize.js`
  并补空值守卫。
- **打包收紧**：`files` 去掉 `test/`；`test/packaging.test.js` 新增两条守卫——
  已退役模块不得回归、`src/` 内每个文件都必须能从 CLI 入口可达。
- **新增 `tokenusage reconcile`**（只读对账）：把本地 `queue.jsonl` 的 last-wins
  基线与云端**本设备**的桶明细按 `(hour_start, source, model)` 逐键比对，输出
  `missing_on_server` / `server_only` / `mismatch` 三类漂移（mismatch 附逐字段
  `local → cloud`），任一存在即退出码 1。窗口默认最近 7 天（`--days`，上限 366），
  也可 `--from` / `--to` 指定 UTC 日历日（`--to` 含当天整天）；`--json` 输出结构化
  明细。命令不上传、不改写队列、不动上传 offset，后端读取面为
  `GET /api/functions/token-usage-reconcile`（契约 §2.13）。
- 测试 76 → 130 条（新增 `cli-dispatch` / `args-strict` / `scheduled-task` /
  `queue-row-normalize` / `integration-gate` / `reconcile`）。

## 0.3.0

2026-10-31。新增三个采集来源/维度，修复 Windows 下 Qoder 会话的发现与口径问题。

- **Trae CN 本地库接入**：`resolveTraeDbPaths` 新增 `Trae CN` 安装目录
  （与 `Trae` / `TRAE SOLO` 同 schema，共享应用密钥直接解密）。此前国内版
  安装的整个本地用量库被静默漏扫。
- **Qoder credits 维度**：Qoder 新版会话日志是 credits-only（token 全零），
  现按桶记录 `credits`（独立维度，不并入 token 列与成本）；会话级 credits
  随 sessions 上报；sync-run 遥测新增 `credits_ingested`。
- **Qoder 会话进入 Sessions**：新增 qoder / qoder-cn 会话清单读取器
  （一文件 = 一会话），并应用与桶解析器一致的 billable 门槛——
  `billable:false` 行是未扣费理论值（实测占总量 81%），不计入消耗。
  `SIDECAR_VERSION` 随之重建一次 sidecar。
- 模型口径：读侧按 model 小写折叠分组（大小写漂移不再拆行），展示名取
  组内 token 份额最大的写法。
- 采集期修复：会话清单缓存签名纳入 qoder 文件（否则永远复用旧 sidecar）；
  `listRolloutFilesDeep` 为异步且只认 `rollout-*` 文件名，qoder 改用专用
  `.jsonl` 深遍历。

## 0.2.6

2026-10-30。移除从未接线的错误上报 SDK，安装体积与运行时副本明显变小；采集行为不变。

- 删除 `@sentry/node` 与 `src/lib/sentry.js`、`src/lib/telemetry-pref.js`：
  CLI 只在启动时 init 了 Sentry，`captureException` 没有任何调用点，实际从不上报；
  但它在运行时副本里占 44 MB（67.5 MB 的约 65%），全局安装还带入
  `@sentry/bundler-plugins` 的构建期依赖链（安装总量 93.1 MB 中约 59 MB）。
  移除后运行时副本 22.9 MB（实测 462 个文件）、干净 prefix 安装 23 MB。
- `bin/tokenusage.js` 未捕获异常的兜底里还留着一个 `require('../src/lib/sentry')`
  （包在 try/catch 里，删模块后永不生效的残留）；一并删除，守卫测试改为同时扫描
  `src/` 与 `bin/`。
- README 隐私边界同步：CLI 不做匿名心跳、也不做任何第三方错误上报。
- 新增 `test/packaging.test.js` 守卫：`@sentry/*` 不得重新出现在依赖或源码中；
  运行时副本回归测试改用 `yauzl` 的传递依赖 `pend` 验证扁平闭包复制。

## 0.2.5

2026-10-30。0.2.4 验收后的小修：去掉安装警告、修正初始化重复文案，并补 Windows CI。

- 移除 `@mongodb-js/zstd` 与两处 Node 20 zstd 回落分支：包 `engines` 已是
  `>=22.19`，`node:zlib` 自带 zstd。`npm i -g` 不再出现 `prebuild-install`
  弃用警告，运行时副本也少一个 native 依赖。
- 修 `init` 跳过行重复文案与 `--dry-run` 收尾的重复行。
- CI 新增 `windows-latest` job：跑 CLI 测试 + `init --dry-run` 烟测并断言
  输出不含 `Skipped - Skipped`，避免 VBS / 入口类回归只靠发版前人工验收。

## 0.2.4

2026-10-29。计划任务抗 Node 版本切换 + 自检一次性收口的采集可靠性修复。

- 0.2.3 的隐藏 VBS 把 npm 全局前缀里的包路径写死，而 nvm-windows 的全局前缀按
  Node 版本分目录。`nvm use` 之后该路径消失，任务每小时以 "file not found" 失败
  （`LastTaskResult` 非 0、日志停更），而任务本身看起来仍"已注册"。VBS 现在先
  `FileExists` 探测包路径，缺失时回落到 init 复制到数据目录的自包含运行时。
- 运行时副本改为"依赖闭包"复制（旧实现整目录 `fs.cp`，在 pnpm 安装下只复制到
  junction 链接，副本一跑就是 `Cannot find module`），并先复制到 `app.new` 暂存
  目录、**实际启动一遍**通过后才替换并写 `.runtime-ready` 标记。
- notify / OpenClaw hook / 自动重试脚本统一按"带标记的副本 → 已安装包入口 → npx"
  三级选择启动器。
- `tokenusage doctor` 新增 `runtime.copy` 检查；`init` 复制失败不再静默；
  `uninstall` 一并清理暂存目录 `app.new`；后台 spawn 全部加 `windowsHide`。
- `sync --watch --interval=<毫秒>` 等号写法不再泄漏进 sync 参数（此前会被当成
  未知参数导致每一轮失败）。

## 0.2.3

2026-10-28。修复 0.2.x 计划任务的两个隐藏缺陷（0.2.2 升级验收时实测发现）。

- 计划任务指向错误入口：init 注册的隐藏 VBS 调用的是 `src/cli.js`——那是只
  导出 `run()` 的库文件、没有命令行入口，任务 0.1 秒内以退出码 0 结束，
  既不采集也不写日志。VBS 现固定指向包内 `bin/tokenusage.js`，并有回归测试锁定。
- 定时运行不落日志：所有自动风味运行（scheduled / hook / retry / watch）统一追加
  到滚动日志 `~/.tokenusage/tracker/logs/sync.log`。
- 品牌残留：init 启动横幅与 local-api 兜底设备名统一为 Token Usage，并加回归测试防回潮。
- 移除上游遗留的匿名安装心跳（`POST /api/functions/tokenusage-telemetry`）：
  本仓库契约与 Web 端都没有该路由，每次 sync 只会拿到 404 并进退避。
- 修正 `sync --watch --interval <ms>` 的非法值处理：该参数始终被剥离，并有单测覆盖。
- 署名与包元数据收敛：`description` 去掉 fork 字样；`THIRD_PARTY_NOTICES.md`
  只保留上游一节。

## 0.2.2

2026-10-27。新机初始化修复与采集口径修正。

- 修复严重初始化缺陷：从 npm 安装后 `tokenusage init` 必崩（包内缺少
  `bin/tracker.js`——fork 改名 bin 后安装器没跟着改，0.1.0 起所有已发布版本
  受影响；单测因跳过运行时拷贝未覆盖）。新增防回归测试直接执行运行时拷贝。
- init 新增 `--no-integrations`：只做扫描根配置、计划任务注册与运行上报，
  **不改动任何 AI 工具的配置**。
- init 的欢迎屏与完成屏改为显示真实站点地址。
- 计划任务运行的口径修正：改跑 `sync --from-scheduled`，运行记录正确标记为"定时"
  并写入滚动日志。

## 0.2.1

2026-10-27。修复 0.2.0 的严重回归：运行上报的版本号读取用了错误的相对路径
（`Cannot find module '../package.json'`），导致每轮 `sync` 启动即崩溃——定时与手动
采集全部中断。本地包实测通过后发布；并新增防回归测试，锁定嵌套模块的 package.json
require 深度。

## 0.2.0

2026-10-26。采集控制与运行记录：采集器从此可暂停、可审计。

- 新增 `tokenusage pause` / `resume`：一键暂停/恢复自动采集。暂停期间
  `sync --auto` / `--watch`（含通知触发）静默退出，手动 `tokenusage sync`
  不受影响；`status` 显示当前采集状态。
- `init` 接管 Windows 计划任务注册（默认经 VBS 隐藏窗口运行；`--no-task` 可跳过）；
  pause/resume 顺势启停任务；`uninstall` 一并清理任务与脚本。
- 同步日志改为滚动文件（`~/.tokenusage/tracker/logs/sync.log`，1 MiB 轮转一代）。
- 每轮 sync 结束后向服务端上报一条运行记录（时间、触发方式、结果、耗时、上报量），
  仪表盘新增"采集记录"页；空跑也上报，作为采集器心跳。不想上报可在 init 时
  `--run-report=off` 关闭。
- 正确性修复：zcode 恢复行补齐 billable/cost 字段；含 `|` 的模型名不再破坏
  用量桶键的往返解析；OpenCode 负 delta 不再产生负计数；`TOKENUSAGE_*`
  环境变量优先于旧 `INSFORGE_*` 名（旧名保留兼容）。

## 0.1.0

2026-10-24。首个公开发布版本：上游 CLI 采集端 fork，重接到 token-usage 契约。

- 设备流配对（`device-login`）、`init`、`sync`（含 `--watch` / `--drain`）、
  `status`、`sessions`、`doctor`、`diagnostics`、`uninstall`
- 会话上传走隐私白名单：只传聚合 token 数字，标题 / 路径 / 正文永不出本机
- 上传链路防毒行硬化：契约非法的用量桶 / 账户会话状态在出批前丢弃或修正，
  而不是让 ingest 边缘整批 400、队头永久停摆
- 请求日志降噪：`node:sqlite` 每次加载都打印的 ExperimentalWarning 不再
  混入重定向的同步日志
- 要求 Node ≥ 22.19（undici 8 的引擎下限；undici 仅用于代理支持）
