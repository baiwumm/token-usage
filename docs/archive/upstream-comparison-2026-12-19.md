# 上游对照：juejin-usage / TokenTracker vs Token Usage

- 日期：2026-12-19
- 对象：本仓库 `baiwumm/token-usage`（下文「我们」）、`juejin-cn/juejin-usage`（下文「掘金」）、
  `xiufengsun/TokenTracker`（下文「TT」）
- 方法：三仓本地 main 全量静态扫描（HEAD：我们 `a181ff0`、掘金 `b3e023f`、TT `a4f93d30`），
  只读代码与文档，**未改动任何代码、未跑任何测试**。行号引用只用于定位，不作为契约。
- 结论先行：**采集器综合我们更好，但有三处真实短板；功能面只有 3 件事值得做，其余多数不建议。**

---

## 0. TL;DR

1. **采集器：我们赢**。66 个自动同步源（掘金 42、TT 51），账户级源 3 家（TT 2、掘金 1），
   逐源 token 口径都做了书面裁定并落进 `docs/sources-capture-audit.md`。三家在增量、半写行、
   last-wins 上同源同水平。
2. **但我们输三处**：
   - 测试密度：我们 CLI 12.8k 行测试 / 82.0k 行源码（0.16）；TT 196k / 109k（1.80）；
     掘金 29k / 110k（0.26）。我们新增的 18 个源多数只有一次性实测，没有常驻回归。
   - Cursor 新账单接口：TT 与掘金都在 12 月接了 `v2/query-billing-items`，我们的 fork 只有 CSV 导出。
   - 价格流水：我们的打包基线 `seed-snapshot.json` 停在 2026-11-06，没有自动同步与变更审计；
     掘金有 `scripts/sync-pricing.mjs` + `chore(pricing)` PR 流水。扫描中还发现第三份定价副本
     （`packages/monitor-ui/src/lib/pricing-curated.json`）**已经漂移**且无人守护（缺 `glm-5.4`）。
3. **功能面**：真正值得做的 3 件（P1）——① 限额面板进「本地查看器 + 桌面端」；② 定价快照自动同步；
   ③ 源级 fixture 表驱动回归。其余（Wrapped 托管分享、Sessions SWR、what's-new、多语言、排行榜、
   Pet/Skills、3D 热图、三套原生壳）按「收益 ÷ 成本」判定为 P2/不做。
4. **最大的隐性收益不是抄功能**，而是把「与上游 TokenTracker 的 parser diff」变成季度例行
   （见 §6 R1）。我们的 CLI 是它的 fork，上游每月都在修解析器，逐条重写比追 diff 贵得多。

---

## 1. 前提与边界（读这份报告前必须知道）

### 1.1 我们的 CLI 是 TT 的 fork

`THIRD_PARTY_NOTICES.md` §「上游 TokenTracker（CLI 代码来源）」写明：`packages/cli/` fork 自
TokenTracker（MIT），会话解析器、hook 集成与上传骨架沿用上游，上报目标与契约换成本仓库。
**因此「采集器对比」本质是「分叉 vs 上游 vs 第三方」**，不是两个独立实现从零比较：

- 共享 DNA：`rollout.js` 单体解析内核、`jsonl-lines.js` 字节行读取、`upload-queue.js` 的
  append-only 队列 + 字节 offset、last-wins 小时桶、inode+offset 游标、message hash 去重。
- 分叉后的各自演化：我们→自托管 Supabase 契约 + 18 个新源 + 口径文档；TT→桌面三端 + 云端 SaaS
  + 限额/技能/宠物；掘金→独立重写（TS、per-parser 文件拆分、月分片队列、闭源云）。

这决定了两条判断：
- **凡是「我们缺的机制」大概率能从上游 diff 里直接拿**（而不是重新设计）；
- **凡是「TT 有而 CLI 层没有的功能」多半是桌面/云端能力**，与我们自托管 Web 的形态不匹配。

### 1.2 我们已有的明确边界（不要重复建议）

`docs/requirements.md` §边界 已写死不做的：排行榜、上游云端成就、pet/quota 桌面 widget、
`/selfhost` 降级页、社区多实例面板、数据导入导出工具；上游**不移植**：Limits（provider 配额）、
Skills、Cloud/Leaderboard/Pet/Widgets/IP check；桌面端仅 Windows（macOS/Linux 2026-11-30 推迟）。

本报告的建议若与上述冲突，会显式标出并说明「改的是哪一条边界」。**没有一条建议要求推翻现有边界。**

### 1.3 局限

- 未在真机验证 Cursor / Ollama / macOS 相关行为，凡涉及这三者均标「先验证」。
- 三方测试均未执行，数字为静态文件/行数统计。
- TT 与掘金的云端是闭源或多租户 SaaS，本报告只取其「可搬到单实例自托管」的部分。

