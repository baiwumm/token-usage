# 来源采集：积分制 / 账户级 / 缺口

**本文档是采集机制的权威参考（长期维护）**；变动任务与结论索引见
`docs/sources-capture-plan.md`，契约见 `docs/cli-contract.md`。改来源采集相关代码前先读本文 +
契约。行业对照参照掘金 jusage，仅取结论，代码不回搬。

## 1. 核心结论

- CLI 全量 **62 个来源 = 59 个本地 + 3 个账户级**（`cursor` / `trae-cn` / `freebuff`；`packages/cli/src/commands/sync.js` `AUTO_SYNC_SOURCES` / `BACKGROUND_AUTO_SYNC_SOURCES`，后者 6 源是前者的子集）。其中**非标准来源只有 7 处**（§4），其余均为"本地真实 token 全量"或"本机未装/零数据"，机制完整。
- **Trae CN 本地库缺口已修**：`resolveTraeDbPaths` 的 roots 已含 `Trae CN`（`packages/cli/src/lib/trae-db.js:29`），`%APPDATA%\Trae CN\ModularData\ai-agent\database.db` 真实 token 已进入持续采集。
- **Trae 口径已改为逐请求（2026-11-19）**：`server_history_info` 的 `source='llm_default'` 行每次模型请求一行，`extra_info.exact_*` 是权威计数；`chat_turn.context.token_usage` 只存一轮里**最后一次**请求（`last_turn_total_tokens`），agent 工具循环会漏计 10 倍以上。现在逐请求优先，仅当某会话没有任何可用请求行时才回退 `chat_turn`——包括本机 2 个无请求行的 CN 旧会话，以及国际版/`TRAE SOLO` 里旧构建只写 `token_usage` 总数、没有 `exact_*` 分项的会话（这类历史仍按轮级口径，无法从旧布局还原 input/output 拆分）。`history_v2.token_usage` 是消息/上下文大小快照，仍不参与计费。`TRAE_CURSOR_VERSION` 升 3，升版后首次 sync 会重建全部 `trae` 桶并由服务端 last-wins 覆盖历史。
- **本机唯一"本地只有积分"的活跃源**：qoder-cn 新版 JSONL（`~/.qoder-cn/projects`），credits-only 行 token 记 0、conversation 照常、credits 进独立字段（2026-10-31 P1，`packages/cli/src/lib/rollout.js`）。
- **行业事实（双重验证）**：订阅制工具的云端接口只有余额/百分比快照，绝大多数**不开放按 token 的消耗明细**——我们自己的 `lib/usage-limits.js` 覆盖 20 家、参照项目 12 个订阅渠道，结论一致。已知的两个例外：Cursor 的 dashboard CSV 导出（逐事件 token 明细 + 真实美元成本），以及 Freebuff 的 web 控制台 usage-summary（按日 token 总量、无逐事件明细，2026-11-25 实测），本项目均已实现。
- 改动任务共 2 批（Trae CN 接入 / credits 字段）+ 1 批 Sessions 遥测，均已完成，见 `docs/sources-capture-plan.md` §2；2026-11-05 的上游对齐修复见该文档 §2 表格末行。
- **审计入口**（2026-11-15）：「某个来源到底有没有进来」不再需要临时扫队列——`tokenusage doctor` 的 `sources.coverage` 检查按 30 天窗口列出每个源的最新小时桶、桶数与 token 数，并把超过 7 天无新行的源单列为 silent（`packages/cli/src/lib/doctor.js` `checkSourceCoverage`）。最新桶整队列超过 7 天则降为 warn，因为闲置工具正常停写，与解析器坏了外观相同，必须由人判断。
- **新增本地来源**（2026-12-02）：`qwen` 读取 `~/.qwen/projects/**/chats/*.jsonl`（含 archive），`amp` 读取 `~/.local/share/amp/threads/**/*.json` 的 usage ledger / assistant usage，`warp` 只读本机 `warp.sqlite` 的 agent 用量，`stepcode` 读取 `~/.stepcode/agent/sessions/**/*.jsonl`（复用 oh-my-pi/OmO 增量解析内核并支持 `/sessions` 会话分析与项目归因，`reasoning` 为 `output` 子集不双计，顶层无模型的 `compaction` 跳过）；四者均纯本地、零凭据外传，游标与 dedup 集合有界。
- **新增本地来源 `qwenwork`**（2026-12-16）：千问办公桌面端（QwenWorkCN）自带的 harness 是 OpenCode fork，读 `~/.qwenworkcn/.harness/flash-cli/qwenwork/qwenwork.db` 的 `message` 表（`message.data.tokens`，口径与 opencode 相同：`total = input + output + reasoning + cache.read + cache.write`）。复用 `readOpencodeDbMessages` + `parseOpencodeDbIncremental`，游标 key `qwenwork`，带项目归因；`providerID` 是路由厂商（本机样本 `anthropic` / `zai`），不套用 zcode 的厂商排除，避免丢掉非 Anthropic 实际路由的轮次。`~/.qwenworkcn/projects/*.jsonl` 只是无 usage 的会话导出副本，不读。
- **新增本地来源 `phanthy-code`**（2026-12-16）：Phanthy Code 的内核 `phanthy-codeo` 是 OpenCode fork，读 `~/.local/share/phanthy-codeo/opencode.db` 的 `message` 表（`message.data.tokens`，口径同 opencode）。复用 `readOpencodeDbMessages` + `parseOpencodeDbIncremental`，游标 key `phanthycode`，带项目归因；`providerID` 为 `phanthy`，所有 assistant 消息行都计入。安装包 `desktop-task-usage` / `desktop-billing` 的 token 字段全为 0（只有 `costPoints`），不作数据源。
- **新增本地来源 `deveco`**（2026-12-16）：DevEco Code（华为，基于 OpenCode，CLI 命令 `deveco`，包名 `@deveco/deveco-code`）把会话写在 `~/.local/share/deveco/deveco-stable.db`（SQLite WAL）的 `message` 表，`message.data.tokens` 口径与 opencode 相同（本机样本 `{total:26324,input:1,output:9,reasoning:0,cache:{write:0,read:26314}}`；`providerID` / `modelID` 为 `deveco` / `DeepSeek-V4.1-Flash-1017`）。复用 `readOpencodeDbMessages` + `parseOpencodeDbIncremental`，游标 key `deveco`，带项目归因（`message.data.path.cwd`，本机样本命中 `partner-manager-antd-v3`）；`session` 表的目录只作核对，v1 reader 不依赖它。安装包无官方 Logo，改用操作者提供的 `deveco-code.svg`（落库为 `deveco.svg`）。`~/.local/share/deveco-cli` 是内置工具链索引，没有 usage；`auth.json` 是加密 OAuth，不读；零契约 / DB 变更。
- **新增本地来源 `loomy`**（2026-12-16）：Loomy 桌面端**不是** OpenCode fork，自己的 harness（`sparkharness`，openai-chat 协议指向自营网关）把每次模型请求写成 `~/.loomy/data/loomy.sqlite` 的 `messages.usage_json` 一列（`inputTokens` / `outputTokens` / `totalTokens` / `cacheReadTokens` / `cacheWriteTokens` / `firstTokenMs` / `generationMs`，无 reasoning 字段），因此结构上不能复用 `readOpencodeDbMessages`；新增 `lib/loomy-db.js` 把行读成 OpenCode 的 entry 形状后再交给**同一个** `parseOpencodeDbIncremental`（per-message delta、半小时桶、项目桶全复用），游标 key `loomy`。两条口径决定：① `inputTokens` 是**含缓存的包含式 prompt 计数**（`totalTokens = inputTokens + outputTokens` 恒成立），必须在写库前拆出 `cached`，本机实测包含式 1,207,679 vs 未命中 118,399，不拆会虚高 ~10 倍（同 ZCode #554 的纪律）；`cacheWriteTokens` 是否含在 `inputTokens` 内由 `totalTokens` 判别（`total = input + output` 视为包含，`total = input + output + cacheWrite` 视为独立；本机恒 0），避免独立口径下多扣 input；仅带 `totalTokens` 的行按 input 记，不丢调用；② `messages.status` 不能当"已结算"过滤器（一个已结束的会话里仍有大量 `status='streaming'` 的 assistant 行，样本 29/31），一律走共享内核的 `lastTotals` 增量，不假设 usage 不可变。`run_events` 的 `message.usage` 事件与 usage_json 逐字段相同（31/31 行零差异），只取列、不读事件表。模型归属：`conversations.model_selection_json`（`auto` 视为未定）→ `runs.config_json.harnessProfiles[profile].modelId` 兜底；项目归属：`conversations.project_id → projects.directory` → `runs.workspace_dir` 兜底（默认会话落在 `~/.loomy/workspaces/default`）。成本口径照其它本地源走 token × 定价估算，`deepseek-v4.1-flash-1017` 由 curated fuzzy `deepseek-v4.1-flash` 命中，不写 `source_exact`、不做积分换算；`remote-assistant/accounts/*/conversation.sqlite` 的 assistant 行 `usage_json` 为 NULL，不读；sessions 面未接线（同 qwenwork / phanthy-code 先例）。
- **新增本地来源 `joycode`**（2026-12-16）：JoyCode 桌面端（Codex fork，core 0.162.1）把会话写成 Codex 兼容 rollout：`~/.joycode/sessions/YYYY/MM/DD/rollout-*.jsonl`，每条模型响应同时写 `event_msg/token_count`（含 `total_token_usage` + `last_token_usage`）与 `token_usage_record`（含 `response_id`）；`turn_context.model` 给模型（如 `DeepSeek-V4.1-Flash-1017-agent`）、`turn_context.cwd` / `session_meta.cwd` 给项目路径。复用 **同一个 Codex 增量解析内核**（无需新读取器），来源 id `joycode` / 别名 `joycode-desktop` / 显示名 `JoyCode`；游标 key `joycode` + `joycodeHashes`；`token_count` 累加差分与 `token_usage_record` 的 compaction 分支都按 Codex 口径启用。原文口径：`input_tokens` 为含缓存总数（`cached_input_tokens` 是子集，需拆出）、`cache_write_input_tokens` 走 canonical 兜底、`reasoning_output_tokens` 已包含在 `output_tokens` 内（加入 `reasoningIncludedInOutput`，成本不双计）。项目归因走 `turn_context.cwd`；本机样本 2 会话 / 51 请求合计 4,954,192 tokens，与 `token_usage_record` 逐列相等（`parseRolloutIncremental` 实测）；`~/.joycode/pro-state/state_5.sqlite` 的 `threads.tokens_used` 只是线程累计，不作采集源。定价走 curated fuzzy（`deepseek-v4.1-flash-1017-agent` 命中 `deepseek-v4.1-flash`）；`Qwen-3.8-Max-agent` 仍 unpriced（doctor warn）；积分只在服务端，不落本地、不换算。零契约 / DB 变更。
- **新增本地来源 `scix`**（2026-12-16）：Scix 桌面端（玻尔·科学空间，`com.bohrium.scix`）的 agent 运行时（brain sidecar）把事件溯源日志落在 `~/.bohrium/brain.db`（SQLite WAL）。每次模型调用写一对事件：`model/call-start`（`data.callId` + `provider`=`scix` + `model` + `purpose`）与 `model/call-end`（`data.usage`）。三条口径决定：① usage 是 **disjoint 计数**（实测 469/469 恒等 `totalTokens = inputTokens + outputTokens + cacheReadTokens`），与 loomy 的包含式 input 相反，**不拆分**直接映射；② start/end 对必须按 `callId` join，**不可按相邻 seq 配对**（seq 为 per-session、子代理交错，实测相邻配对 83/487 错配）；③ `events` 表无时间列（时间在 JSON 信封内）且 call 行仅 ~300B，单次扫描 call-start/call-end 两类行 + 内核按 callId 去重即可；仅带 `totalTokens` 的行按 input 记，不丢调用。只读 call 两类行，不含会话正文（`requestCapture` 仅 bytes+sha256）。purpose 四种（agent / compaction / session-title / tool-batch-summary）均为真实计费调用，全收；后两者用平台模型别名 `title` / `summary`，照实上报（同 freebuff `unknown` 纪律，unpriced 不折算）。项目归属：`sessions.workspace_path`（桌面 home 会话是 `~/.bohrium/desktop/prod/sessions/<uuid>` 合成路径，透传给内核，同 loomy 默认工作区纪律）；子代理会话自带 call 事件与 workspace_path，天然全量归集。模型名原样上报（`dsflash-high`，UI 名 DeepSeek V4.1 Flash 1214），定价保持 unpriced → doctor `pricing.coverage` warn（freebuff 先例，走 Scix 会员非按 token 付费）。别名 `bohrium` → `scix`；env 覆盖 `TOKENUSAGE_SCIX_HOME`。**已知显示口径（pre-existing，非 scix 专属）**：doctor coverage 的 `readLastWinsBuckets` last-wins 键不含 project_key，项目拆行的零余量尾行会把大额项目行折叠进 `zero_token_unpriced`（scix 116M 实测被折叠，仅 02:00 桌面行 9,405 进 top_unpriced）；上传与契约侧不受影响，scix 上传已与 brain.db 逐位对账（617 调用 / 116,105,304 tokens）。
- **新增本地来源 `free-pi`**（2026-12-17）：Free Pi 是独立的 Pi harness CLI，数据在 `~/.free-pi/agent/sessions/**/*.jsonl`，与 `pi` 的 `~/.pi` 目录完全独立（已确认文件、session id、record id 与 `pi` 游标零重叠）；复用 Pi JSONL 解析内核，独立游标 `freePi`、来源 id 固定 `free-pi`（不按 provider 拆 slug）、带项目归因；Logo `free-pi.svg`（桌面提供，去白底并收紧 viewBox，明暗共用）；`deepseek-v4.1-flash` 已定价，`particle` 保持 unpriced。
- **新增本地来源 `sclaw`**（2026-12-17）：SCNet 超算互联网 SClaw 使用 Pi harness 格式，同时扫描 `~/.sclaw/agent/sessions/*.jsonl` 和 `~/.sclaw/agent/projects/*/sessions/*.jsonl` 两个根；复用 Pi 解析内核，独立游标 `sclaw`、来源固定 `sclaw`、带项目归因；Logo `sclaw.png`（256×256 透明 PNG）；`GLM-5.3-Flash` 已定价，`SCNet-Max` 保持 unpriced。
- **新增本地来源 `office-raccoon`**（2026-12-17）：商汤小浣熊办公事件流位于 `~/.office-raccoon/agent/sessions/<hash>/session.jsonl`；`session` header 提供 `cwd`/`createdAt`，`request/context`/`request/header` 提供模型，`assistant/message.data.message.usage` 提供不相交的 `prompt_tokens`/`completion_tokens`/`total_tokens`；转换为 opencode entry 形状复用共享增量内核（游标 `officeRaccoon`）、带 cwd 项目归因；`agent/log/sessions` 为同会话日志副本不读；`sn-deepseek-v4-1-flash-1017` 已定价，`sn-sensenova-6-9-flash` 保持 unpriced；Logo `office-raccoon.svg`（桌面提供，裁掉留白、明暗共用）。
- **新增本地来源 `catpaw`**（2026-12-17）：美团妙手桌面端每账号一个 SQLite DB（`%APPDATA%/catpaw-moon/catpaw-memory-<uid>.db`，macOS/Linux 对应用户配置目录，另扫描 anon DB）；从 `ui_sdk_messages.payload` 的 assistant 消息 `extra.contextInfo.usage` 提取不相交的 `promptTokens`/`completionTokens`/`totalTokens` + `cacheReadTokens`/`cacheWriteTokens`；新消息模型取 `modelDisplayName` / `meta.modelLabel`，旧消息只有数字 modelId 回退 `unknown`；忽略 `creditCost`（旧数据无积分口径）；DB 无工作区路径、不写 `project_key`；`seq` 每会话重置，去重键用 `conversation_id + message_id`；复用 opencode 增量内核（游标 `catpaw`）；Logo `catpaw.png`（1024 透明 PNG）。
- **口径卫生（2026-11-19）**：`trae`（本地逐请求）与 `trae-cn`（账户级会话快照）互斥，本地库存在时跳过账户级 API；kiro CLI 的 chars/4 估算行统一标 `usage_precision: "estimated"`。

