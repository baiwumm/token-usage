# 开发计划：上游对齐（4 新源 + 项目图标 + fixture 回归 + 定价流水）

- 计划日期：2026-12-19
- 修订：2026-12-19 晚（收到两个 Logo、新增项目图标任务、确定分支与开发日志流程）
- 前置输入：`docs/archive/upstream-comparison-2026-12-19.md`（对照报告）
- 状态：**待审核**。本文件只是计划，未改动任何代码。
- 总量估算：**约 18 人日**（单人约 3.5–4 周），分 6 个批次，每批结束都必须 `pnpm verify` 绿。

---

## 0. 目标与不目标

**目标（已由操作者拍板）**
1. 接入 4 个缺失源：`codearts-agent`、`kinetaios`、`opensquilla`、`teleagent`（66 → **70 raw**）。
2. 补齐 16 个「CLI 测试里零出现」的存量源的回归 fixture。
3. 修定价第三份副本漂移，并建立「生成器 + 自动检查 + 人工合并」的定价流水。
4. 项目图标：Web 与 monitor-ui 的「首字母占位」改为掘金同款文件夹图标（未上传自定义 Logo 时的回退）。

**工作方式（操作者要求）**
- 全部改动在**新分支**完成，验收通过前**不合入 main**。
- 建**开发日志文档**，逐阶段记录完成情况、验证结果与进度。
- 完成后先交付验收，操作者确认后再合入 `main`。

**明确不做（本批范围外）**
- 限额面板（操作者 2026-12-19 拍板不做）。
- `ollama` / `mlx` 两个「新机制」源（代理 / Python 注入），只留在 backlog。
- 排行榜、Wrapped 托管分享、Sessions SWR、多语言。
- 任何契约端点、数据库表、错误码变更（本批是**纯加法**：新 source id + 新种子 + 新测试）。

---

## 1. 四个新源的接入规格

| 项 | codearts-agent | kinetaios | opensquilla | teleagent |
| --- | --- | --- | --- | --- |
| 数据源 | SQLite `~/.codeartsdoer/codearts-data/opencode.db` | SQLite `<userData>/KinetAios/history.db` | SQLite `<state>/sessions.db` | 日志 `super-agent-server-*.log` |
| 解析内核 | **复用 opencode 内核**（v1 `message` + v2 `session_message`，我们已支持） | 新小 reader（`cost_log` JOIN `conversations`） | 新小 reader（`usage_events` + `usage_event_items`，只取 `status='finalized'`） | 新日志行 parser + 字节游标 |
| token 口径 | opencode 六元组 | `tokens_in/tokens_out`，无缓存列 | **input 含缓存、reasoning 属 output → 入桶前拆** | `tokens(in= out= cacheRead=)`，in 含缓存需拆 |
| 成本 | 估算 | **真实 USD**（`amount`，走 reported-cost 通道） | 估算 | 估算（日志 `cost` 恒 0，积分制） |
| 去重键 | opencode message id | `cost_log.id` + `ts` 水位 | `event_id + ordinal` | 行 hash + 文件字节 offset |
| 项目归因 | `data.path.root/cwd` | `conversations.cwd` | 无 → `unknown` | 日志内无 → `unknown` |
| 展示名 | CodeArts Agent | KinetAios | OpenSquilla | TeleAgent |
| Logo | 掘金 `codearts-agent.png`（150px，MIT） | 掘金 `kinetaios.svg`（矢量，MIT） | 操作者提供 `opensquilla.png`（974×912，官方） | 操作者提供 `E:\teleagent\resources\icon.png`（256px） |

**统一实现约定（与既有源一致）**
- 每个源一个独立 `packages/cli/src/lib/<source>.js`，**不往 `rollout.js` 里塞**（`catpaw-db.js`/`scix-db.js` 是模板）。
- 新增 `TOKENUSAGE_<SOURCE>_HOME`（或 `_DB`）env 覆盖，供测试与自定义安装路径。
- 游标 key 用小驼峰（`codeartsAgent` / `kinetaios` / `opensquilla` / `teleagent`），与现有命名一致。
- 只接 **token 面**；**不接 Sessions 面**（见 §7 决策 D4），`session-upload.js` 不动。
- 同步接线：`sync.js` 的 `AUTO_SYNC_SOURCES`、别名表、presence 探测分支（如有）、`status.js` 的存在性一行。
- 显示层：`apps/web/src/lib/sources.ts`、`apps/landing/src/lib/sources.ts`、`packages/monitor-ui/src/lib/source-logos.ts`、`apps/web/src/lib/badge/marks.ts` 各加一条。