---

## 2. 三家是什么

| 维度 | 我们 Token Usage | TokenTracker（TT） | juejin-usage（掘金） |
| --- | --- | --- | --- |
| 定位 | 自托管单实例多用户（一个邮箱、多设备） | 云 SaaS + 多端桌面 | 云 SaaS + 桌面 |
| 后端 | 自己的 Supabase（service-role + RLS 零 policy） | Cloudflare Worker + D1（自建账号/计费） | 闭源 `api.juejin.cn` |
| Web | Next.js 16 + HeroUI 3 + Tailwind 4 | React + Vite（+ Electron 死代码） | React + Vite |
| 桌面 | Tauri 2（仅 Windows）+ CLI `start` 本地查看器 | macOS Swift 菜单栏/Widget + WinForms + Tauri Linux | Tauri 2（+ 已停维护的 Electron） |
| 采集 CLI | Node，66 源 | Node，51 源 | Node/TS，42 源 |
| 限额探测 | 20 家（仅 CLI status 展示） | 23 家（Web/桌面 Limits 页） | 14 通道（桌面订阅面板） |
| 文案语言 | 中/英 2 种 | 7 种（en/zh-CN/zh-TW/ja/ko/de/fr） | 中文硬编码 |
| 测试量 | 177 文件 / 约 29k 行 | 507 文件 / 196k 行 | 155+ 文件 / 约 29k 行 |
| 许可 | MIT（含上游衍生声明） | MIT | MIT |
| 参考价值 | — | **采集器与桌面体验**的同类最优 | **解析器工程化与定价流水**的样本 |

三家并集的来源数是 72（66 + TT 独有的 3 + 掘金独有的 3），**我们覆盖了并集的 92%**。

---

## 3. 采集器横评（问题 2 的直接回答）

### 3.1 覆盖面

| | 我们 | TT | 掘金 |
| --- | --- | --- | --- |
| 自动同步源 | **66** | 51 | 42 |
| 账户级（云端取数） | **3**：cursor / trae-cn / freebuff | 2：cursor / trae-cn | 1：cursor |
| 积分/估算类先例 | kiro（chars/4，标 `usage_precision`）、qoder-cn（credits-only） | Grok Build 累计 total、TRAE CN 快照 | 5 类 token + 按源校正 |

**相对 TT 我们多 18 个源**：`amp, autoclaw, catpaw, deveco, freebuff, joycode, loomy,
office-raccoon, phanthy-code, pi-desktop, prime-agent, qwen, qwenwork, scix, sclaw, stepcode,
warp, wps-comate`（其中 amp / qwen / wps-comate / autoclaw / deveco / pi-desktop 掘金也有）。

**我们缺的 6 个源**（并集里唯一没覆盖的）：

| 源 | 谁有 | 机制 | 值不值得补 |
| --- | --- | --- | --- |
| `ollama` | TT | 本地代理 `ollama-proxy.js`，用户把请求改走代理才计数 | 不建议：Ollama 本地 API 无 token 计量，必须改用户路由，收益/成本比差 |
| `mlx` | TT | `mlx-hook.js`，Apple MLX 本地推理 hook | 不建议：macOS-only，我们的桌面端也不在 macOS |
| `opensquilla` | TT | SQLite 直读（同类 agent 长尾） | 待定：先确认是否有用户，长尾源边际收益趋零 |
| `teleagent` / `codearts-agent` / `kinetaios` | 掘金 | 各自本地库/日志 | 不建议：国产 IDE 长尾，无用户证据前不接 |

> 判断标准：**新源的成本不是解析器，是「永久维护 + 每源口径核对」**。我们 66 源已经超过任何
> 单用户的安装面，继续堆长尾的边际收益低于把现有源测稳。

### 3.2 解析口径（token 语义）

三家都遇到过「包含式 input」「reasoning 双计」「cache 独立/包含」的坑，处理方式：

- **我们**：把口径裁定写成纪律文档（`docs/sources-capture-audit.md` §1、§4），逐源记录
  「为什么这么拆」。例：loomy 的 `inputTokens` 是含缓存的包含式，实测不拆会虚高 ~10 倍；
  scix 是 disjoint 计数，start/end 必须按 `callId` join（按相邻 seq 配对实测 83/487 错配）；
  autoclaw 的 `input` 含 `cacheRead`，先减再入桶。
- **TT**：README 有口径表（`README.md:266,287,306`），但大量口径注释散在 28k 行的 `rollout.js` 里，
  新人只能靠读代码。
- **掘金**：`types.ts` 定义 5 类 token（缓存读/写、推理）+ 实报成本，per-parser 文件独立，
  `parsers/claude.ts` 等各自带注释；口径知识随文件分布，比 TT 好读。

