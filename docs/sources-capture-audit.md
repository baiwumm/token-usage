# 来源采集：积分制 / 账户级 / 缺口

**本文档是采集机制的权威参考（长期维护）**；变动任务与结论索引见
`docs/sources-capture-plan.md`，契约见 `docs/cli-contract.md`。改来源采集相关代码前先读本文 +
契约。行业对照参照掘金 jusage，仅取结论，代码不回搬。

> **引用约定**：代码位置一律写**符号名**（函数 / 常量 / 迁移表名），不写行号。`rollout.js`
> 已超 2.4 万行，行号每轮新增来源都会整体漂移；要定位就用 `grep -n "<符号名>"`。

## 1. 核心结论

- CLI 全量 **73 个来源 = 70 个本地 + 3 个账户级**（`cursor` / `trae-cn` / `freebuff`；见
  `packages/cli/src/commands/sync.js` `AUTO_SYNC_SOURCES` / `BACKGROUND_AUTO_SYNC_SOURCES`，
  后者 6 源是前者的子集）。绝大多数来源是**本地真实 token 全量**，按解析内核归类：
  OpenCode 内核、Pi 内核、Codex rollout 内核、DSH 内核、SQLite / JSONL 专用读取器。
  **非标准来源只有 7 处**（§4），其余均为「本地真实 token 全量」或「本机未装/零数据」。
- **Trae 以逐请求口径为准**：`server_history_info` 的 `source='llm_default'` 行每次模型请求
  一行，`extra_info.exact_*` 是权威计数；`chat_turn.context.token_usage` 只存一轮里**最后一次**
  请求，仅当某会话没有任何可用请求行时才回退 `chat_turn`。`history_v2.token_usage` 是消息/
  上下文大小快照，不参与计费。
- **积分制**：`qoder-cn` 新版 JSONL 的 credits-only 行 token 记 0、conversation 照常、credits
  进独立字段（§2）。行业事实：订阅制工具的云端接口只有余额/百分比快照，已知例外是 Cursor
  dashboard CSV 导出与 Freebuff web 控制台 usage-summary（按日总量），本项目均已实现。
- **覆盖入口**：`tokenusage doctor` 的 `sources.coverage` 检查按 30 天窗口列出每个源的最新小时
  桶、桶数与 token 数，超过 7 天无新行的源单列为 silent（`packages/cli/src/lib/doctor.js`
  `checkSourceCoverage`）；最新桶整队列超过 7 天降为 warn——闲置工具正常停写，与解析器故障
  外观相同，需人工判断。
- **失败关闭与游标**：来源读取 / JSON 解析 / SQLite 查询失败会抛错，不写队列、不推进游标
  （不把部分读取误判成权威空快照）。`qwen`（v3 前缀 SHA-256 游标）、`amp`（v3 record 快照 +
  桶聚合缓存）、`warp`（来源级小时桶快照 v2，空 `agent_conversations` 回退 `ai_queries`）均为
  有界快照；文件删除或移出扫描列表时减回旧桶。
- **口径卫生**：`trae`（本地逐请求）与 `trae-cn`（账户级会话快照）互斥，本地库存在时跳过
  账户级 API；kiro CLI 的 chars/4 估算行统一标 `usage_precision: "estimated"`。
- 逐源路径、解析器符号与样本证据见 §8。

## 2. 双平面原则（铁律）

采集面分两个互不混合的平面：

| 平面 | 数据来源 | 形态 | 去向 |
|---|---|---|---|
| **token 面** | 各工具写在本地磁盘的会话日志/数据库 | 真实 token 明细 | `queue.jsonl` → ingest → `token_usage_hourly` / `token_sessions` |
| **积分面** | 云端订阅接口（凭据取自本机登录态） | 余额 / 百分比 / 剩余次数快照 | 仅展示（CLI status 面，`lib/usage-limits.js`），**永不落 token 表** |

铁律：