### 1.1 资产验收（2026-12-19 收到三份，均已定稿）

| 文件 | 实测 | 结论 | 处理 |
| --- | --- | --- | --- |
| `opensquilla.png` | 974×912，32bpp ARGB，透明底，橙色标记，四周留白不对称 | **可用（已核对官方）** | 裁到 alpha 内容包围盒 → 居中补成 512×512 透明 PNG；无需暗色 twin |
| `E:\teleagent\resources\icon.png` | 256×256，32bpp ARGB，**白色圆角卡片背景 + 蓝渐变标记**；四角 A=0（圆角外透明），卡片内为不透明白；29,458 B | **可用（定稿）** | 直接作 `teleagent.png`（256px 够 64px@3x=192）；白卡在深浅主题下都成立（app-icon 风格）；**不扣白底**（标记含白色星点，扣底会误伤） |
| `teleagent.svg`（先前那份） | 90×90 位图套壳、整幅白底、导出残渣 | **弃用** | 与 `icon.png` 不是同一个标记（那份是蓝方块 + 白 T，疑似另一版/官网标）；以客户端 `icon.png` 为准 |

**opensquilla.png 已核对官方**：从 <https://opensquilla.ai> 取到 `logo.png` 为 **974×912 / 32bpp ARGB**，
与你给的图**尺寸完全一致**，确认是官方标记（你那份 18KB 是压缩过的版本）。放心用。

**teleagent 定稿说明**：`icon.png` 是应用内真实图标（白底圆角卡 + 蓝渐变 A/星），
256×256 对 40–64px 展示够用（3x 下 120–192px）；白底是图标本身的一部分，**不做透明化处理**，
与 `pi-desktop.png`（512、浅色底）同类。若以后拿到 1024 原图，只换文件即可。
**注意**：它与先前那份 `teleagent.svg`（蓝方块 + 白 T）不是同一标记，已按客户端图标定稿。

**项目文件夹图标（新增任务）**：掘金 `packages/dashboard/src/components/ProjectUsagePanel.tsx:520-547` 的
`FolderMark`，`viewBox="0 0 67 67"`，三条 path，两色 `#00A1FF` / `#3CC7FF`，无外部依赖，MIT。
按**内联组件**重新实现（web 与 monitor-ui 各一份，各 20 行），不复制文件、不引 SVG 资产；
MIT 署名加到 `THIRD_PARTY_NOTICES.md`「设计参考」一节。

---

## 2. 批次 A：定价流水（2 人日）

| ID | 任务 | 改动 | 验收 |
| --- | --- | --- | --- |
| A1 | **修现存漂移**：monitor-ui 副本补 `glm-5.4`（exact + fuzzy） | `packages/monitor-ui/src/lib/pricing-curated.json` | 三份 curated 内容一致（hash 相同） |
| A2 | parity 测试扩到第三份 | `packages/cli/test/pricing-parity.test.js` | 故意改 monitor-ui 一条，CI 变红 |
| A3 | 生成器 `scripts/admin/sync-pricing.mjs` | 新增脚本 | `--check` 在干净仓库退出 0；改动种子后退出 1 |
| A4 | 自动检查 workflow | `.github/workflows/pricing-sync.yml` | 手动 `workflow_dispatch` 跑通；无 diff 时不开 PR |
| A5 | 文档 | `docs/cli-contract.md` §2.16 注一句「种子由脚本生成」、`docs/archive/` 记录 | 文档与脚本一致 |

**A3 规格（关键，避免第二次踩坑）**
- 拉 `https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`。
- 过滤：保留**任意一个**成本字段（input / output / cache_read / cache_creation）存在的条目，
  只保留这四个字段（与现有 3930 条一致；含 embedding、0 价、`sample_spec`，不要自作主张清洗）。