**结论：口径严谨度我们 ≥ 掘金 > TT**（我们胜在有唯一权威文档 + 逐源实测记录，掘金胜在文件切分）。
代价是 `rollout.js` 26,228 行——这点 TT 28k 更糟，掘金最好。**这笔债不建议现在还**（见 §4 不抄清单）。

### 3.3 增量与去重

| 机制 | 我们 | TT | 掘金 |
| --- | --- | --- | --- |
| 文件游标 | inode + 字节 offset（`rollout.js`） | 同源 | 字节游标，未终结末行不提交（`parsers/jsonl-tail.ts`） |
| 换 inode / 截断 | 归零重读 | 归零重读 | inode 变化即重读，文件消失清游标 |
| 消息级去重 | message key / 事件 hash / 前缀 hash | 同源 | 消息键 + 差分 |
| 云端 last-wins | `(source, model, hour_start)` 整行 upsert | `["hourly",source,model,hour_start]` | 队列 last-wins + 月分片 |
| 重放保护 | 字节 offset + `upload_id` | 字节 offset + `upload_id` | sha256 前 16 位差分（`upload/state.ts`） |
| 账户级去重 | 行级 MAX（cursor/trae-cn/freebuff） | 行级 MAX（cursor/trae-cn） | local-wins reconcile |

三家在这一层**没有实质差距**。掘金的 sha256 差分上传状态在「历史极长、断点极多」时更稳，
但它带来的复杂度（状态文件 + 差分算法）对我们这种「单队列 1MB 尾窗 + 整行幂等」并不划算。

### 3.4 队列与上传

- **我们**：单一 `queue.jsonl`（append-only）+ `queue.state.json` 字节 offset；8MB 超长行熔断
  （`upload-queue.js` `MAX_RECORD_BYTES`）避免坏行 OOM；`queue-drain.js` / `queue-backup.js` /
  `upload-throttle.js`；批量 + 退避 + 单飞。
- **TT**：同构，但多一套 recent-first 压缩 + 指纹校验 + repair 状态机（`upload-queue.js:139-200`、
  `sync.js:5075-5155`）。**这是它的过度设计**：字节偏移错一处就重放/丢行，作者自己的测试也主要在
  防这类回归。
- **掘金**：`queue/YYYY-MM.jsonl` 月分片 + manifest + 8MB 压实 + 按源游标分片
  （`queue/index.ts:311,147`）；上传补报阶梯 30s→300s、批 500、429 按 Retry-After 重试 4 次。
  **长期运行可扩展性最好**，但多一份 manifest 一致性负担。

**结论：我们最简单且够用；掘金在「几年不断累积的历史」上更强；TT 的最复杂。**

### 3.5 健壮性

| 场景 | 我们 | TT | 掘金 |
| --- | --- | --- | --- |
| 半写行 | 未终结不推进 offset（`jsonl-lines.js`） | 同源 | 同源（`jsonl-tail.ts:1`） |
| 超大单行 | 8MB 熔断后整体跳过（字节计费） | 同源 | 超限跳过 |
| zstd（Codex/DSH） | 有界解码 + 帧头扫描（`inspectDshZstdFrames` / `decodeDshZstd`，共享输出上限） | 同源 + 12 月加固「无 content size」帧 | `codex.jsonl.zst` 帧解析 + SQLite ledger 校正 |
| SQLite 被锁 | 只读双通道（sqlite3 CLI `-readonly` / node:sqlite），WAL 只读 | `sqlite-reader.js` 回退链 | 锁库时复制快照，>512MB 放弃 |
| 多 root / WSL | `scan-roots.js` + `wsl-probe.js` 五模式 | 同源 + splitScanRoots | 自定义扫描根 |
| 多账户 | 限额缓存按 identity 分区 | 同源（`limits-cache.js`） | 订阅读取按 source 区分 desktop/code |

**结论：持平。** TT 12 月的 zstd 加固我们已有等价实现（`rollout.js` 帧扫描 + 输出上限），
不必再抄。

### 3.6 限额探测（provider 配额）

| | 我们 | TT | 掘金 |
| --- | --- | --- | --- |
| 家数 | 20 | 23 | 14 |
| 覆盖面 | Claude、Codex、Cursor、Copilot、Gemini、Kimi、Kiro、Antigravity、Grok、ZCode、OpenCode Go、CommandCode、Devin、WorkBuddy(+AI)、Qoder(+CN)、Ark Coding/Agent Plan、DeepSeek | 同左覆盖大部分，**多** Muse、Doubao、Trae CN、customCredits；**少** Ark plans、WorkBuddy | 14 通道（Claude/Kimi/Qoder/Grok/Kiro 等） |
| 官方主机内部端点 | Claude oauth/usage、Codex wham/usage、Copilot internal、Gemini cloudcode、Antigravity Cloud Code | 同左 | 同左（部分） |
| 逆向/cookie/keychain | Cursor dashboard session、Qoder cookie | 同左 **+** Doubao Chromium cookie+keychain、Trae CN 内部 API | 较少 |
| 缓存语义 | 成功才写、原子 rename、reset 过期即弃、auth 错误穿透 | 15 家共用 `limits-cache.js` | 60s 缓存 + 失败回退上次成功 |
| 展示面 | **仅 `tokenusage status` 终端** | Web/桌面 Limits 页（含 pace/预测提醒） | 桌面订阅面板 |

