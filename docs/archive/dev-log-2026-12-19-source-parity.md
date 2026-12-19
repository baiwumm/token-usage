# 开发日志：上游对齐（feat/upstream-parity-2026-12）

- 计划：`docs/archive/plan-2026-12-19-source-parity.md`
- 分支：`feat/upstream-parity-2026-12`（从 `main a181ff0` 切出）
- **合并**：PR #21 → `main`，merge commit `abdc09f`（2026-12-19 21:07，CI 全绿后合并，分支已删）
- 开始：2026-12-19 19:00
- 当前状态：**主体完成并已合入 main；`pnpm verify` 与 PR CI 全绿；B/C 两批未做，见「偏差与未完成」**

## 1. 状态总表

| 批次 | ID | 任务 | 状态 | 验证 |
| --- | --- | --- | --- | --- |
| A | A1 | monitor-ui curated 补 `glm-5.4`（exact + fuzzy） | ✅ 完成 | `pricing-parity` 5/5 |
| A | A2 | parity 测试扩到第三份副本 | ✅ 完成 | 同上（新增 2 条断言） |
| A | A3 | `scripts/admin/sync-pricing.mjs`（fetch/过滤/三份写入/`--check`/`--summary`） | ✅ 完成 | `--check` 跑通（当前 seed 判定 STALE，符合预期：seed 停在 2026-11-06） |
| A | A4 | `.github/workflows/pricing-sync.yml`（每周一 + 手动，diff 才开 PR） | ✅ 完成 | YAML 已写；未在 GitHub 实跑 |
| A | A5 | 契约文档补「种子由脚本生成」 | ✅ 完成 | `docs/cli-contract.md` §2.16 |
| B | B1–B4 | fixture home / 表驱动 registry / 守卫 / 迁移 18 源 | ⛔ 未做 | 见 §3 |
| C | C1–C2 | 16 个零测试源补 fixture | ⛔ 未做 | 见 §3 |
| D | D1 | `opensquilla` 采集源 + 测试 | ✅ 完成 | `opensquilla.test.js` 5/5 |
| D | D2 | `codearts-agent` 采集源 + 测试 | ✅ 完成 | `codearts-agent.test.js` 6/6 |
| D | D3 | `kinetaios` 采集源（真实 USD）+ 测试 | ✅ 完成 | `kinetaios.test.js` 4/4；4 处权威成本白名单已加 |
| D | D4 | `teleagent` 日志采集源 + 测试 | ✅ 完成 | `teleagent.test.js` 9/9 |
| D | D5 | 显示层：web/landing/monitor-ui 映射、4 个资产、计数文案 | ✅ 完成 | landing `source-wall` 16/16 |
| D | D6 | 存在性探测 / doctor 行 | ⛔ 未做 | `doctor` 的 `sources.coverage` 已能发现无数据源，暂不加专门探针 |
| E | E1 | 全量 `pnpm verify` | ✅ 完成 | exit 0（web / cli / landing / monitor-ui / desktop 全过） |
| E | E2 | 文档计数全仓一致（70/67） | ✅ 完成 | `README*`×2、`packages/cli/README*`×2、`ui-spec`、`achievements-plan`、landing copy/SEO |
| E | E3 | CLI 版本号与 CHANGELOG | ⛔ 未做 | 建议合并后再发 0.12.0 |
| F | F1–F3 | 项目文件夹图标（web + monitor-ui 回退，含未归因组） | ✅ 完成 | 组件内联；`initialsOf` 已删 |
| F | F4 | 浅/深主题 + sm/lg 截图确认 | ⏳ 待操作者验收 | 需在浏览器里看 `/projects` 与桌面端 |

## 2. 本轮提交内容（按文件）

**CLI 采集**
- 新增 `packages/cli/src/lib/{codearts-agent,kinetaios,opensquilla,teleagent}.js`（+ 4 个测试）
- `packages/cli/src/lib/rollout.js`：`parseOpencodeDbIncremental` 新增可选 `costForEntry` 钩子（默认不启用，行为不变）
- `packages/cli/src/commands/sync.js`：4 个源 require + `AUTO_SYNC_SOURCES` + 4 个解析块 + 两处汇总
- 权威成本白名单加 `kinetaios`：`packages/cli/src/lib/pricing/index.js`、`apps/web/src/lib/pricing/index.ts`、`packages/monitor-ui/src/lib/pricing.ts`、`apps/web/src/lib/account/series.ts`

**定价**
- `packages/monitor-ui/src/lib/pricing-curated.json` 补 `glm-5.4`
- `packages/cli/test/pricing-parity.test.js` 覆盖 monitor-ui 两份副本
- 新增 `scripts/admin/sync-pricing.mjs`、`.github/workflows/pricing-sync.yml`

**项目图标**
- 新增 `apps/web/src/components/projects/project-folder-mark.tsx`、`packages/monitor-ui/src/components/monitor/project-folder-mark.tsx`
- `apps/web/src/components/projects/project-logo.tsx`、`packages/monitor-ui/src/components/monitor/project-logo.tsx` 回退改为文件夹；`initialsOf` 删除