1. **积分永不换算成 token**。无第一方换算率且随版本/商业策略漂移；`rollout.js` 的 `parseQoderDbIncremental` 已有同样决策（"no first-party evidence for a credit→token rate"），参照项目文档红线同款（"额度百分比不能推导请求次数、Token 数或金额"）。
2. **积分永不并入 token 六元组、成本估算、成就口径**。credits 是独立维度（落库为独立列，展示为独立位置）。
3. credits-only 行**不是错误**：token 记 0、conversation 照常计数，credits 进独立字段（`rollout.js` `parseQoderNewIncremental`）。credits 取 `credits`/`original_credits` 的较大值，且 `billable:false` 但 credits>0 的 0.4.x 行同样准入。

## 3. cursor 账户级机制（详解）

Cursor **没有本地 token 日志**，token 明细只能从云端拿：

| 环节 | 实现 |
|---|---|
| 凭据 | `%APPDATA%\Cursor\User\globalStorage\state.vscdb` → ItemTable 行 `cursorAuth/accessToken`（JWT）；userId 候选 **JWT `sub` 优先**，`~/.cursor/cli-config.json` 的 `authInfo.authId` 兜底，并按候选顺序重试 401（`packages/cli/src/lib/cursor-config.js` `collectCursorSessionUserIds` / `extractCursorAuth`） |
| 取数 | `GET https://cursor.com/api/dashboard/export-usage-events-csv?strategy=tokens`，Cookie `WorkosCursorSessionToken=<userId>%3A%3A<JWT>` + Referer 伪装（`cursor-config.js` `fetchCursorUsageCsv`） |
| 数据形态 | **逐事件 CSV：各 token 列 + 厂商 Cost（USD）**。准入按 **input / cache write / cache read / output 四个分量**判断，cache-only 行不再因 `Total Tokens=0` 被丢；included 请求也计 token。0-token request-only 行**刻意不入库**（A8 决策：会凭空造出活跃日并把 bot/automation 算成对话）。注意：Cost 列虽被 `parseCursorCsv` 解析，但 `normalizeCursorUsage` 不产出成本、`parseCursorApiIncremental` 不写 `total_cost_usd`，因此成本实际仍按「token × 定价」估算（真实成本接线见 `docs/sources-capture-plan.md` A10） |
| 摄取路径 | `parseCursorApiIncremental`（`rollout.js`）：整份 CSV 当权威，从最早记录起清零重灌，走**普通小时桶**（cursor-status 列在 `lib/usage-limits.js`，仅 status） |
| "账户级"语义 | 数据是账号维度而非设备维度：① 跨设备行级 MAX 去重（`apps/web/src/lib/account/usage.ts` `dedupeCursorRows`；cursor 无稳定 session id，`packages/cli/src/lib/account-usage-dedup.js` `dedupeAccountLevelRows`）；② Sessions 页永久排除：`token_sessions` CHECK `lower(source) not in ('cursor','trae-cn','freebuff')`（基础约束见 `supabase/migrations/20261025000000_token_sessions.sql`，`freebuff` 由 `20261126000000_token_sessions_account_level_freebuff.sql` 增量补入）+ 上传两端跳过（CLI `session-upload.js` 的 `ACCOUNT_LEVEL_SOURCES`、服务端 `apps/web/src/app/api/functions/token-usage-ingest/route.ts` 的 `isAccountLevelSessionSource` 分支、`apps/web/src/lib/ingest/normalize.ts` 的 `isAccountLevelSessionSource`） |
| 与 trae-cn 的区别 | **`account_session_state` 队列记录只有 trae-cn 发**（`appendTraeCnSessionStates`，`rollout.js`）；服务端 `normalizeSessionState` 硬编码只收 `source === "trae-cn"`（`apps/web/src/lib/ingest/normalize.ts`）。cursor 不发状态记录 |
| 本机状态 | 未安装 → `isCursorInstalled` 短路（`sync.js` 的 cursor 采集分支），零数据、零请求。`status.js` 无 Cursor 输出行 |

评价：这是全仓库最完整的账户级样板，也是业界唯一的"云端 token 明细"接口，**机制无缺口，不改**。

## 4. 非标准来源清单（7 处）