**结论：数据层我们与 TT 持平（20 vs 23，各有独有项），展示层我们明显落后**——
这是本报告第一条 P1 建议的来源。

风险提示（三家共有）：逆向端点、cookie 解密、keychain 读取都会随客户端升级静默失效；
TT 的 23 家里 `qoder-limits.js` 单文件 8183 行，是维护黑洞的反面教材。**我们不应继续扩家数。**

### 3.7 定价

| | 我们 | TT | 掘金 |
| --- | --- | --- | --- |
| 数据源 | LiteLLM 快照（3930 模型，`_meta` 2026-11-06 生成）+ 人工 curated（含 69 条从掘金导入）+ 云端 overlay | LiteLLM 24h 磁盘缓存 + curated + seed | models.dev 官方渠道 518 条 + 手工 OVERRIDES |
| 运行时刷新 | **有**（24h TTL + 原子写缓存） | 有 | 有（启动拉一次 + 磁盘缓存） |
| 匹配 | exact → dot → strip → prefix → fuzzy | 同级 | **8 级**（exact→alias→tier→后缀→前缀→fuzzy→default） |
| 覆盖率诊断 | `doctor` `pricing.coverage` | 19 个定价测试文件 | 逐模型测试防 catch-all 吞价 |
| 变更审计 | **无**（种子靠人工重建） | 无 | **有**（`_meta` 记录 kept/added/changed + CI PR） |

**结论：功能我们与 TT/掘金持平，工程流水掘金最强。** 我们的运行时拉取已经把「数字过期」风险降了
大半，缺的是「包内基线可审计 + 可自动更新」。

### 3.8 诊断与测试

| | 我们 | TT | 掘金 |
| --- | --- | --- | --- |
| 测试文件/行数 | 69/12.8k（CLI）+74/16.1k（web） | **507/196k** | 155+/29k |
| 测试形态 | 单元 + 契约 + golden（`pricing-parity`、`packaging`、`cli-surface`） | node:test + HOME/APPDATA 隔离 helper | node:test + 平台夹具 + Tauri golden 响应比对 |
| CI | `pnpm verify`（lint+tsc+test+build，ubuntu）+ Rust 门禁 + 语义化发版 | 4 job 跨平台矩阵 | 三平台矩阵 + 打包后测试 |
| 诊断命令 | `doctor`（`sources.coverage` / `pricing.coverage`）+ `diagnostics` | `doctor` + `diagnostics` + `usage-health` | `doctor` 分类体检 + 阶段 CPU 计时 |

**结论：他们明显做得好的地方就是这一格。** 我们 18 个新源里只有少数有独立测试文件
（多数集中在 `new-sources.test.js`，且以「解析出非零 token」为主，不校验口径）；
上游格式一变，我们大概率是「静默归零」而不是「CI 红」。

### 3.9 评分表与结论

| 维度 | 我们 | TT | 掘金 | 判定 |
| --- | --- | --- | --- | --- |
| 来源覆盖 | ✅ 66 | 51 | 42 | **我们赢** |
| 账户级源 | ✅ 3 | 2 | 1 | **我们赢** |
| 口径裁定与文档 | ✅ 唯一权威文档 | 散落 | 分文件可读 | **我们赢** |
| 增量/去重 | ✅ | ✅ | ✅ | 持平 |
| 队列/上传 | ✅ 最简 | ⚠️ 过度 | ✅ 最可扩展 | 我们与掘金各有所长 |
| 健壮性 | ✅ | ✅ | ✅ | 持平 |
| 限额数据面 | ✅ 20 | ✅ 23 | 14 | TT 略多，我们够用 |
| 限额展示面 | ❌ 仅终端 | ✅ 页面 | ✅ 面板 | **他们赢** |
| 定价数据面 | ✅ | ✅ | ✅ | 持平 |
| 定价流水 | ❌ 无 | ⚠️ 无 | ✅ 有 | **掘金赢** |
| 解析器可维护性 | ⚠️ 26k 单文件 | ❌ 28k 单文件 | ✅ 分文件 | 掘金赢（我们不现在还） |
| 测试密度 | ⚠️ 0.16 | ✅ 1.80 | 0.26 | **他们赢** |
| Cursor 账单接口 | ❌ 仅 CSV | ✅ CSV+V2 | ✅ CSV+V2 | **他们赢** |

