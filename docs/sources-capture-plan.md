# 来源接入结论索引

本文只记来源接入的已拍板决策与已落地结论（索引）；机制与背景以
`docs/sources-capture-audit.md` 为准，契约以 `docs/cli-contract.md` 为准，UI 以
`docs/ui-spec.md` 为准。新来源 / 新字段另开增量文档，不在本文件续写。

## 1. 已拍板决策

- **积分展示选 C 方案**：明细表积分列 + 来源卡角标 + 独立积分卡，三者都要。
- **Trae CN 本地库数据并入 `source: "trae"`**（依据见 audit §7）。
- **积分不换 token**（audit §2 铁律 1）；Hero 大数、成本、成就口径永不混入积分。
- **流程折中**（对硬性约束 1「先文档+golden → 确认 → 实现」）：契约文档 + golden + 实现
  整批完成后，用本机 `pnpm dev` 的真实效果作为确认点；操作者验收不过则整体 revert。
- **通用规律**：凡新增 ingest 字段，采集必须打到已部署新代码的端点，否则旧 ingest 白名单
  会静默丢字段而光标已推进。

## 2. 已落地结论

| 批次 | 内容 | 关键落点 |
|---|---|---|
| P0 | Trae CN 本地库接入（零契约/DB 影响，可整体 revert） | `trae-db.js` roots 增加 `Trae CN`；跨库 per-store ledger；`status` 显示库数与路径 |
| P1 | `credits` 可选字段全链路（浮点，如 0.642） | 契约 §2.4 + §3 语义；`ingest-sanitize.js` 清洗；迁移 `20261031000000`；`normalize.ts` 解析（缺省 0，缺失即被丢弃） |
| P2 | Sessions 会话级 credits + `credits_ingested` 遥测 + 模型名大小写归一 | 迁移 `20261031000003` / `20261031000001`；RPC `token_upsert_sessions` 替换；读侧按 `lower(model)` 分组 |
| 上游对齐 | Cursor CSV 准入与 userId 候选、Qoder credits/准入/时间戳、Trae CN app dirs、文档漂移 | `cursor-config.js`、`qoder-limits.js`、`qoder-*` 解析器；零契约 / 零 DB 变更 |
| qwenwork | 千问办公桌面端（QwenWorkCN）本地 SQLite 接入：读 `~/.qwenworkcn/.harness/flash-cli/qwenwork/qwenwork.db`，复用 opencode 解析内核、游标 key `qwenwork`、带项目归因；来源 id `qwenwork` / 显示名 Qwen Work / Logo `qwenwork.png`（取自安装包 `tray-icon.png`）；零契约/DB 变更 | `install-resolver.js`、`sync.js` 别名/注册/分支、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/qwenwork.png` |
| phanthy-code | Phanthy Code 本地 SQLite 接入：读 `~/.local/share/phanthy-codeo/opencode.db`，复用 opencode 解析内核、游标 key `phanthycode`、带项目归因；来源 id `phanthy-code` / 别名 `phanthycode` / 显示名 Phanthy Code / Logo `phanthy-code.png`（取自用户提供的 `phanthy-code.png`）；零契约/DB 变更 | `install-resolver.js`、`sync.js` 别名/注册/分支、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/phanthy-code.png` |
| deveco | DevEco Code 本地 SQLite 接入：读 `~/.local/share/deveco/deveco-stable.db`，复用 opencode 解析内核、游标 key `deveco`、带项目归因（`message.data.path.cwd`）；来源 id `deveco` / 别名 `deveco-code`、`deveco-cli` / 显示名 DevEco Code / Logo `deveco.svg`（操作者提供的 `deveco-code.svg`）；零契约/DB 变更 | `install-resolver.js`、`sync.js` 别名/注册/分支、`status.js` 行、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/deveco.svg`、landing 子集、`test/new-sources.test.js`、`test/sync-sources.test.js` |
| loomy | Loomy 桌面端本地 SQLite 接入（**非** OpenCode fork）：读 `~/.loomy/data/loomy.sqlite` 的 `messages.usage_json`（包含式 input，拆出 cached）+ `conversations.model_selection_json` + `projects.directory` / `runs.workspace_dir`，自写读取器后复用 opencode 增量内核、游标 key `loomy`、带项目归因；成本照其它本地源 token × 定价估算（`deepseek-v4.1-flash-1017` 由 curated fuzzy 命中，不写 `source_exact`、不换算积分）；来源 id `loomy` / 别名 `loomy-desktop` / 显示名 Loomy / Logo `loomy.png`（取自安装包 `resources/icons/loomy-macos.png`）；零契约/DB 变更 | `loomy-db.js`、`sync.js` 别名/注册/分支、`status.js` 行、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/loomy.png` |
| scix | Scix 桌面端（玻尔·科学空间）本地 SQLite 接入（事件溯源库）：读 `~/.bohrium/brain.db` 的 `events` 表 `model/call-start`（callId+provider+model）与 `model/call-end`（disjoint usage，**不拆分**）按 `callId` join，+ `sessions.workspace_path` 项目归属，自写读取器后复用 opencode 增量内核、游标 key `scix`；定价保持 unpriced → doctor coverage warn（freebuff 先例，Scix 走会员非按 token 付费）；来源 id `scix` / 别名 `bohrium` / 显示名 Scix / Logo `scix.png`（用户提供的 `bohrium-mark.png`）；零契约/DB 变更 | `scix-db.js`、`sync.js` 别名/注册/分支、`status.js` 行、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/scix.png` |
| joycode | JoyCode 桌面端（Codex fork）本地 Codex 兼容 rollout 接入：读 `~/.joycode/sessions/YYYY/MM/DD/rollout-*.jsonl`，复用 Codex 增量解析内核（`token_count` 累加差分 + `token_usage_record` compaction 分支），来源 id `joycode` / 别名 `joycode-desktop` / 显示名 JoyCode / Logo `joycode.png`（取自安装包 `resources/web-ui/icon-256.png`）；`rollout.js` 增加 `joycode` 同款重建基线/项目 fast path/fork replay skip/事件去重（`joycodeHashes`）；pricing `reasoningIncludedInOutput` 补 `joycode`；项目归因走 `turn_context.cwd`；零契约/DB 变更 | `sync.js` 别名/注册/发现分支、`rollout.js` source 分支、`status.js` 行、`pricing/index.js` reasoning 口径、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/joycode.png`、`test/new-sources.test.js`、`test/sync-sources.test.js`、`test/pricing-meta.test.js` |
| free-pi | Free Pi 本地接入：读 `~/.free-pi/agent/sessions/**/*.jsonl`，复用 Pi 解析内核、独立游标 `freePi`、固定来源 `free-pi`、带项目归因；来源 id `free-pi` / 显示名 Free Pi / Logo `free-pi.svg`（桌面提供，去白底裁紧 viewBox、明暗共用）；与 `pi` 零重叠；`deepseek-v4.1-flash` 已定价、`particle` unpriced；零契约/DB 变更 | `rollout.js` `resolveFreePiSessionFiles`/`parseFreePiIncremental`、`sync.js` 注册/分支、`status.js` 行、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/free-pi.svg` |
| sclaw | SClaw（超算互联网）Pi harness 接入：扫 `~/.sclaw/agent/sessions` 与 `~/.sclaw/agent/projects/*/sessions` 两根，复用 Pi 解析内核、独立游标 `sclaw`、固定来源 `sclaw`、带项目归因；来源 id `sclaw` / 显示名 SClaw / Logo `sclaw.png`（256 透明 PNG）；`GLM-5.3-Flash` 已定价、`SCNet-Max` unpriced；零契约/DB 变更 | `rollout.js` `resolveSclawSessionFiles`/`parseSclawIncremental`、`sync.js` 注册/分支、`status.js` 行、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/sclaw.png` |
| office-raccoon | Office Raccoon（商汤小浣熊办公）事件流接入：读 `~/.office-raccoon/agent/sessions/<hash>/session.jsonl`，`assistant/message.data.message.usage`（prompt/completion/total 不相交）、模型取 `request/context`/`request/header`、cwd 取 session header，转 opencode entry 复用增量内核（游标 `officeRaccoon`）、带项目归因；`agent/log/sessions` 日志副本不读；来源 id `office-raccoon` / 显示名 Office Raccoon / Logo `office-raccoon.svg`（桌面提供，去留白、明暗共用）；`sn-deepseek-v4-1-flash-1017` 已定价、`sn-sensenova-6-9-flash` unpriced；零契约/DB 变更 | `office-raccoon.js`、`sync.js` 注册/分支、`status.js` 行、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/office-raccoon.svg` |
| catpaw | CatPaw（美团妙手）SQLite 接入：读 `%APPDATA%/catpaw-moon/catpaw-memory-*.db`（mac/linux 对应 userData 目录，含 anon/多账号），SQL 提取 `ui_sdk_messages.payload` 的 `extra.contextInfo.usage`（prompt/completion/total + cacheRead/cacheWrite 不相交）；新消息模型取 `modelDisplayName`/`meta.modelLabel`、旧消息回退 `unknown`；忽略 `creditCost`；无工作区路径不写 `project_key`；`seq` 每会话重置，按 `conversation_id + message_id` 去重，复用 opencode 增量内核（游标 `catpaw`）；来源 id `catpaw` / 显示名 CatPaw / Logo `catpaw.png`（1024 透明 PNG）；`DeepSeek-V4.1-Flash` 可定价；零契约/DB 变更 | `catpaw-db.js`、`sync.js` 注册/分支、`status.js` 行、web `sources.ts`、monitor-ui `source-logos.ts`、`assets/brand-logos/catpaw.png` |
| deepai | DeepAI Code 本地接入：读 `~/.deepai-code/userdata/deepai/pi/<scope>/sessions/**/*.jsonl`，复用 Pi 内核、独立游标 `deepai`、固定来源 `deepai`、忽略恒 0 的 `usage.cost`、`usage.reasoning` 不双计；来源 id `deepai` / 显示名 DeepAI Code / Logo `deepai.svg` + `deepai-dark.svg`（操作者源码裁紧 viewBox 并做明暗双版）；零契约/DB 变更；按上游格式与合成 fixture 验证（本机无数据） | `rollout.js` `resolveDeepaiCodeSessionFiles`/`parseDeepaiCodeIncremental`、`sync.js` 注册/分支、`status.js` 行、web/monitor/landing 映射、`assets/brand-logos/deepai*.svg`、新来源单测 |
| wps-comate | WPS Comate 本地接入：读 `~/.wpscomate/agent/task-sessions/*.jsonl`，session header cwd + assistant usage（input/output/cacheRead/cacheWrite/reasoning），短名 `responseModel` 优先；转 opencode entry 复用共享内核（游标 `wpsComate`）；来源 id `wps-comate` / 显示名 WPS Comate / Logo `wps-comate.svg`；零契约/DB 变更；按上游格式与合成 fixture 验证（本机无数据） | `wps-comate.js`、`sync.js` 注册/分支、`status.js` 行、web/monitor/landing 映射、`assets/brand-logos/wps-comate.svg`、新来源单测 |
| pi-desktop | PI-Desktop 本地 SQLite 接入：读 `~/.pi-desktop/pi.sqlite` 的 `turns.usage_json`，`operations[]` 按模型合并、缺失时回退 turn rollup，累计快照由共享 opencode 内核差分；`sessions→projects` 提供项目归因；来源 id `pi-desktop` / 显示名 PI-Desktop / Logo `pi-desktop.png`（512 透明 PNG）；零契约/DB 变更；按上游格式与合成 SQLite fixture 验证（本机无数据） | `pi-desktop.js`、`sync.js` 注册/分支、`status.js` 行、web/monitor/landing 映射、`assets/brand-logos/pi-desktop.png`、新来源单测 |
| autoclaw | AutoClaw（智谱澳龙）本地接入：扫 `~/.openclaw-autoclaw` / `~/.autoclaw` 及 profile 根下的 `agents/*/sessions/*.jsonl`，usage 与 OpenClaw 同形；项目归因从 toolCall 绝对路径向上找仓库标记并排除 AutoClaw 根目录；转 opencode entry 复用共享内核（游标 `autoclaw`）；来源 id `autoclaw` / 显示名 AutoClaw / Logo `autoclaw.png`（操作者提供）；零契约/DB 变更；按上游格式与合成 fixture 验证（本机无数据） | `autoclaw.js`、`sync.js` 注册/分支、`status.js` 行、web/monitor/landing 映射、`assets/brand-logos/autoclaw.png`、新来源单测 |
| freecode | Freecode 桌面端本地接入：读 `~/.freecode/native/data/opencode/opencode.db`（OpenCode v2 布局 `session_message` + `session_v2`，env `TOKENUSAGE_FREECODE_HOME`），复用 opencode 共享读取器 + 增量内核（source/cursor `freecode`）、带项目归因（`session_v2.directory` → `data.path.cwd`）；来源 id `freecode` / 别名 `freecode-desktop`、`free-code` / 显示名 Freecode / Logo `freecode.png`（安装包 `freecode.ico` 内 256 PNG）；`free`/`muse-ember` 保持 unpriced（成本 0 与行内 `cost: 0` 一致）；本机样本 91 条 / 7,447,157 tokens；零契约/DB 变更 | `install-resolver.js` `resolveFreecodeNativeDbPath`、`sync.js` 别名/注册/分支/累加、`status.js` 行、web `sources.ts`、monitor-ui `source-logos.ts`、landing 映射、`assets/brand-logos/freecode.png`、`test/new-sources.test.js`、`test/sync-sources.test.js`、文档计数 |
| quwork | QuWork 桌面端本地接入：读自带 DSH harness home `~/.qurwork-desktop-dsh/.dsh/sessions/**/session.v4.jsonl.zstd`（env `TOKENUSAGE_QUWORK_HOME`），DSH 内核参数化 `source` / `stateKey`（默认 `dsh` 行为不变），`parseQuworkIncremental` 固定 source/cursor `quwork`；来源 id `quwork` / 别名 `qurwork`、`qurwork-desktop`、`quwork-desktop` / 显示名 QuWork / Logo `quwork.png`（黑底白标，亮色主题）+ `quwork-dark.png`（安装包原图标白底黑标，暗色主题，登记 `DARK_LOGO_FILES`）；`text_point_*` 积分表不读不换算；不建项目桶（同 `dsh`）；本机样本 1 次调用 / 23,175 tokens；零契约/DB 变更 | `rollout.js` `resolveQuworkHome` / `resolveQuworkSessionFiles` / `parseQuworkIncremental` + DSH 内核参数化、`sync.js` 别名/注册/分支/累加、`status.js` 行、web `sources.ts`、monitor-ui `source-logos.ts`、landing 映射、`assets/brand-logos/quwork*.png`、`test/new-sources.test.js`、`test/sync-sources.test.js`、文档计数 |
| lobsterai | LobsterAI 桌面端本地接入：读内嵌 DSH harness home `<userData>/LobsterAI/dsh-profile/sessions/**/session.v4.jsonl.zstd`（Windows `%APPDATA%`，macOS `~/Library/Application Support`，Linux `${XDG_CONFIG_HOME:-~/.config}`，env `TOKENUSAGE_LOBSTERAI_HOME`），复用 DSH 内核（`resolveLobsteraiHome` / `resolveLobsteraiSessionFiles` / `parseLobsteraiIncremental`，source/cursor `lobsterai`，与 `dsh` / `quwork` 游标隔离）；来源 id `lobsterai` / 别名 `lobster-ai`、`lobster` / 显示名 LobsterAI / Logo `lobsterai.png`（安装包 `resources/app-icon/512x512.png`，512 透明 PNG 单版通用）；`kimi-k3.2-flash` 由 curated fuzzy `kimi-k3` 命中；不建项目桶（同 `dsh`）；本机样本 1 会话 / 128 次调用 / 58,980,174 tokens；零契约/DB 变更 | `rollout.js` `resolveLobsteraiHome` / `resolveLobsteraiSessionFiles` / `parseLobsteraiIncremental`、`sync.js` 别名/注册/分支/累加、`status.js` 行、`init.js` 支持列表、web `sources.ts`、monitor-ui `source-logos.ts`、landing 映射与计数、`assets/brand-logos/lobsterai.png`、`test/new-sources.test.js`、`test/sync-sources.test.js`、web/monitor/landing 单测、文档计数 |
| freebuff | 账户级日总量 API 接入（opt-in `TOKENUSAGE_FREEBUFF_USAGE=1`）：usage-summary 钥匙串令牌通道、`lifetime.days[]` → 日桶（model=unknown、input=日总量、变更日追加、窗口外不清零）、账户级语义全链路（ingest 会话跳过 / 整行 MAX 去重 / Sessions 永排 / device 过滤剔除） | `freebuff-config.js`、`freebuff-usage.js`、`sync.js` 闸门、`session-upload.js` 账户级集合、web `ACCOUNT_LEVEL_SOURCES` 等 8 处判定点；迁移 `20261126000000`（token_sessions CHECK 扩 freebuff）；契约 §聚合语义「freebuff 账户级机制」、audit §4#7 改判 |

已明确**不做**：积分 × 系数换 token 入库；给 cursor 加探测行（未安装）；kiro credits sidecar 入桶。

## 3. 积分展示 C 方案（代码注释引用本节）

明细表「积分」列（无积分来源显示 `—`）+ 来源卡积分角标 + 独立「积分消耗」卡（双栏之后、明细之前）。
credits 是**独立维度**：历史会话保持 0（`ended_at` 严格 last-wins 不重写老快照），永不并入
token / 成本 / 成就口径。展示文案走 `lib/copy` typed 字典，数字格式走统一 format provider。

## 4. 未决项

无。最后一项 A10 已关闭，记录保留如下：

- **A10 — Cursor 厂商真实成本是否接线** → **关闭**：近 30 天 Cursor 用量为 0（历史累计约 340 万
  tokens），接线要改成本算法并重算历史，恢复使用后再立项。机制现状：`parseCursorCsv` 解析厂商
  Cost 列，但 `normalizeCursorUsage` 不产出成本、`parseCursorApiIncremental` 不写
  `total_cost_usd`，因此 Cursor 成本与其他来源一样按「token × 定价」估算。