**显示层与资产**
- `apps/web/src/lib/sources.ts`、`packages/monitor-ui/src/lib/source-logos.ts`、`apps/landing/src/lib/sources.ts`
- `assets/brand-logos/{codearts-agent.png,kinetaios.svg,opensquilla.png,teleagent.png}` + landing 同名副本
- `apps/landing/src/lib/copy.ts`、`src/app/page.tsx`、`src/components/landing/source-wall.tsx`、`test/source-wall.test.mjs`

**文档**
- `docs/sources-capture-audit.md`（70/67 + 4 条来源口径 + 证据索引）
- `docs/ui-spec.md`、`docs/achievements-plan.md`、`README.md`、`README.zh-CN.md`、`packages/cli/README*.md`
- `THIRD_PARTY_NOTICES.md`（文件夹图标）、`packages/cli/THIRD_PARTY_NOTICES.md`（juejin parser 代码）
- `docs/cli-contract.md` §2.16（seed 生成与周更）

## 3. 偏差与未完成

1. **B/C 未做（P1-3 全部）**：fixture harness 与 16 个存量源回归是计划里 6.5 人日的大块，
   本轮时间只够把 4 个新源 + 定价 + 图标 + 文档做完。**这是已知欠账，不是遗漏**。
   下一步优先级：B1–B3（约 2 天）→ C1/C2（约 4.5 天）。
2. **D6 未做**：`doctor sources.coverage` 已能列出「装了但 30 天无数据」的源，新增专门探针收益低。
3. **F4 待验收**：项目图标只做了代码与测试，浅/深主题与两档尺寸需要在浏览器/桌面端目视确认。
4. **徽章 mark 未加**：`SOURCE_MARKS` 是手工 SVG 几何，3 个新源是 PNG 做不出来；badge 已 `?? null` 兜底，
   计划 §10 已写明本次不承诺。
5. **定价 seed 未真正更新**：`--check` 判定 STALE 是预期（seed 停在 2026-11-06），
   是否重建由你决定；重建会重算全部历史成本。
6. **验收反馈（2026-12-19 20:00 / 20:55）**：来源墙观感通过；项目文件夹图标**不要底色**、且
   **尺寸要和上传 Logo 一致**。已改：web 的 Avatar 根元素与 fallback 都 `bg-transparent!`
   （HeroUI 的 `.avatar` 与 `.avatar__fallback` 各带一层 `bg-default`），文件夹 `size-full`
   铺满 tile；monitor-ui 去掉 `bg-default`、图标按 `dimension` 满尺寸；lint / tsc / build 通过。

## 4. 验证记录

| 时间 | 命令 | 结果 |
| --- | --- | --- |
| 19:12 | `node --test packages/cli/test/pricing-parity.test.js` | 5 pass / 0 fail |
| 19:18 | `node --test packages/cli/test/{codearts-agent,opensquilla,teleagent,kinetaios}.test.js` | 24 pass / 0 fail |
| 19:22 | `node --test packages/cli/test/{packaging,sync-sources,cli-surface,cli-dispatch}.test.js` | 32 pass / 0 fail |
| 19:24 | `node --test packages/cli/test/*.test.js` | 581 pass / 0 fail / 1 skip |
| 19:26 | `apps/landing: node --test "test/*.test.mjs"` | 16 pass / 0 fail |
| 19:26 | `pnpm --filter @token-usage/monitor-ui test` | 203 pass / 0 fail（25 files） |
| 19:26 | `pnpm --filter @token-usage/web test` | 846 pass / 0 fail（74 files） |
| 19:30 | web lint / tsc、landing lint / tsc、monitor-ui lint / tsc | 全过（首轮 3+1 条 prettier/import-order 已修） |
| 19:33 | web build / landing build / monitor-ui build / desktop verify | exit 0 |
| 19:35 | **`pnpm verify`（全仓）** | **exit 0** |
| 19:40 | 空环境 `sync --source` 四个新源（`teleagent` / `codearts-agent` / `opensquilla` / `kinetaios`） | 全 exit 0：0 文件、0 桶、`Uploaded: skipped`，无异常 |

## 5. 风险

- 4 个新源本机均未安装，验收只到合成 fixture；真实口径要等有客户端的用户跑 `sync` 后看
  `doctor sources.coverage` 与队列。
- `kinetaios` 的 `costForEntry` 是内核里的新钩子，目前只有它使用；如果有第三个使用方，
  需要把「成本来源」也写进 cursor/attribution（当前只在 contribution 上累加）。
- `teleagent` 日志格式无版本号，模型映射靠 request_id 关联；上游改格式会退化为 `unknown`。

## 6. 下一轮（建议）

1. 跑 `pnpm verify` 并修红。
2. F4 目视验收。
3. B1–B3 fixture harness + 守卫（先让「新增源必须带 fixture」成为 CI 不变量）。
4. C1/C2 补 16 源。
5. 合并后发 CLI 0.12.0（CHANGELOG + 版本号）。