## 2. 双平面原则（铁律）

采集面分两个互不混合的平面：

| 平面 | 数据来源 | 形态 | 去向 |
|---|---|---|---|
| **token 面** | 各工具写在本地磁盘的会话日志/数据库 | 真实 token 明细 | `queue.jsonl` → ingest → `token_usage_hourly` / `token_sessions` |
| **积分面** | 云端订阅接口（凭据取自本机登录态） | 余额 / 百分比 / 剩余次数快照 | 仅展示（CLI status 面，`lib/usage-limits.js`），**永不落 token 表** |

铁律：

1. **积分永不换算成 token**。无第一方换算率且随版本/商业策略漂移；`rollout.js:6785-6793` 已有同样决策（"no first-party evidence for a credit→token rate"），参照项目文档红线同款（"额度百分比不能推导请求次数、Token 数或金额"）。
2. **积分永不并入 token 六元组、成本估算、成就口径**。credits 是独立维度（落库为独立列，展示为独立位置）。
3. credits-only 行**不是错误**：token 记 0、conversation 照常计数，credits 进独立字段（2026-10-31 P1 起；`rollout.js` `parseQoderNewIncremental`）。credits 取 `credits`/`original_credits` 的较大值，且 `billable:false` 但 credits>0 的 0.4.x 行同样准入（2026-11-05 对齐上游）。