- `_meta`：`{ source, generated_at, upstream_sha256, kept_models }`（新增 sha 便于审计）。
- 写三份：`packages/cli/src/lib/pricing/seed-snapshot.json`、
  `apps/web/src/lib/pricing/seed-snapshot.json`、`packages/monitor-ui/src/lib/pricing-seed.json`。
  **写紧凑单行 JSON**（保持 npm 包体积）；**不碰** curated / selfhost 文件。
- `--check` 只比对不写盘，供 CI 与本地用。

**A4 规格**
- `schedule: 每周一 03:00 UTC` + `workflow_dispatch`。
- 步骤：checkout → node → `node scripts/admin/sync-pricing.mjs` → `git diff --quiet && exit 0` →
  `peter-evans/create-pull-request`（分支 `chore/pricing-sync`，标题 `chore(pricing): sync LiteLLM seed`）。
- PR 正文附脚本输出的**人类可读差异摘要**（新增/删除/调价条数 + 前 20 条），否则 470KB 单行 diff 无法评审。
- 不自动合并。

---

## 3. 批次 B：fixture 基建（2 人日）

| ID | 任务 | 改动 | 验收 |
| --- | --- | --- | --- |
| B1 | `test/support/fixture-home.js`：临时 HOME/APPDATA/LOCALAPPDATA + env 覆盖 + 清理 | 新增 | 两个源能在同一进程里用不同 home 跑 |
| B2 | `test/fixtures/registry.js`：`source id → { setup(dir), run(dir), expect }` | 新增 | 表驱动可遍历 |
| B3 | 守卫：`AUTO_SYNC_SOURCES` ⊆ registry keys；每条 fixture 至少断言一次非零 | `test/source-fixtures.test.js` | 删一条 registry，CI 变红 |
| B4 | 把 `new-sources.test.js` 的 18 个源迁进 registry（保留原断言） | 改测试 | 原断言全绿，重复代码减少 |

**设计要点**
- SQLite 类 fixture 用 `node:sqlite` **运行时建库**（不提交二进制），沿用 `kiro-cli-estimated.test.js` 的做法。
- JSONL 类 fixture 提交最小样本文件（3–5 行），脱敏、无真实 prompt。
- registry 的 `expect` 只断言**契约字段**：条数、六元组、`source`、`project_key`（如有）、
  `usage_precision`（如有）——不做快照式全量比对，避免噪声。

---

## 4. 批次 C：16 个零测试源补 fixture（4.5 人日）

**清单**（grep 全部 CLI 测试，零出现的 16 个）：
`anythingllm, claude-science, cline, craft, devin, droid, dumate, goose, hermes, kilo-cli, kilocode, minimax-code, muse, reasonix, roocode, unsloth`

| ID | 分组 | 源 | 成本 |
| --- | --- | --- | --- |
| C1 | SQLite | anythingllm, devin, droid, dumate, goose, hermes, kilo-cli | 7 × 0.35 ≈ 2.5 |
| C2 | JSONL / 其他 | claude-science, cline, craft, kilocode, minimax-code, muse, reasonix, roocode, unsloth | 9 × 0.2 ≈ 2.0 |

**验收**：每源至少一条「解析出非零 token + source id 正确 + 桶时间正确」断言；
`pnpm --filter tokenusage-cli test` 全绿；不新增依赖。

---

## 5. 批次 D：接入 4 个新源（约 7 人日）

| ID | 任务 | 主要文件 | 估算 |
| --- | --- | --- | --- |
| D1 | `opensquilla` reader + normalize + fixture | 新 `lib/opensquilla.js`、`sync.js`、fixture | 1.25 |
| D2 | `codearts-agent` 复用 opencode 内核 + fixture | 新 `lib/codearts-agent.js`、`install-resolver.js`、fixture | 1.0 |
| D3 | `kinetaios` reader（reported cost）+ fixture | 新 `lib/kinetaios.js`、`sync.js`、fixture | 1.25 |
| D4 | `teleagent` 日志 parser + 模型映射 + 游标 + fixture | 新 `lib/teleagent.js`、`sync.js`、fixture | 1.75 |
| D5 | 显示层一次性接入 | 见下 | 1.5 |
| D6 | 存在性探测 + doctor | `status.js`、`doctor.js`（如需） | 0.25 |