**回答「谁更好」：**
- 若问题是「采集器功能与覆盖面谁更强」——**我们**，且不是微弱领先。
- 若问题是「采集器工程可靠性谁更强」——**TT 的测试与掘金的结构**更好，我们居中；
  但 TT 的可靠性是靠 196k 行测试和一套 repair 状态机堆出来的，它的维护成本也最高。
- 若问题是「谁更适合自托管」——只有我们：他们两家都没有可自部署后端。

---

## 4. 他们做得更好、且值得参考的功能（问题 1）

判定标准（用户要求「有实际收益 + 简洁」）：
1. 能不能复用我们**已有的数据**（不新增采集面）；
2. 是否落在**已有模块**里（不新增服务/进程）；
3. 维护成本是否**一次性**（不需要长期运营，如排行榜要审核、分享要存储）。

### P1-1 限额面板进「本地查看器 + 桌面端」

- **他们怎么做**：TT `dashboard/src/pages/LimitsPage.jsx` 把 23 家窗口（5h/周/credits）渲染成卡片，
  带 reset 倒计时、pace、手动刷新三态（`updated/partial/stale`）、通知被系统拦截时深链设置页；
  数据来自本地 API，缓存由 `limits-cache.js` 统一（15 家共用 last-good）。
  掘金在桌面端也有订阅面板（14 通道）。
- **我们的现状**：`packages/cli/src/lib/usage-limits.js`（5,059 行）已经产出 20 家的窗口、重置时间、
  `provenance`（`official/observed/inferred`）——但**只被 `tokenusage status` 终端使用**。
  `packages/cli/src/server/api.js` 无 limits 端点，`packages/monitor-ui` 无任何限额组件
  （grep `limit/quota/remaining` 只命中配对倒计时等无关代码）。桌面端与本地查看器因此完全看不到配额。
- **收益**：高。本地查看器/桌面端是「常驻看数据」的界面，而额度是用户每天要看两次的数字；
  数据已在内存，不需要任何新采集。
- **成本**：中低。一个只读端点（复用 `getUsageLimits` 的缓存语义，避免每次打开都打上游）+
  `monitor-ui` 一个 `-card` 组件 + 桌面端复用同一组件。预计 2–3 人日。
- **落点**：`packages/cli/src/server/api.js`（只读端点）、`packages/monitor-ui/src/components/monitor/`
  （限额卡）、`apps/desktop`（自动复用）。
- **边界冲突**：`docs/requirements.md` 边界写「不做 Limits」，但理由限定为「依赖云端/桌面端/本地
  CLI 文件，自托管 **Web** 没有独立数据源」。本地查看器与桌面端**有**数据源，所以建议把边界
  改写成「Web 仪表盘不做 Limits；本地查看器/桌面端可展示 CLI 已采的配额快照」。**改文档不需要
  改契约，属于边界澄清而非范围扩张。**
- **证据**：TT `dashboard/src/pages/LimitsPage.jsx:43-115`、`src/lib/limits-cache.js:3-22`；
  我们 `packages/cli/src/commands/status.js:414-421`、`packages/cli/src/lib/usage-limits.js:4933-4994`。

### P1-2 定价快照自动同步 + 变更流水

- **他们怎么做**：掘金 `scripts/sync-pricing.mjs` 从 models.dev 抓官方渠道价（排除音视频/embedding），
  手工 `OVERRIDES` 钉价，生成 `packages/core/src/pricing/pricing.json`，`_meta` 记录每次同步的
  kept/added/changed；配合 `chore(pricing)` PR 与 CI（我们拉取的上游日志里 12 月有 4 个这样的 PR）。
- **我们的现状**：`packages/cli/src/lib/pricing/seed-snapshot.json` 的 `_meta.generated_at` 是
  **2026-11-06**（3930 模型）；运行时靠 `litellm-fetcher.js` 24h TTL 拉上游兜底，所以**用户看到的
  数字不旧**，但包内基线半年未重建，且没有任何可 review 的变更记录。没有生成脚本（`scripts/` 里
  只有 `sync-brand-logos.mjs` 与 admin 工具）。
- **收益**：中。① 离线首启（无网络/被墙）也能按新价估算；② 价格变更进 PR，可回滚、可审计；
  ③ `doctor` 的 `pricing.coverage` 未定价模型会随基线收敛而减少。
- **成本**：低。一个 node 脚本（复用现有 `matcher` 与 `curated-overrides` 的合并语义）+ 一个
  月更 workflow（开 PR，不自动合并）。预计 1–2 人日。