## 3. cursor 账户级机制（详解）

Cursor **没有本地 token 日志**，token 明细只能从云端拿：

| 环节 | 实现 |
|---|---|
| 凭据 | `%APPDATA%\Cursor\User\globalStorage\state.vscdb` → ItemTable 行 `cursorAuth/accessToken`（JWT）；userId 候选 **JWT `sub` 优先**，`~/.cursor/cli-config.json` 的 `authInfo.authId` 兜底，并按候选顺序重试 401（`packages/cli/src/lib/cursor-config.js` `collectCursorSessionUserIds` / `extractCursorAuth`） |
| 取数 | `GET https://cursor.com/api/dashboard/export-usage-events-csv?strategy=tokens`，Cookie `WorkosCursorSessionToken=<userId>%3A%3A<JWT>` + Referer 伪装（`cursor-config.js` `fetchCursorUsageCsv`） |
| 数据形态 | **逐事件 CSV：各 token 列 + 厂商 Cost（USD）**。准入按 **input / cache write / cache read / output 四个分量**判断，cache-only 行不再因 `Total Tokens=0` 被丢；included 请求也计 token。0-token request-only 行**刻意不入库**（2026-11-05 A8 决策：会凭空造出活跃日并把 bot/automation 算成对话）。注意：Cost 列虽被 `parseCursorCsv` 解析，但 `normalizeCursorUsage` 不产出成本、`parseCursorApiIncremental` 不写 `total_cost_usd`，因此成本实际仍按「token × 定价」估算——旧版文档误写为 reported-first，2026-11-05 校正（真实成本接线见 `docs/sources-capture-plan.md` A10） |
| 摄取路径 | `parseCursorApiIncremental`（`rollout.js`）：整份 CSV 当权威，从最早记录起清零重灌，走**普通小时桶**（cursor-status 列在 `lib/usage-limits.js`，仅 status） |
| "账户级"语义 | 数据是账号维度而非设备维度：① 跨设备行级 MAX 去重（`apps/web/src/lib/account/usage.ts:69-83` `dedupeCursorRows`；cursor 无稳定 session id，`packages/cli/src/lib/account-usage-dedup.js:11-13`）；② Sessions 页永久排除：`token_sessions` CHECK `lower(source) not in ('cursor','trae-cn','freebuff')`（基础约束见 `supabase/migrations/20261025000000_token_sessions.sql:45-46`，`freebuff` 由 `20261126000000_token_sessions_account_level_freebuff.sql` 增量补入）+ 上传两端跳过（CLI `session-upload.js:25,109`、服务端 `apps/web/src/lib/ingest/route.ts:130-151`、`normalize.ts:177-179`） |
| 与 trae-cn 的区别 | **`account_session_state` 队列记录只有 trae-cn 发**（`appendTraeCnSessionStates` `rollout.js:23634-23662`）；服务端 `normalizeSessionState` 硬编码只收 `source === "trae-cn"`（`normalize.ts:115`）。cursor 不发状态记录 |
| 本机状态 | 未安装 → `isCursorInstalled` 短路（`sync.js:2246-2249`），零数据、零请求。`status.js` 无 Cursor 输出行 |