**D1 口径细节（必须写测试）**
- `input_tokens` 是**含缓存**的包含式 → 先减 `cache_read_tokens` 再入桶（否则虚高，loomy/scix 的坑）。
- `reasoning_tokens` 属于 output 子集 → 不双计。
- 只读 `status='finalized'` 且 `completed_at_ms IS NOT NULL` 的行。
- 去重 `event_id + ordinal`；游标 `max(completed_at_ms)` + 有界 seen 集合（参考 `catpaw`）。

**D2 口径细节**
- 直接复用 `readOpencodeDbMessages` / `parseOpencodeDbIncremental`，cursor key 用 `codeartsAgent`。
- 只换 DB 解析路径与 `TOKENUSAGE_CODEARTS_AGENT_HOME`；不复制 opencode SQL。
- 注意 `providerID` 是路由厂商，不要按厂商排除（qwenwork 的先例）。

**D3 口径细节**
- `engine NOT IN ('claudeCode','codex')` 过滤（这两个引擎会写原生日志，已由 claude/codex 源采集，否则双计）。
- `amount` 是真实美元 → `total_cost_usd`，但只在该桶 token>0 时累加。
- `cost_log.id` 去重 + `ts` 闭区间水位（同毫秒晚到行不漏）。
- **⚠️ 必须同步改「权威成本」白名单，否则真实 USD 会被读时定价覆盖**（扫描发现的隐藏耦合，4 处）：
  `packages/cli/src/lib/pricing/index.js` `SOURCES_WITH_AUTHORITATIVE_COST`、
  `apps/web/src/lib/pricing/index.ts` 同名集合、
  `packages/monitor-ui/src/lib/pricing.ts:131`、
  `apps/web/src/lib/account/series.ts:761`（`cost_source` 标注）；各加 `"kinetaios"` 并补一条测试。
  否则 kinetaios 会按 token × 定价估算，白丢「真实账单」这条唯一优势。

**D5 显示层清单（一次改齐，避免四轮返工）**
- `apps/web/src/lib/sources.ts`：canonical 规则 + 显示名 + logo 文件名
- `apps/landing/src/lib/sources.ts`：`COLLECTOR_SOURCE_COUNT` 66→**70**、`LANDING_SOURCES` 63→**67**
- `packages/monitor-ui/src/lib/source-logos.ts`：4 条映射
- `apps/web/src/lib/badge/marks.ts`：4 条徽章标记
- `assets/brand-logos/`：4 个资产（codearts/kinetaios 取自掘金；opensquilla 由官方图裁 512；teleagent 用 `icon.png` 直接改名为 `teleagent.png`）
- **`apps/landing/public/brand-logos/`：手动补同样 4 个文件**（`scripts/sync-brand-logos.mjs` 只同步
  web / desktop / monitor-ui 三个目标，**落地页不在同步列表里**，必须手工放；否则 `source-wall.test.mjs` 会红）
- 计数文案：`README.md`、`README.zh-CN.md`、`packages/cli/README*.md`、
  `docs/sources-capture-audit.md` §1/§8、`docs/ui-spec.md:850`、`docs/achievements-plan.md:70`、
  `apps/landing/src/lib/copy.ts`（中英各 3 处）、`apps/landing/src/app/page.tsx:48` 元描述
- `packages/cli/THIRD_PARTY_NOTICES.md`：**新增「juejin-usage（代码）」一节**（移植 3 个 parser，MIT 署名）

**D5a 资产处理（已定稿，无需占位）**
- `opensquilla.png`：裁 alpha 包围盒 → 512×512 透明 PNG；
- `teleagent`：`E:\teleagent\resources\icon.png`（256×256，白底圆角卡）→ `teleagent.png`，不做透明化；
- `codearts-agent.png`（150×150）与 `kinetaios.svg`（446×446 矢量）直接取自掘金仓库；
- 文件名与 `sourceLogoFile()` 映射一致，落地页与三端同名。

---

## 6. 批次 E：收尾（1 人日）