| # | 来源 | 情况 | 关键代码 | 实测 | 定性 |
|---|---|---|---|---|---|
| 1 | trae（CN 本地库，已修） | `resolveTraeDbPaths` roots 已含 `["Trae","TRAE SOLO","Trae CN"]`；用量以 `server_history_info` 逐请求行为主，`chat_turn` 按会话兜底（cursor v3）。逐请求行的 `exact_token_semantics_v1` 必须是 `provider_raw_usage_completion_includes_reasoning`、`exact_usage_v1` 必须是 `chat_completion`，且 `prompt + completion == total` 才准入；异常行计入 `recordsSkipped` | `trae-db.js`（`projectRequestUsage` / `projectTurnUsage`）、`trae-usage.js` `normalizeTraeRequestUsage`、`rollout.js` `parseTraeIncremental` | `%APPDATA%\Trae CN\...ai-agent\database.db`：`server_history_info` 7,827 条 LLM 请求合计 11.6 亿 token，`chat_turn` 558 轮仅 8,621 万（同一时段差 11.4 倍）；仅 2 行缺 `exact_*`、3 行 total 不自洽；内置共享 SQLCipher 密钥解密成功 | **已接入，逐请求口径** |
| 2 | **qoder / qoder-cn（新版 JSONL）** | credits-only 行不换 token：token 六元组记 0、conversation 照常、credits 进独立字段；credits 取 `credits`/`original_credits` 较大值，`billable:false` + credits>0 也准入，坏时间戳按行丢弃不中断整源 | `rollout.js` `normalizeQoderNewTokens` / `parseQoderNewIncremental`、设计注释 `qoderUsageCredits` | `~/.qoder-cn/projects` 38 个会话 JSONL、8397 条 assistant usage **100% credits-only**（input/output=0，credits≈0.64/条）；队列已采 conv=3146、token=0。`~/.qoder/projects` 为空 | **积分制，credits 字段的受益者** |
| 3 | qoder（国际版 legacy SQLite） | 机制正常，但上游停写 | `%APPDATA%\Qoder\SharedClientCache\cache\db\local.db`，SQL 常量 `QODER_USAGE_SQL`（`rollout.js` `parseQoderDbIncremental`） | 库最后写入 2026-02-02（704 行 token_info 历史已在队列，最后桶 2026-02-02） | 无动作（历史已采） |
| 4 | **kiro（CLI 部分）** | 无真实 token 时按 4 字符/token 估算；SQLite（`user_prompt_length`/`response_size`）与字符回退都标记 `usage_precision: "estimated"`，session 文件带 `input_token_count`/`output_token_count` 时优先真实值；credits 写 sidecar `~/.tokenusage/tracker/kiro-credits.json` 仅诊断、不入队列 | `rollout.js` `KIRO_CLI_CHARS_PER_TOKEN`（=4）、`readKiroCliSessionFiles`、`parseKiroCliIncremental` | 未装（无 sidecar 文件） | 估算制先例，保持 |
| 5 | **cursor** | 账户级 CSV 明细（§3） | `cursor-config.js` 全文件 | 未装，休眠 | 机制完整，不改 |
| 6 | **trae-cn（账户级 API）** | opt-in：`TOKENUSAGE_TRAE_CN_USAGE=1`；凭据 `<APPDATA>/TRAE SOLO CN` 或 `<APPDATA>/Trae CN` 下 `User/globalStorage/storage.json` 的 `iCubeAuthInfo://icube.cloudide`（tc v5 解密）→ `POST https://api.trae.cn/trae/api/v1/pay/query_user_usage_group_by_session`，30 天窗会话快照（两个 CN app dir 都发现）。**本地优先**：本机存在 `Trae`/`TRAE SOLO`/`Trae CN` 数据库且 `trae` 源启用时，账户级 API 会被跳过并打印说明——两者描述同一批会话，本地逐请求更细，同时开启会在仪表盘双计 | `trae-cn-config.js`、`rollout.js` `parseTraeCnApiIncremental`、`sync.js` | 无 `TRAE SOLO CN` 目录 → 通路无对象。注意：status 里的 "Trae SOLO plan: plan Free" 快照（`status.js`、`rollout.js`）是另一条 entitlement 通路，证明 Trae 系登录态可读 | 保持 opt-in 关闭 |
| 7 | **freebuff（Freebuff CLI）** | **已接入（账户级 API，opt-in）**：本地确实只有会话客户端投影、无 token 消耗记录（实测含 32MB 会话全文件字段扫描的结论不变；`log.jsonl` 新出现的 `input_tokens`/`output_tokens` 仅覆盖 compaction 后台摘要调用，非主用量），但 web 控制台的 `GET https://freebuff.com/api/web/usage-summary` 接受 CLI 自身钥匙串令牌作 Bearer（实测 200），返回 `lifetime.days[]` 逐日总量（365 天窗）+ 7 天分项 + streak + 积分面 `sessionCharges`。CLI 按 `TOKENUSAGE_FREEBUFF_USAGE=1` opt-in 拉取，逐日写 `hour_start=<date>T00:00:00.000Z`、model=unknown、input=日总量的桶（无逐模型拆分，不按比例估算），变更日才追加、窗口外不清零；积分面字段不导入。机制详见 `docs/cli-contract.md` §聚合语义「freebuff 账户级机制」 | `freebuff-config.js`（凭据探测 + Windows 凭据管理器 CredRead + fetch 带 401 单次重读重试）、`freebuff-usage.js`（days → 桶，diff 追加）、`sync.js` 闸门块 | 凭据：`~/.config/manicode/credentials.json`（`tokenStore:"keychain"` 元数据）+ 凭据管理器条目 `freebuff-cli/<credentials.json 路径>`（36 字符不透明令牌，Bun.secrets UTF-8 存储）；令牌只在本模块内流转，不入日志不入文档；跨设备同账号靠账户级整行 MAX 去重收敛 | **已采集（账户级，日粒度精确值；本地解析面维持不做）** |
| 附 | workbuddy（SQLite `session_usage`） | 只有 used/size+credits，**刻意忽略**，JSONL 是权威 | `rollout.js` `parseWorkbuddyIncremental` 前的 `session_usage` 查询 | 53 个 JSONL 正常在采 | 忽略正确，保持 |