- **落点**：`scripts/admin/sync-pricing.mjs`（新）+ `.github/workflows/`（月更）。
- **扫描中发现的现存缺陷（建议一并修）**：定价数据实际有**三份**——`packages/cli/src/lib/pricing/`
  （`seed-snapshot.json` + `curated-overrides.json`）、`apps/web/src/lib/pricing/`（同名）、
  `packages/monitor-ui/src/lib/`（`pricing-seed.json` + `pricing-curated.json`）。
  现有 `packages/cli/test/pricing-parity.test.js` **只守前两份**，monitor-ui 无任何守护；实测已经漂移：
  monitor-ui 缺 `glm-5.4` 的 exact 条目与其 fuzzy 规则（其余 232 条一致，seed 三份哈希相同）。
  后果是本地查看器/桌面端对 GLM-5.4 会落回 LiteLLM 兜底价而不是 curated 价。
  因此 P1-2 的最小版本 = **脚本一次生成三份 + 把 parity 测试扩到 monitor-ui**（约半天，
  比「自动月更」更紧急，因为它已经是现存缺陷）。
- **注意**：不要学掘金「每次同步把模型全集换掉」——我们已经有一份 `curated-overrides.json`
  人工钉价（含 69 条从掘金导入的条目），脚本必须只更新 LiteLLM seed 层，并把 curated 视为更高
  优先级（现有 `overlay.js` 的优先级顺序不变）。
- **证据**：掘金 `scripts/sync-pricing.mjs:25,39`、`packages/core/src/pricing/pricing.json` `_meta`；
  我们 `seed-snapshot.json` `_meta`、`packages/cli/test/pricing-parity.test.js`。

### P1-3 源级 fixture 表驱动回归

- **他们怎么做**：TT 507 个测试文件，其中 `test/helpers/with-home.js:3-38` 同时改
  HOME/USERPROFILE/APPDATA/LOCALAPPDATA 并清环境变量，让每个解析器能在隔离 home 下跑真实形态样本；
  掘金有 `test/platform-fixtures.ts` 平台夹具与 Tauri golden 响应比对。
- **我们的现状**：69 个 CLI 测试文件覆盖了契约、定价、打包、doctor、若干解析器
  （`new-sources.test.js` 等），但 2026-09 之后新增的 18 个源主要靠**一次性实测**（`docs/` 里记录
  样本行数/总量），没有常驻回归。最典型的故障模式我们已经踩过：`sync.js` 的
  `AUTO_SYNC_SOURCES` 漏了 `prime-agent` 导致整源被跳过（代码里就是那条注释）。
- **收益**：高。这是「上游日志格式一变，用量静默归零」的唯一防线，也是我们 66 源规模下最大的
  隐性风险。
- **成本**：中。**不要照搬 507 个用例**：建一份 `test/fixtures/<source>/` 最小样本 + 一个表驱动
  测试（每源 1–3 条断言：解析条数、token 六元组、source id 归入 `AUTO_SYNC_SOURCES`、项目归因）。
  先补 2026-09 之后新增的 18 源（每源半天以内），再按季度补存量。
- **落点**：`packages/cli/test/` + `test/fixtures/`；不需要改任何运行时代码。
- **反例（不要学）**：不要为了「覆盖率」把测试写成 TT 那样的 196k 行——它的 `rollout.js`
  回归测试大部分在防自己的 repair 状态机。

### P2-1 Cursor Billing V2（先验证再排期）

- **他们怎么做**：TT `cursor-config.js:381` 与掘金 `parsers/cursor.ts:348` 都接了
  `GET /api/dashboard/v2/query-billing-items`（分页 + `billingItemId` 去重 + 首拉 90 天 checkpoint）；
  CSV 导出仍保留。掘金 12 月的 commit 明确写「sync Cursor usage via Billing V2 query-billing-items」。
- **我们的现状**：只有 CSV（`CURSOR_CSV_URL` = `export-usage-events-csv?strategy=tokens`）+ usage-summary。
- **收益**：中。CSV 是「逐事件 token + 厂商 Cost」，但两家独立项目都补了 V2，说明 CSV 在
  口径/覆盖上有缺口（很可能是 included 请求、计费条目级成本或时间窗）。
- **成本**：中。分页游标 + `billingItemId` 去重 + 与 CSV 的互斥/合并策略（两家都是「整份当权威、
  从最早记录清零重灌」，我们要接进 last-wins 桶需要口径测试）。
- **判定**：**P2，先验证再动**。操作者本机未装 Cursor，无法实测；没有 Cursor 用户的反馈前，
  新增一条云端通路的风险（错误口径污染历史桶）大于收益。验证动作：拿一个真实 Cursor 账号跑
  CSV 与 V2 各一次，比对事件数/总量/成本，再决定是否接入。

### P2-2 Sessions 页 SWR / 增量加载

- **他们怎么做**：TT `dashboard/src/pages/SessionsPage.jsx:34-37` 先渲染旧快照（SWR），再
  `await_inflight` 替换；100 行增量 + IntersectionObserver。