| ID | 任务 | 验收 |
| --- | --- | --- |
| E1 | 全量 `pnpm verify` + CLI 单测 + landing/monitor-ui 测试 | 全绿 |
| E2 | 文档一致性复查（66/63 → 70/67 全仓无残留） | `grep -R "66 个\|63 项\|COLLECTOR_SOURCE_COUNT"` 无旧值 |
| E3 | 版本与发布说明 | CLI `0.12.0`（minor）；`packages/cli/CHANGELOG.md` + `docs/archive/` 记录 |
| E4 | 空环境冒烟：无任何这 4 个应用的机器上 `tokenusage doctor` / `sync` | 不报错、不误报 silent、无外部请求 |

---

## 6.5 批次 F：项目图标（0.5 人日）

| ID | 任务 | 改动 | 验收 |
| --- | --- | --- | --- |
| F1 | 新增 `project-folder-mark.tsx`（web 与 monitor-ui 各一份内联 SVG，来自掘金 `FolderMark`） | 新组件 ×2 | 尺寸随 `size` 缩放、`aria-hidden`、无网络请求 |
| F2 | Web 的 `ProjectLogo` 回退：首字母 → 文件夹图标（保留「已上传自定义 Logo 优先」） | `apps/web/src/components/projects/project-logo.tsx` | 有自定义 Logo 的项目仍显示自定义；无 Logo 显示文件夹；删掉不再使用的 `initialsOf` |
| F3 | monitor-ui 的 `ProjectLogo` 回退：字母色块 → 文件夹图标 | `packages/monitor-ui/src/components/monitor/project-logo.tsx` | 同上；`tileColorFor` 保留（来源图标仍在用） |
| F4 | 视觉检查（浅/深主题、`sm`/`lg` 两档、项目详情弹窗） | — | 截图对比，不糊边、不偏色 |

**视觉口径（D8 已定）**：`name === null` 的「未归因项目」组**同样显示文件夹**，与真实项目保持统一；
回退底色由当前的按名字取色（`tileColorFor`）改为**中性浅灰底**（对齐掘金截图），`tileColorFor` 仍供来源图标使用。

---

## 7. 需要你拍板的决策

| # | 事项 | 状态 / 我的建议 | 影响 |
| --- | --- | --- | --- |
| D1 | **OpenSquilla logo** | ✅ 已收到 `opensquilla.png`（974×912，透明），裁边后可用 | 无 |
| D2 | **TeleAgent logo** | ✅ 已解决（见 D7：改用客户端 `icon.png`，先前 SVG 弃用） | 无 |
| D3 | **codearts / kinetaios logo 来源** | ✅ 用掘金仓库资产（MIT，登记来源） | 无 |
| D4 | **新源是否接 Sessions 面** | ✅ 只接 token 面 | 少约 2 人日 |
| D5 | **定价更新节奏** | ✅ 每周一检查、有 diff 才开 PR、不自动合并 | 每周最多 1 个 PR |
| D6 | **teleagent 成本口径** | ✅ 按 token × 定价估算（日志 cost 恒 0） | 文档写明 |
| D7 | **TeleAgent logo** | ✅ 已收到 `E:\teleagent\resources\icon.png`（256×256，白底圆角卡 + 蓝渐变），定稿；先前 SVG 弃用 | 无 |
| D8 | **「未归因项目」组图标** | ✅ 也套文件夹（操作者决定，保持统一） | 纯视觉 |

> 资产到位后：放进 `assets/brand-logos/`，`scripts/sync-brand-logos.mjs` 会在 dev/build 前自动同步到
> web / desktop / monitor-ui 三处；**落地页 `apps/landing/public/brand-logos/` 不在同步列表，需手工补**。

---

## 8. 顺序与依赖

```
A1（半天，先修 bug）
  └─ B1 → B3（harness + 守卫，2 天）
       ├─ D1 → D4（4 个新源，逐个落进 harness，5.25 天）
       │    └─ D5 → D6（显示层 + doctor，1.75 天）
       ├─ C1 / C2（16 个存量源，4.5 天，可在 D 之后或穿插）
       ├─ A2 → A4（定价 parity + 流水，1.25 天，可并行）
       └─ F1 → F4（项目图标，0.5 天，可随时插入）
            └─ E（收尾 1 天）
```