## 5. 标准来源速览

其余来源（claude、codex、zcode、dsh、opencode、workbuddy、minimax-code、pi、pi-desktop、zed、codebuddy、grok、copilot、gemini、antigravity、cline、kilocode、roocode、kimi、kimi-code、devin、droid、goose、lmstudio、unsloth、anythingllm、craft、muse、omo、omp、hermes、reasonix、dumate、qwenwork、phanthy-code、deveco、loomy、scix、joycode、free-pi、sclaw、office-raccoon、catpaw、deepai、wps-comate、autoclaw、freecode、quwork、lobsterai、acode、every-code、command-code、openclaw、claude-science、kilo-cli、mimo、workbuddy-ai、qoder legacy 等）均为**本地文件/SQLite 直读真实 token**（个别为累计差分快照：goose、zed、reasonix、droid），路径与解析器见 `sync.js` 与 `rollout.js` 各自的 resolve/parse 函数。其中 grok/copilot/kimi/zcode 等**按积分/限额计费但本地有真实 token** 的源，云端限额已由 `lib/usage-limits.js`（20 家，status-only）覆盖——**它们没有采集问题**，只是 status 限额面板已有的素材。

## 6. 保持现状清单（带理由）

| 项 | 理由 |
|---|---|
| cursor 采集机制 | 账户级样板完整、业界孤例；本机未装休眠 |
| trae-cn opt-in 关闭 | 本机无 TRAE SOLO CN；装了再开 env |
| workbuddy SQLite session_usage 忽略 | JSONL 权威，SQLite 只有 used/size+credits |
| kiro CLI 估算（chars/4 + precision 标注） | 合理先例；与 qoder 不同，qoder 拒绝估算是因为 agent 模式的 prompt 内容不在本地、连字符数都没有 |
| grok/copilot/kimi/zcode 等"积分计费但本地有真 token"的源 | 采集无病；云端限额已有 status-only 面板 |
| freebuff 走云端日总量 API（opt-in） | 本地解析面维持不做（客户端投影无消耗记录的结论不变）；web 控制台 usage-summary 接受 CLI 钥匙串令牌，按账户级日桶采集精确值（§4#7）。积分面（sessionCharges / streak）仍不导入 |
| 其余全部本地源 | 机制完整 |

## 7. 口径裁定（数据模型与原则）

- 积分不换 token（§2 铁律 1）；credits 是独立维度，落库为独立列（DB 用 `numeric`）。
- Trae CN 本地库数据并入 `source: "trae"`（展示层 canonical `trae-cn|trae→trae`，见
  `apps/web/src/lib/sources.ts`；`trae-cn` id 保留给账户级 API 源，`token_sessions` CHECK 排除它）。