评价：这是全仓库最完整的账户级样板，也是业界唯一的"云端 token 明细"接口，**机制无缺口，不改**。

## 4. 非标准来源清单（7 处）

| # | 来源 | 情况 | 关键代码 | 实测 | 定性 |
|---|---|---|---|---|---|
| 1 | trae（CN 本地库，已修） | `resolveTraeDbPaths` roots 已含 `["Trae","TRAE SOLO","Trae CN"]`（2026-10-31 P0）；用量以 `server_history_info` 逐请求行为主，`chat_turn` 按会话兜底（2026-11-19，cursor v3）。逐请求行的 `exact_token_semantics_v1` 必须是 `provider_raw_usage_completion_includes_reasoning`、`exact_usage_v1` 必须是 `chat_completion`，且 `prompt + completion == total` 才准入；异常行计入 `recordsSkipped` | `trae-db.js`（`projectRequestUsage` / `projectTurnUsage`）、`trae-usage.js` `normalizeTraeRequestUsage`、`rollout.js` `parseTraeIncremental` | `%APPDATA%\Trae CN\...ai-agent\database.db`：`server_history_info` 7,827 条 LLM 请求合计 11.6 亿 token，`chat_turn` 558 轮仅 8,621 万（同一时段差 11.4 倍）；仅 2 行缺 `exact_*`、3 行 total 不自洽；内置共享 SQLCipher 密钥解密成功 | **已接入，逐请求口径** |
| 2 | **qoder / qoder-cn（新版 JSONL）** | credits-only 行不换 token：token 六元组记 0、conversation 照常、credits 进独立字段（2026-10-31 P1）；credits 取 `credits`/`original_credits` 较大值，`billable:false` + credits>0 也准入，坏时间戳按行丢弃不中断整源（2026-11-05） | `rollout.js` `normalizeQoderNewTokens` / `parseQoderNewIncremental`、设计注释 `qoderUsageCredits` | `~/.qoder-cn/projects` 38 个会话 JSONL、8397 条 assistant usage **100% credits-only**（input/output=0，credits≈0.64/条）；队列已采 conv=3146、token=0。`~/.qoder/projects` 为空 | **积分制，credits 字段的受益者** |
| 3 | qoder（国际版 legacy SQLite） | 机制正常，但上游停写 | `%APPDATA%\Qoder\SharedClientCache\cache\db\local.db`，SQL `rollout.js:6409-6429` | 库最后写入 2026-02-02（704 行 token_info 历史已在队列，最后桶 2026-02-02） | 无动作（历史已采） |
| 4 | **kiro（CLI 部分）** | 无真实 token 时按 4 字符/token 估算；SQLite（`user_prompt_length`/`response_size`）与字符回退都标记 `usage_precision: "estimated"`（2026-11-19），session 文件带 `input_token_count`/`output_token_count` 时优先真实值；credits 写 sidecar `~/.tokenusage/tracker/kiro-credits.json` 仅诊断、不入队列 | `rollout.js:8777`（`KIRO_CLI_CHARS_PER_TOKEN=4`）、`readKiroCliSessionFiles`、`parseKiroCliIncremental` | 未装（无 sidecar 文件） | 估算制先例，保持 |
| 5 | **cursor** | 账户级 CSV 明细（§3） | `cursor-config.js` 全文件 | 未装，休眠 | 机制完整，不改 |
| 6 | **trae-cn（账户级 API）** | opt-in：`TOKENUSAGE_TRAE_CN_USAGE=1`；凭据 `<APPDATA>/TRAE SOLO CN` 或 `<APPDATA>/Trae CN` 下 `User/globalStorage/storage.json` 的 `iCubeAuthInfo://icube.cloudide`（tc v5 解密）→ `POST https://api.trae.cn/trae/api/v1/pay/query_user_usage_group_by_session`，30 天窗会话快照（2026-11-05 起两个 CN app dir 都发现）。**本地优先**：本机存在 `Trae`/`TRAE SOLO`/`Trae CN` 数据库且 `trae` 源启用时，账户级 API 会被跳过并打印说明——两者描述同一批会话，本地逐请求更细，同时开启会在仪表盘双计（2026-11-19） | `trae-cn-config.js`、`rollout.js` `parseTraeCnApiIncremental`、`sync.js` | 无 `TRAE SOLO CN` 目录 → 通路无对象。注意：status 里的 "Trae SOLO plan: plan Free" 快照（`status.js`、`rollout.js`）是另一条 entitlement 通路，证明 Trae 系登录态可读 | 保持 opt-in 关闭 |
| 7 | **freebuff（Freebuff CLI）** | **已接入（2026-11-26，账户级 API，opt-in）**：本地确实只有会话客户端投影、无 token 消耗记录（2026-11-15 实测含 32MB 会话全文件字段扫描的结论不变；`log.jsonl` 新出现的 `input_tokens`/`output_tokens` 仅覆盖 compaction 后台摘要调用，非主用量），但 web 控制台的 `GET https://freebuff.com/api/web/usage-summary` 接受 CLI 自身钥匙串令牌作 Bearer（2026-11-25 实测 200），返回 `lifetime.days[]` 逐日总量（365 天窗）+ 7 天分项 + streak + 积分面 `sessionCharges`。CLI 按 `TOKENUSAGE_FREEBUFF_USAGE=1` opt-in 拉取，逐日写 `hour_start=<date>T00:00:00.000Z`、model=unknown、input=日总量的桶（无逐模型拆分，不按比例估算），变更日才追加、窗口外不清零；积分面字段不导入。机制详见 `docs/cli-contract.md` §聚合语义「freebuff 账户级机制」 | `freebuff-config.js`（凭据探测 + Windows 凭据管理器 CredRead + fetch 带 401 单次重读重试）、`freebuff-usage.js`（days → 桶，diff 追加）、`sync.js` 闸门块 | 凭据：`~/.config/manicode/credentials.json`（`tokenStore:"keychain"` 元数据）+ 凭据管理器条目 `freebuff-cli/<credentials.json 路径>`（36 字符不透明令牌，Bun.secrets UTF-8 存储）；令牌只在本模块内流转，不入日志不入文档；跨设备同账号靠账户级整行 MAX 去重收敛 | **已采集（账户级，日粒度精确值；本地解析面维持不做）** |
| 附 | workbuddy（SQLite `session_usage`） | 只有 used/size+credits，**刻意忽略**，JSONL 是权威 | `rollout.js:11018-11023,11141,11770` | 53 个 JSONL 正常在采 | 忽略正确，保持 |