**建议排法**：A1 → B → D → C → F → A2–A4 → E。
理由：先把「已经坏的」和「防回归的网」立起来；新源优先于存量补测（新源是用户可感知的），
且让 harness 先被 4 个新源验证一遍，再批量补 16 个存量源。
F（项目图标）纯前端、无依赖，放 C 之后单独一个提交，便于单独回滚。

**每批的提交粒度**（便于回滚）：
- `fix(pricing): repair monitor-ui curated drift`
- `test(cli): add table-driven source fixture harness`
- `feat(cli): add opensquilla source`
- `feat(cli): add codearts-agent source`
- `feat(cli): add kinetaios source`
- `feat(cli): add teleagent source`
- `feat(web): register four new sources in UI`
- `test(cli): backfill fixtures for 16 sources`
- `feat(ui): use folder mark for project logo fallback`
- `chore(pricing): add seed generator and weekly check`
- `docs: sync source counts to 70`

---

## 9. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 4 个源本机都没装，只能按上游代码造 fixture | 真机数据可能与合成样本不符（scix/loomy 都是靠实测校准的） | 接入后保留 `doctor sources.coverage` 的 30 天窗口；装了该工具的用户一跑 sync 就能暴露口径问题；发布说明请用户反馈 |
| TeleAgent 日志格式无版本、模型行靠「最近的 GetModelCapabilities」 | 模型名可能大量 `unknown` | 找不到就记 `unknown`，不猜；`unpriced` 在 doctor 可见 |
| OpenSquilla 包含式 input 口径 | 不拆会虚高约 10 倍 | 写专门单测（含缓存 vs 不含缓存两条断言） |
| 三份定价副本 + 单行大 JSON | PR 不可评审 | 生成器输出差异摘要；parity 测试兜底 |
| 种子更新导致历史成本重算 | 历史数字随价格变 | 只在有 diff 时开 PR，人工合并；文档写明「读时定价」 |
| 16 个存量源的 fixture 工作量大、易疲劳出错 | 拖期 | 分 C1/C2 两批，每批结束跑一次全量 test；不做快照断言，只断言契约字段 |
| `teleagent` 图标是 256px 白底圆角卡（非透明标记） | 深色主题下是一块白色卡片；超大图会糊 | 只用于 ≤64px（3x=192 够）；与 `pi-desktop.png` 同类；拿到 1024 原图只换文件 |
| 项目图标替换涉及共享视觉 | Web/App 观感变化，需人工确认 | 提供浅色/深色、sm/lg 截图后再定稿（F4） |

---

## 10. 验收总标准（这一批做完的判定）

1. `pnpm verify` 全绿（含 landing / monitor-ui / web / cli）。
2. `tokenusage sync --source <新源>` 在合成 home 下产出正确队列行（fixture 覆盖）。
3. `AUTO_SYNC_SOURCES` = **70**，canonical 品牌 = **67**；landing 源码墙测试、web 来源测试、
   monitor-ui logo 测试同步更新并通过。
4. `node scripts/admin/sync-pricing.mjs --check` 退出 0；三份 seed 哈希一致；curated 三份一致。
5. 无契约端点 / 数据表 / 错误码变更；`docs/cli-contract.md` 仅补一句定价生成说明。
6. 空环境（无这 4 个应用）`doctor` 不误报、不多发请求。
7. 文档计数全仓一致：70 raw / 67 canonical；`THIRD_PARTY_NOTICES` 已登记掘金代码来源。
8. 项目图标：无自定义 Logo 的项目（含未归因组）在 Web 与 monitor-ui 都显示文件夹图标，浅/深主题截图经操作者确认。
9. 开发日志文档的 6 个批次全部标记完成，且每条都有验证命令与结果。
10. 分支上 `git status` 干净，**未合入 main**（等验收）。
11. kinetaios 的成本走 `provider_reported`（读时定价不覆盖）：仪表盘/导出显示与 `amount` 一致，`cost_source` 有测试断言。
12. 徽章 mark 本次**不为 4 个新源生成**（`SOURCE_MARKS` 现有 28/66 覆盖，`?? null` 已兜底），文档不承诺。

---

## 11. 分支、合并与开发日志（操作者要求）

### 11.1 分支与合并