- **我们的现状**：`sessions-client.tsx` 每次筛选变化全量 refetch + 骨架屏。
- **收益**：中低。我们 Sessions 是**服务端分页**（`docs/requirements.md` 验收：分页/筛选/汇总以
  服务端为准），单页数据量可控；只有「频繁切筛选」时才闪。
- **判定**：P2，**先量再决定**。用真实数据测「筛选切换的感知延迟」；若 < 300ms 就不做。

### 不做（含理由）

| 功能 | 谁有 | 为什么不抄 |
| --- | --- | --- |
| Wrapped 托管分享（快照 + 短链 + 撤销） | TT | 我们的 Wrapped 已有本地页 + canvas 分享卡；托管分享要新表 + 公开路由 + 撤销 + 大小上限（TT 160KB），而单实例自托管用户自己发 PNG 即可。除非要做增长，否则性价比低 |
| what's-new 更新提示 | TT | 我们 Web 升级即见，桌面端有 updater；再维护 62 个版本 JSON 是无收益负担 |
| 7 语言 i18n | TT | 受众是中/英；多语言是**双倍文案维护**（我们已有 20+ 个 copy 模块的守卫测试），扩展语言的边际收益低于成本 |
| 排行榜 / 社区统计 / 点赞 | TT、掘金 | 依赖用户规模与审核运营；`requirements.md` 已排除；冷启动无收益 |
| Pet / Skills / Widgets / IP check | TT | 强绑定桌面端与本地文件；已排除；与「自托管 Web」形态不符 |
| 3D 热图 / 液态玻璃 / 星尘动画 | 掘金、TT | 体积与可访问性风险高（three.js/WebGL），HeroUI 体系下收益低；我们的 52 周热力图已够用 |
| 三套原生桌面壳（Swift/C#/Rust） | TT | 签名/公证/发版成本极高；我们 Windows-only + 本地查看器的决策是对的，不新增 |
| `rollout.js` 拆成 per-parser 文件 | 掘金 | 26k→拆 60 个文件是纯重构，零用户收益，风险集中在最大文件；记为「认知债」，只在新增源时顺手拆 |
| 每月队列分片 + sha256 差量上传 | 掘金 | 我们单队列 + 字节 offset + 整行幂等已经够用；差量状态机是新的故障面 |
| 继续扩限额家数（23→更多） | TT | 逆向端点维护黑洞（`qoder-limits.js` 8183 行）；20 家已覆盖主流，**加展示不加家数** |

---

## 5. 我们做得更好（不要被他们的热闹带偏）

1. **自托管闭环**：Supabase + 迁移幂等 + service-role + 浏览器零数据表直连 + 邀请建号 + 设备配对
   + 公开页/徽章令牌体系 + 只读 demo 实例。**TT 是 Cloudflare SaaS，掘金是闭源云，两家都不可自部署。**
   这是我们的核心差异，也是唯一无法被「抄」的部分。
2. **来源覆盖**：66 vs 51/42；账户级 3 vs 2/1（freebuff 是我们独有的）。
3. **契约与口径文档**：契约端点集（`docs/cli-contract.md` §0 索引）+ 冻结不变量清单 + 契约测试 + 逐源口径审计。两家的契约都在
   代码里，我们的是可执行的文档。
4. **分享与回顾**：4 款 canvas 分享卡（broadsheet/receipt/neon/vinyl，2x）+ 成就分享 + Wrapped；
   TT 3 款、掘金 6 款 SVG 模板，数量相当，但我们的预览=导出（同一 data URL），一致性更好。
5. **本地查看器与桌面端共用源码**：`packages/monitor-ui` 同时供 CLI `start` 与 Tauri 托盘，
   TT/掘金各有一套桌面端自渲染；我们的复用度更高、维护面更小。
6. **可对账数据面**：`queue.jsonl` last-wins 基线 + `token_usage_hourly` upsert 键 + `sync_runs`
   + `reconcile` 端点，全链路可验证；TT/掘金的对账主要靠测试，没有公开的基线契约。

---

## 6. 建议行动（做什么 / 先后 / 不做什么）