## 5. 标准来源速览

其余来源（claude、codex、zcode、dsh、opencode、workbuddy、minimax-code、pi、zed、codebuddy、grok、copilot、gemini、antigravity、cline、kilocode、roocode、kimi、kimi-code、devin、droid、goose、lmstudio、unsloth、anythingllm、craft、muse、omo、omp、hermes、reasonix、dumate、qwenwork、phanthy-code、deveco、loomy、scix、joycode、free-pi、sclaw、office-raccoon、catpaw、acode、every-code、command-code、openclaw、claude-science、kilo-cli、mimo、workbuddy-ai、qoder legacy 等）均为**本地文件/SQLite 直读真实 token**（个别为累计差分快照：goose、zed、reasonix、droid），路径与解析器见 `sync.js` 与 `rollout.js` 各自的 resolve/parse 函数。其中 grok/copilot/kimi/zcode 等**按积分/限额计费但本地有真实 token** 的源，云端限额已由 `lib/usage-limits.js`（20 家，status-only）覆盖——**它们没有采集问题**，只是 status 限额面板已有的素材。

## 6. 保持现状清单（带理由）

| 项 | 理由 |
|---|---|
| cursor 采集机制 | 账户级样板完整、业界孤例；本机未装休眠 |
| trae-cn opt-in 关闭 | 本机无 TRAE SOLO CN；装了再开 env |
| workbuddy SQLite session_usage 忽略 | JSONL 权威，SQLite 只有 used/size+credits |
| kiro CLI 估算（chars/4 + precision 标注） | 合理先例；与 qoder 不同，qoder 拒绝估算是因为 agent 模式的 prompt 内容不在本地、连字符数都没有 |
| grok/copilot/kimi/zcode 等"积分计费但本地有真 token"的源 | 采集无病；云端限额已有 status-only 面板 |
| freebuff 走云端日总量 API（opt-in） | 本地解析面维持不做（客户端投影无消耗记录的结论不变）；2026-11-25 发现 web 控制台 usage-summary 接受 CLI 钥匙串令牌，2026-11-26 起按账户级日桶采集精确值（§4#7）。积分面（sessionCharges / streak）仍不导入；「若接云端余额 API 属积分面」的旧预案作废——实际接的是 token 面日总量 |
| 其余全部本地源 | 机制完整 |