- 分支：`feat/upstream-parity-2026-12`，从 `main`（当前 `a181ff0`）切出。
- 所有改动只在该分支；**不直接推 main**，不改 main 的 ruleset。
- 每天结束把分支 push 到 origin（备份）；建议第一天就开 **Draft PR**，让 CI 从第一个提交开始跑。
- 合并前置：① `pnpm verify` 绿；② CI 三项检查绿；③ 操作者**验收通过**。
- 合并方式：`git switch main && git merge --no-ff feat/upstream-parity-2026-12`，保留批次提交，
  便于以后 `git revert` 单个批次；不 squash 整支。
- 合并后：删除远端分支，在开发日志里记合并 sha。

### 11.2 开发日志文档

新建 `docs/archive/dev-log-2026-12-19-source-parity.md`，**随进度实时更新**，结构固定：

1. **状态总表**：批次 / 任务 ID / 状态（未开始·进行中·完成·阻塞）/ 完成日期 / 验证命令 / 结果摘要。
2. **提交记录**：`sha 标题`（每提交一条，随代码一起进同一 commit）。
3. **偏差记录**：与计划不一致的地方（范围、估算、口径），写清原因与影响。
4. **风险与阻塞**：当前阻塞项、等待谁。
5. **每日一行**：日期 + 当天完成 + 次日计划。

更新规则：每完成一个任务 ID 就改状态并提交；**不允许最后一次性补写**。
每批结束在日志里贴一次 `pnpm verify` 的结论（绿/红 + 失败项）。

### 11.3 文档「口径」更新清单（待你确认后随批次执行）

| # | 文件 | 旧 | 新 |
| --- | --- | --- | --- |
| 1 | `docs/sources-capture-audit.md` §1 | 66 个来源 = 63 本地 + 3 账户级 | **70 = 67 本地 + 3 账户级**；并新增 4 条来源口径（opensquilla 含缓存拆解 / codearts 走 opencode 内核 / kinetaios 真实 USD / teleagent 日志行 + 成本估算） |
| 2 | 同上 §5、§8 | 标准来源速览 / 证据索引 | 补 4 个源与路径、env、样本说明 |
| 3 | `docs/ui-spec.md:850` | 66 个来源按品牌合并为 63 项 | **70 → 67 项** |
| 4 | `README.md` / `README.zh-CN.md` | 63 本地 + 3 账户（共 66） | **67 本地 + 3 账户（共 70）** |
| 5 | `packages/cli/README*.md` | 同上 | 同上 |
| 6 | `docs/achievements-plan.md:70` | 66 raw / 63 canonical | **70 / 67** |
| 7 | `apps/landing/src/lib/sources.ts` + `test/source-wall.test.mjs` | `COLLECTOR_SOURCE_COUNT=66`、63 项 | **70 / 67**，并补 4 个条目 |
| 7b | `apps/landing/src/lib/copy.ts`（zh + en 各 3 处）、`src/app/page.tsx:48` 元描述、`src/components/landing/source-wall.tsx` 注释 | 66 / 63 | 70 / 67（含 SEO 描述，避免搜索引擎缓存旧数字） |
| 8 | `THIRD_PARTY_NOTICES.md` | 仅 juejin 定价数据 + 设计参考 | 增「juejin 代码来源（3 个 parser）」+「项目文件夹图标（设计参考）」 |
| 9 | `docs/archive/upstream-comparison-2026-12-19.md` | 建议清单 | 标注最终决策：限额面板不做、4 源接入、项目图标采纳、ollama/mlx 拒绝 |
| 10 | `docs/requirements.md` | — | **不改**（边界「不做 Limits」维持；新源不改变需求范围） |

> 第 10 行是刻意保留：操作者已拍板不做限额面板，需求文档不需要为此改动。

---

## 附：被本计划显式拒绝的选项

- 不接 `ollama`（代理机制，需用户改路由，4–6 人日 + 长期支持）。
- 不接 `mlx`（Python `.pth` 注入，Apple 专属，3–5 人日）。
- 不为「凑满 72 源」接 `teleagent` 之外的掘金长尾（`codearts` 已接，`kinetaios` 已接）。
- 不重构 `rollout.js`（26k 行），新源一律独立文件。