| ID | 优先级 | 动作 | 收益 | 成本 | 落点 | 前置 |
| --- | --- | --- | --- | --- | --- | --- |
| P1-1 | 高 | 限额面板进本地查看器 + 桌面端 | 高 | 2–3 人日 | monitor-ui + cli/server + desktop | 先改 `requirements.md` 边界措辞 |
| P1-2a | 高 | **修现存漂移**：monitor-ui 定价副本补 `glm-5.4`，parity 测试扩到第三份 | 中 | 0.5 人日 | `packages/monitor-ui/src/lib/` + `pricing-parity.test.js` | 无 |
| P1-2b | 中 | 定价快照自动同步脚本 + 月更 PR（一次生成三份） | 中 | 1–2 人日 | `scripts/admin/` + workflow | 保持 curated 优先级不变 |
| P1-3 | 高 | 18 个新源的表驱动 fixture 回归 | 高 | 3–5 人日（分批） | `packages/cli/test/` | 每源一个最小样本 |
| R1 | 中 | **季度上游 diff 例行**：对照 TT `src/lib/rollout.js` / `cursor-config.js` 的修复，逐条 cherry-pick | 中高（隐性） | 每季 1 人日 | 流程，无代码 | 建 diff 清单模板 |
| P2-1 | 中 | Cursor Billing V2 | 中 | 2–4 人日 | `cursor-config.js` + `rollout.js` | **真机验证 CSV vs V2 后再定** |
| P2-2 | 低 | Sessions SWR | 中低 | 2 人日 | `sessions-client.tsx` | 先测感知延迟 |
| — | 不做 | §4「不做」清单 10 项 | — | — | — | — |

**建议顺序**：**P1-2a（半天，现存 bug，先修）** → R1（先建 diff 清单，几乎零成本，可能直接发现
1–2 个该修的 parser）→ P1-3（防回归，最痛的故障模式）→ P1-1（用户可感知）→ P1-2b（工程卫生）
→ P2-1/P2-2（验证后再定）。

**为什么不是先做功能**：我们的短板不在「功能少」，在「66 个源没有回归网」。功能越加，静默
归零的面越大。P1-3 是唯一能同时改善「采集器质量」和「未来每个新源的成本」的动作。

---

## 7. 待决策

1. **`requirements.md` 边界修订**：是否把「不做 Limits」改成「Web 不做；本地查看器/桌面端展示
   CLI 已采配额」。这是 P1-1 的前置，且只需改文档一句话。
2. **定价同步频率**：月更 vs 每周；是否允许 workflow 直接开 PR（不自动合并）。
3. **fixture 覆盖范围**：只补 18 个新源，还是把 66 源分三批补齐（后者约 15 人日）。
4. **Cursor V2 验证**：需要一个装了 Cursor 且能登录的账号；操作者本机没有，需外部样本。
5. **是否把 `rollout.js` 的拆分记为长期债**（我建议：记录，不排期）。

---

## 附录 A：证据索引

| 主题 | 位置 |
| --- | --- |
| 我们的源清单 | `packages/cli/src/commands/sync.js` `AUTO_SYNC_SOURCES`（66 条） |
| 我们的账户级源 | `packages/cli/src/lib/session-upload.js` `ACCOUNT_LEVEL_SOURCES` |
| 我们的口径纪律 | `docs/sources-capture-audit.md` §1–§4 |
| 我们的限额 | `packages/cli/src/lib/usage-limits.js:4933-4994`（20 家 + provenance） |
| 我们的定价 | `packages/cli/src/lib/pricing/{index,matcher,overlay,litellm-fetcher}.js` |
| 我们的定价三副本 | `packages/cli/src/lib/pricing/`、`apps/web/src/lib/pricing/`、`packages/monitor-ui/src/lib/{pricing-seed,pricing-curated}.json` |
| 定价副本守护 | `packages/cli/test/pricing-parity.test.js`（只覆盖 CLI + web；monitor-ui 缺 `glm-5.4`） |
| 我们的契约 | `docs/cli-contract.md`（端点索引 + 冻结不变量） |
| TT 的源清单 | `src/commands/sync.js` `AUTO_SYNC_SOURCES`（51 条） |
| TT 的限额 | `dashboard/src/lib/limits-providers.js:4-28`（23 家）、`src/lib/limits-cache.js` |
| TT 的 Cursor V2 | `src/lib/cursor-config.js:381` |
| TT 的测试 | `test/`（507 文件）、`test/helpers/with-home.js` |
| 掘金的源清单 | `packages/core/src/sync/index.ts:1399` `SYNC_SOURCE_IDS`（42 条） |
| 掘金的定价流水 | `scripts/sync-pricing.mjs`、`packages/core/src/pricing/pricing.json` `_meta` |
| 掘金的队列 | `packages/core/src/queue/index.ts`（月分片 + 压实） |
| 掘金的 Cursor V2 | `packages/core/src/parsers/cursor.ts:348` |

## 附录 B：源覆盖差集

- **我们 66**，相对 TT 多 18：`amp, autoclaw, catpaw, deveco, freebuff, joycode, loomy,
  office-raccoon, phanthy-code, pi-desktop, prime-agent, qwen, qwenwork, scix, sclaw, stepcode,
  warp, wps-comate`
- **TT 独有 3**：`mlx, ollama, opensquilla`
- **掘金独有 3**：`teleagent, codearts-agent, kinetaios`
- 三家并集 72；我们覆盖 66（91.7%）。TT 独有与掘金独有的 6 个未覆盖源全部为长尾/需改用户路由，
  已判定不补（§3.1）。