## 7. 决策记录（数据模型与原则，长期有效）

- **2026-10-31**：积分不换 token——沿用 `rollout.js:6785-6793` 既有决策，见 §2 铁律 1。
- **2026-10-31**：Trae CN 本地库数据并入 `source: "trae"`（展示层 canonical 已合并 `trae-cn|trae→trae`，见 `apps/web/src/lib/sources.ts`；`trae-cn` id 保留给账户级 API 源，且 `token_sessions` CHECK 排除它）。
- **2026-10-31**：credits 是独立维度，落库为独立列；credits 为浮点积分（本机样本 0.642/条），DB 列用 `numeric` 不用 bigint。
- **2026-11-05**：Cursor 0-token request-only 行不采纳（A8）——活跃天数由小时桶覆盖的天数推导，0-token 行会造出活跃日并把自动化请求算成对话；cache-only 行仍准入（token 非零）。
- **2026-11-05**：Qoder Desktop 0.4.x 限额改由本机 `main.log` 的 `[Auth] [AccountUsage]` 摘要兜底（A9），快照带自身观测时间作为 provenance；仍属 status/限额面，不落 token 表，也不改契约。

## 8. 证据索引

| 主题 | 位置 |
|---|---|
| 来源总清单 | `packages/cli/src/commands/sync.js`（AUTO + BACKGROUND）；账户级标记 `packages/cli/src/lib/session-upload.js` `ACCOUNT_LEVEL_SOURCES`（`source-metadata.js` 已退役，`test/packaging.test.js` 断言其保持删除） |
| qwenwork（千问办公桌面端） | 路径 `packages/cli/src/lib/install-resolver.js` `resolveQwenWorkNativeDbPath`；同步分支 `sync.js` `sourceAllowed("qwenwork")`；样本实测 124 条带 token 的 assistant 消息（2026-11-30~12-15，约 1714 万 token，`providerID` anthropic/zai），与本地 opencode DB message ID 零重叠 |
| phanthy-code（Phanthy Code） | 路径 `packages/cli/src/lib/install-resolver.js` `resolvePhanthyCodeNativeDbPath`；同步分支 `sync.js` `sourceAllowed("phanthy-code")`；样本实测 86 条带 token 的 assistant 消息（2026-12-15，约 2562 万 token，`modelID` deepseek-v4.1-flash-1214，`providerID` phanthy）；DB 在 `~/.local/share/phanthy-codeo/opencode.db` |
| deveco（DevEco Code） | 路径 `packages/cli/src/lib/install-resolver.js` `resolveDevecoNativeDbPath`（`~/.local/share/deveco/deveco-stable.db`，env `TOKENUSAGE_DEVECO_HOME`）；同步分支 `sync.js` `sourceAllowed("deveco")`；样本实测 2 条带 token 的 assistant 消息（2026-12-14，合计 52,732 tokens，`modelID` DeepSeek-V4.1-Flash-1017，`providerID` deveco），项目归因 `message.data.path.cwd` 命中 `E:/company-project/partner-manager-antd-v3`；`~/.local/share/deveco-cli` 无 usage、`auth.json` 不读 |
| loomy（Loomy 桌面端） | 路径 `packages/cli/src/lib/loomy-db.js` `resolveLoomyNativeDbPath`（`~/.loomy/data/loomy.sqlite`，env `TOKENUSAGE_LOOMY_HOME`）；读行 + 口径归一 `readLoomyDbMessages`；同步分支 `sync.js` `sourceAllowed("loomy")`；包含式 input 拆分 `normalizeLoomyUsage`；样本实测 108 条带 usage 的 assistant 消息（2026-12-16，约 1116 万 token，`modelID` deepseek-v4.1-flash-1017，`providerID` official），DB 对账与队列 last-wins 逐列相等（108 条 / 11,160,952）；全局 `~/.local/share/opencode/opencode.db` 无 `.loomy` 目录会话，当前与 opencode 源零重叠（若把 harness 切成 opencode 需重新核） |
| scix（Scix 桌面端） | 路径 `packages/cli/src/lib/scix-db.js` `resolveScixNativeDbPath`（`~/.bohrium/brain.db`，env `TOKENUSAGE_SCIX_HOME`）；call-start/call-end 按 callId join + disjoint 归一 `readScixDbMessages` / `normalizeScixUsage`；同步分支 `sync.js` `sourceAllowed("scix")`；样本实测 617 次调用（2026-12-16，input 3,491,594 / output 731,342 / cacheRead 111,882,368，purpose agent 606 + compaction 6 + session-title 3 + tool-batch-summary 2），上传与 brain.db 逐位对账（116,105,304 tokens / 18 桶）；应用运行中 WAL 只读双通道（sqlite3 CLI `-readonly` / node:sqlite）均验证可用；UI 名 DeepSeek V4.1 Flash 1214 对应内部 id，镜像库 `brain-mirror-v2.sqlite` 为 UI 投影无 usage 列，不读 |
| joycode（JoyCode 桌面端） | 路径 `~/.joycode/sessions`（env `TOKENUSAGE_JOYCODE_HOME`），Codex 兼容 rollout 复用 `parseRolloutIncremental`；同步分支 `sync.js` `sourceAllowed("joycode")`（含 WSL `.joycode`、`joycodeDayInventoryCache`、后台轻量集合）；`rollout.js` 已把 `joycode` 纳入 Codex/Acode 同款重建基线、项目 fast path、fork replay skip、事件去重（`joycodeHashes`）与 compaction record 分支；pricing `reasoningIncludedInOutput` 已登记；样本实测 2 会话 / 51 请求 / 4,954,192 tokens，逐列等于 `token_usage_record`；项目归因 `turn_context.cwd` 命中 `baiwumm/token-usage`；`state_5.sqlite threads.tokens_used` 仅线程累计不读 |
| free-pi（Free Pi） | 路径 `~/.free-pi/agent/sessions/**/*.jsonl`（env `TOKENUSAGE_FREE_PI_HOME`）；复用 `parseFreePiIncremental`（Pi 内核 + 游标 `freePi`）；样本 6 文件 / 507 条 usage / 46,736,758 tokens（2026-11-16~12-08），与 `pi` 的 77 文件零重叠、1211 条 record id 在 `pi` 游标零命中 |
| sclaw（SClaw / SCNet） | 路径 `~/.sclaw/agent/sessions` + `~/.sclaw/agent/projects/*/sessions`（env `TOKENUSAGE_SCLAW_HOME`）；复用 `parseSclawIncremental`（游标 `sclaw`）；样本 2 文件 / 14 条 usage / 471,912 tokens（`GLM-5.3-Flash`、`SCNet-Max`） |
| office-raccoon（Office Raccoon / 商汤小浣熊） | 路径 `~/.office-raccoon/agent/sessions/*/session.jsonl`（env `TOKENUSAGE_OFFICE_RACCOON_HOME`）；`readOfficeRaccoonSessionMessages` + 复用 opencode 增量内核（游标 `officeRaccoon`）；样本 2 会话 / 30 次调用 / 744,998 tokens（`sn-deepseek-v4-1-flash-1017`、`sn-sensenova-6-9-flash`） |
| catpaw（CatPaw / 美团妙手） | 路径 `%APPDATA%/catpaw-moon/catpaw-memory-*.db`（env `TOKENUSAGE_CATPAW_HOME`）；SQL 提取 `ui_sdk_messages.payload` 的 `extra.contextInfo.usage`，复用 opencode 增量内核（游标 `catpaw`）；样本 2 会话 / 19 条 usage / 2,420,947 tokens（旧会话模型 unknown，新会话 `DeepSeek-V4.1-Flash`；无 project 归因） |
| qoder 新 JSONL credits 丢弃 | `rollout.js:6785-6793,6892-6929,7001-7039`；status 文案 `status.js:611` |
| qoder legacy SQL / 路径 | `rollout.js:6409-6457`（QODER_USAGE_SQL / resolveQoderDbPath） |
| Trae 本地读取 / history_v2 排除 | `packages/cli/src/lib/trae-db.js:15-45,51-54`；解密 `lib/trae-snapshot.js`（内置共享密钥） |
| trae-cn 账户级 | `trae-cn-config.js:27-37`（opt-in/凭据/端点）、`rollout.js:23598-23849`（account_session_state） |
| cursor 账户级 | `cursor-config.js:91-205,451-538`；去重 `apps/web/src/lib/account/usage.ts:69-144`；会话排除 `normalize.ts:177-179`、`route.ts:130-151` |
| DB 约束 | `supabase/migrations/20261024000000_token_core_tables.sql:91-116`（hourly）、`:118-145`（account_session_states）；`20261025000000_token_sessions.sql:45-46`（CHECK） |
| kiro 估算 / credits sidecar | `rollout.js:8497,8600-8603,8832-8849,9034+` |
| workbuddy SQLite 忽略 | `rollout.js:11018-11023,11141,11770` |
| 云端限额面板（20 家） | `packages/cli/src/lib/usage-limits.js` 的 `getUsageLimits` 及 qoder-limits（含 Desktop 0.4.x `main.log` 的 `[Auth] [AccountUsage]` 摘要扫描 + provenance，2026-11-05）/ qoder-cn-cli-limits / grok-limits / zcode-limits 等；WorkBuddy 国内版与 AI 国际版各自独立（`workbuddy` / `workbuddyAi`，桌面端 IPC，2026-11-15）。读数由 `tokenusage status --limits`（opt-in，2026-11-05 接线；`--json` 的 `limits` 键）渲染为 plan + 各窗口 + credits + provenance；桌面端与 `tokenusage start` 通过 `status --limits --json` 复用同一读取面展示订阅限额与耗尽 ETA（2026-12-02），仅本机计算、不写 token 表；web 端仍无限额面板 |
| 本机 baseline（2026-11-15） | `doctor` `sources.coverage`：30 天窗口 11 个源；队列最新桶 workbuddy（1 天前）；silent >7d：minimax-code / dsh / qoder-cn / trae / pi-minimax-cn 等 7 个（均为停用而非漏采）。逐源核验：opencode 5255 条消息（最后 2026-11-13 15:30，100 桶）、qoder-cn 306 桶（最后 11-02）、pi 最后 11-13、codex 本地 rollout 停于 2026-09-01（无新会话）、copilot/claude/cline 无近 7 天文件 |
| 本机 baseline（2026-10-31） | qoder-cn：38 JSONL / 8397 usage 行 100% credits-only（≈0.64/条）、队列 conv=3146 token=0；Trae CN 库 17/18 行 token_usage（10-26~28，deepseek-v4.1-flash）；Qoder legacy 停写 2026-02-02；队列现有 source：zcode(331)/dsh(89)/opencode(56)/workbuddy(50)/codex(25)/qoder(21)/qoder-cn(14)/pi 系(10)/zed/minimax-code |