- Cursor 0-token request-only 行不入库（会造出活跃日并把自动化请求算成对话）；cache-only 行
  仍准入（token 非零）。
- Qoder Desktop 0.4.x 限额由本机 `main.log` 的 `[Auth] [AccountUsage]` 摘要兜底，快照带自身
  观测时间作为 provenance；仍属 status/限额面，不落 token 表，也不改契约。

## 8. 证据索引

| 主题 | 位置 |
|---|---|
| 来源总清单 | `packages/cli/src/commands/sync.js`（AUTO + BACKGROUND）；账户级标记 `packages/cli/src/lib/session-upload.js` `ACCOUNT_LEVEL_SOURCES`（`source-metadata.js` 已退役，`test/packaging.test.js` 断言其保持删除） |
| qwenwork（千问办公桌面端） | 路径 `packages/cli/src/lib/install-resolver.js` `resolveQwenWorkNativeDbPath`；同步分支 `sync.js` `sourceAllowed("qwenwork")`；样本实测 124 条带 token 的 assistant 消息（约 1714 万 token，`providerID` anthropic/zai），与本地 opencode DB message ID 零重叠 |
| phanthy-code（Phanthy Code） | 路径 `packages/cli/src/lib/install-resolver.js` `resolvePhanthyCodeNativeDbPath`；同步分支 `sync.js` `sourceAllowed("phanthy-code")`；样本实测 86 条带 token 的 assistant 消息（约 2562 万 token，`modelID` deepseek-v4.1-flash-1214，`providerID` phanthy）；DB 在 `~/.local/share/phanthy-codeo/opencode.db` |
| deveco（DevEco Code） | 路径 `packages/cli/src/lib/install-resolver.js` `resolveDevecoNativeDbPath`（`~/.local/share/deveco/deveco-stable.db`，env `TOKENUSAGE_DEVECO_HOME`）；同步分支 `sync.js` `sourceAllowed("deveco")`；样本实测 2 条带 token 的 assistant 消息（合计 52,732 tokens，`modelID` DeepSeek-V4.1-Flash-1017，`providerID` deveco），项目归因 `message.data.path.cwd` 命中 `E:/company-project/partner-manager-antd-v3`；`~/.local/share/deveco-cli` 无 usage、`auth.json` 不读 |
| loomy（Loomy 桌面端） | 路径 `packages/cli/src/lib/loomy-db.js` `resolveLoomyNativeDbPath`（`~/.loomy/data/loomy.sqlite`，env `TOKENUSAGE_LOOMY_HOME`）；读行 + 口径归一 `readLoomyDbMessages`；同步分支 `sync.js` `sourceAllowed("loomy")`；包含式 input 拆分 `normalizeLoomyUsage`；样本实测 108 条带 usage 的 assistant 消息（约 1116 万 token，`modelID` deepseek-v4.1-flash-1017，`providerID` official），DB 对账与队列 last-wins 逐列相等（108 条 / 11,160,952）；全局 `~/.local/share/opencode/opencode.db` 无 `.loomy` 目录会话，当前与 opencode 源零重叠（若把 harness 切成 opencode 需重新核） |
| scix（Scix 桌面端） | 路径 `packages/cli/src/lib/scix-db.js` `resolveScixNativeDbPath`（`~/.bohrium/brain.db`，env `TOKENUSAGE_SCIX_HOME`）；call-start/call-end 按 callId join + disjoint 归一 `readScixDbMessages` / `normalizeScixUsage`；同步分支 `sync.js` `sourceAllowed("scix")`；样本实测 617 次调用（input 3,491,594 / output 731,342 / cacheRead 111,882,368，purpose agent 606 + compaction 6 + session-title 3 + tool-batch-summary 2），上传与 brain.db 逐位对账（116,105,304 tokens / 18 桶）；应用运行中 WAL 只读双通道（sqlite3 CLI `-readonly` / node:sqlite）均验证可用；UI 名 DeepSeek V4.1 Flash 1214 对应内部 id，镜像库 `brain-mirror-v2.sqlite` 为 UI 投影无 usage 列，不读 |
| joycode（JoyCode 桌面端） | 路径 `~/.joycode/sessions`（env `TOKENUSAGE_JOYCODE_HOME`），Codex 兼容 rollout 复用 `parseRolloutIncremental`；同步分支 `sync.js` `sourceAllowed("joycode")`（含 WSL `.joycode`、`joycodeDayInventoryCache`、后台轻量集合）；`rollout.js` 已把 `joycode` 纳入 Codex/Acode 同款重建基线、项目 fast path、fork replay skip、事件去重（`joycodeHashes`）与 compaction record 分支；pricing `reasoningIncludedInOutput` 已登记；样本实测 2 会话 / 51 请求 / 4,954,192 tokens，逐列等于 `token_usage_record`；项目归因 `turn_context.cwd` 命中 `baiwumm/token-usage`；`state_5.sqlite threads.tokens_used` 仅线程累计不读 |
| free-pi（Free Pi） | 路径 `~/.free-pi/agent/sessions/**/*.jsonl`（env `TOKENUSAGE_FREE_PI_HOME`）；复用 `parseFreePiIncremental`（Pi 内核 + 游标 `freePi`）；样本 6 文件 / 507 条 usage / 46,736,758 tokens，与 `pi` 的 77 文件零重叠、1211 条 record id 在 `pi` 游标零命中 |
| sclaw（SClaw / SCNet） | 路径 `~/.sclaw/agent/sessions` + `~/.sclaw/agent/projects/*/sessions`（env `TOKENUSAGE_SCLAW_HOME`）；复用 `parseSclawIncremental`（游标 `sclaw`）；样本 2 文件 / 14 条 usage / 471,912 tokens（`GLM-5.3-Flash`、`SCNet-Max`） |
| office-raccoon（Office Raccoon / 商汤小浣熊） | 路径 `~/.office-raccoon/agent/sessions/*/session.jsonl`（env `TOKENUSAGE_OFFICE_RACCOON_HOME`）；`readOfficeRaccoonSessionMessages` + 复用 opencode 增量内核（游标 `officeRaccoon`）；样本 2 会话 / 30 次调用 / 744,998 tokens（`sn-deepseek-v4-1-flash-1017`、`sn-sensenova-6-9-flash`） |
| catpaw（CatPaw / 美团妙手） | 路径 `%APPDATA%/catpaw-moon/catpaw-memory-*.db`（env `TOKENUSAGE_CATPAW_HOME`）；SQL 提取 `ui_sdk_messages.payload` 的 `extra.contextInfo.usage`，复用 opencode 增量内核（游标 `catpaw`）；样本 2 会话 / 19 条 usage / 2,420,947 tokens（旧会话模型 unknown，新会话 `DeepSeek-V4.1-Flash`；无 project 归因） |
| deepai（DeepAI Code） | 路径 `~/.deepai-code/userdata/deepai/pi/<scope>/sessions/**/*.jsonl`（env `TOKENUSAGE_DEEPAI_HOME` / `TOKENUSAGE_DEEPAI_USERDATA`）；`resolveDeepaiCodeSessionFiles` + `parseDeepaiCodeIncremental`（Pi 内核 + 游标 `deepai`）；`usage.cost` 恒 0 忽略，`usage.reasoning` 为 output 子集不双计；按上游格式与合成 fixture 验证 |
| wps-comate（WPS Comate） | 路径 `~/.wpscomate/agent/task-sessions/*.jsonl`（env `TOKENUSAGE_WPS_COMATE_HOME` / `WPS_COMATE_HOME`）；`readWpsComateSessionMessages` + 共用 opencode 内核（游标 `wpsComate`）；模型短名 `responseModel` 优先；按上游格式与合成 fixture 验证 |
| pi-desktop（PI-Desktop） | 路径 `~/.pi-desktop/pi.sqlite`（env `TOKENUSAGE_PI_DESKTOP_HOME` / `PI_DESKTOP_HOME`）；`readPiDesktopMessages` 合并 `operations[]` 按模型生成累计快照，共用 opencode 内核差分（游标 `piDesktop`）；按上游格式与合成 SQLite fixture 验证 |
| autoclaw（AutoClaw / 智谱澳龙） | 路径 `~/.openclaw-autoclaw` / `~/.autoclaw`（含 profile 根，env `TOKENUSAGE_AUTOCLAW_HOME` / `AUTOCLAW_STATE_DIR`）；`readAutoclawSessionMessages` 转发 toolCall 仓库根路径做项目归因，共用 opencode 内核（游标 `autoclaw`）；按上游格式与合成 fixture 验证 |
| codearts-agent（华为 CodeArts Agent） | 路径 `~/.codeartsdoer/codearts-data/opencode.db`（env `TOKENUSAGE_CODEARTS_AGENT_HOME` / `_DB`）；`resolveCodeArtsAgentDbPath` + `readCodeArtsAgentMessagesIncremental`（复用 `readOpencodeDbMessagesIncremental` 的 v1/v2 union 与 rowid/time_updated 水位）+ 共用 opencode 内核（游标 `codeartsAgent`）；合成 SQLite fixture 覆盖 v1、v1+v2 过渡、空闲边界重读、追加新行、缺库/缺表 |
| kinetaios（KinetAios） | 路径 `<userData>/KinetAios/history.db`（env `TOKENUSAGE_KINETAIOS_DB` / `_HOME`）；`readKinetaiosUsageRows`（`cost_log JOIN conversations`，排除 `engine IN ('claudeCode','codex')`，`cwd` 写 `data.path`）+ opencode 内核 + `costForEntry` 写 `total_cost_usd`；权威成本白名单四处（CLI `pricing/index.js`、web `pricing/index.ts`、monitor-ui `pricing.ts`、web `account/series.ts`）；合成 SQLite fixture 覆盖真实 USD 与幂等 |
| opensquilla（OpenSquilla） | 路径 `<state>/sessions.db`（`usage_events` + `usage_event_items`，仅 finalized；env `TOKENUSAGE_OPENSQUILLA_DB` / `_HOME`）；`readOpenSquillaUsageRows` 拆包含式 input、zero reasoning，共用 opencode 内核（游标 `opensquilla`）；合成 SQLite fixture 覆盖含缓存行、秒级时间、跨库副本去重 |
| teleagent（TeleAgent / 天翼 AI 星辰） | 路径：日志 `.../TeleAgent/users/**/super-agent-server-*.log`（旧版）与 `.../TeleAgent/users/*/teleagent.db`（v3.3+，XDG 数据目录 + Windows 旧 `%LOCALAPPDATA%` 候选，env `TOKENUSAGE_TELEAGENT_LOGS`）；`resolveTeleAgentLogFiles` / `resolveTeleAgentDbFiles` + `readTeleAgentDbMessagesIncremental`（按数据库身份与 rowid/更新时间水位增量读取，`normalizeTeleAgentDbTokens` 拆包含式 input / reasoning 子集，`session.directory` → `path.cwd`）+ `parseTeleAgentIncremental`（日志字节 offset、半行保留、request_id 去重、模型行映射，DB 游标保存在 `cursors.teleagent.dbCursors`），共用 opencode 内核（游标 `teleagent`）；合成日志与 SQLite fixture 覆盖跨行、截断、包含式拆解、项目归因、增量/替换库重读与幂等 |
| dumate（DuMate / 百度千帆桌面端） | 路径 `%APPDATA%/qianfan-desktop-app/qianfan_desk_xdg/**/data/opencode/opencode.db`（env `TOKENUSAGE_DUMATE_HOME`，接受 data/opencode 目录或安装 XDG 根）；`readDumateDbMessagesIncremental` 按数据库身份与 rowid/更新时间水位增量读取，只采 `QianfanPersonalQuota`，跨安装目录按 `session|id` 选最新副本并用 `sourceUpdatedAt` 防旧副本回滚，reasoning 从 output 拆分；每个数据库游标保存在 `cursors.dumate.dbCursors`；合成 SQLite fixture 覆盖增量、替换库重读与幂等 |
| freecode（Freecode 桌面端） | 路径 `~/.freecode/native/data/opencode/opencode.db`（env `TOKENUSAGE_FREECODE_HOME`）；`resolveFreecodeNativeDbPath`（`install-resolver.js`）+ `sync.js` `sourceAllowed("freecode")` 复用 `parseOpencodeDbForInstall`（`readOpencodeDbMessages` + `parseOpencodeDbIncremental`，游标 `freecode`）；本机样本 91 条带 tokens / 7,447,157 tokens / 项目 `F:/projects/okr-tree`，隔离 sync 队列逐列对账；合成 v2 SQLite fixture 覆盖项目归因与幂等 |
| quwork（QuWork 桌面端） | 路径 `~/.qurwork-desktop-dsh/.dsh/sessions`（env `TOKENUSAGE_QUWORK_HOME`）；`rollout.js` `resolveQuworkHome` / `resolveQuworkSessionFiles` / `parseQuworkIncremental`（DSH 内核参数化 `source` / `stateKey`，默认 `dsh` 行为不变）+ `sync.js` `sourceAllowed("quwork")`；本机样本 2 会话 / 1 次调用 / 23,175 tokens，隔离 sync 队列对账；合成 v4 多帧 zstd fixture 覆盖幂等与 `dsh` 默认路径回归 |
| lobsterai（LobsterAI 桌面端） | 路径 `<userData>/LobsterAI/dsh-profile/sessions`（Windows `%APPDATA%` / macOS `~/Library/Application Support` / Linux `${XDG_CONFIG_HOME:-~/.config}`，env `TOKENUSAGE_LOBSTERAI_HOME`）；`rollout.js` `resolveLobsteraiHome` / `resolveLobsteraiSessionFiles` / `parseLobsteraiIncremental`（DSH 内核参数化 `source` / `stateKey`，默认 `dsh` 行为不变）+ `sync.js` `sourceAllowed("lobsterai")`；本机样本 1 会话 / 128 条 `assistant/message` / 58,980,174 tokens（`kimi-k3.2-flash`），隔离 sync 队列对账；合成 v4 多帧 zstd fixture 覆盖平台默认目录、幂等与 `dsh`/`quwork` 游标隔离 |
| qoder 新 JSONL credits 丢弃 | `rollout.js` `normalizeQoderNewTokens` / `parseQoderNewIncremental`；status 文案 `status.js` 的 qoder 状态行 |
| qoder legacy SQL / 路径 | `rollout.js` `QODER_USAGE_SQL` / `resolveQoderDbPath` |
| Trae 本地读取 / history_v2 排除 | `packages/cli/src/lib/trae-db.js` `resolveTraeDbPaths`；解密 `lib/trae-snapshot.js`（内置共享密钥） |
| trae-cn 账户级 | `trae-cn-config.js`（opt-in/凭据/端点）、`rollout.js` 的 `account_session_state` 段（`appendTraeCnSessionStates`） |
| cursor 账户级 | `cursor-config.js`（`extractCursorAuth` / `fetchCursorProtoRpc` / `parseCursorCsv`）；去重 `apps/web/src/lib/account/usage.ts` `dedupeCursorRows`；会话排除 `normalize.ts` `isAccountLevelSessionSource`、`token-usage-ingest/route.ts` |
| DB 约束 | `supabase/migrations/20261024000000_token_core_tables.sql`（`token_usage_hourly`、`token_account_session_states`）；`20261025000000_token_sessions.sql`（CHECK 约束） |
| kiro 估算 / credits sidecar | `rollout.js` `KIRO_CLI_CHARS_PER_TOKEN`、`resolveKiroCliDbPath`、`readKiroCliSessionTurns` |
| workbuddy SQLite 忽略 | `rollout.js` `parseWorkbuddyIncremental` 前的 `session_usage` 查询 |
| 云端限额面板（20 家） | `packages/cli/src/lib/usage-limits.js` 的 `getUsageLimits` 及 qoder-limits（含 Desktop 0.4.x `main.log` 的 `[Auth] [AccountUsage]` 摘要扫描 + provenance）/ qoder-cn-cli-limits / grok-limits / zcode-limits 等；WorkBuddy 国内版与 AI 国际版各自独立（`workbuddy` / `workbuddyAi`，桌面端 IPC）。读数由 `tokenusage status --limits`（opt-in；`--json` 的 `limits` 键）渲染为 plan + 各窗口 + credits + provenance；桌面端与 `tokenusage start` 通过 `status --limits --json` 复用同一读取面展示订阅限额与耗尽 ETA，仅本机计算、不写 token 表；web 端仍无限额面板 |
