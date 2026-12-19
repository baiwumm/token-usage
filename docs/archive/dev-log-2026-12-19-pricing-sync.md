# 开发日志：定价种子同步 + 守卫收紧（chore/pricing-seed-sync）

- 计划：`docs/archive/plan-2026-12-19-source-parity.md` §2 A3–A4 的首次落地
- 分支：`chore/pricing-seed-sync`（从 `main d3f8036` 切出）
- 日期：2026-12-19 22:05
- 状态：**完成，待合并**

## 1. 守卫收紧（0.5 人日）

原守卫只要源 id 出现在任意测试文件里就算覆盖，`sync-sources.test.js` 里的
`normalizeSyncSource("x")` 这类可选性断言就能满足它，没有解析级覆盖。

现在：**同一文件还必须出现队列/用量断言信号**
（`queue` / `total_tokens` / `hour_start` / `bucketsQueued` / `eventsAggregated`）。
豁免两个历史特殊情况并注明原因：`acode`（AStudio 折叠）、`gemini`（解析器测试直接断言输出）。

- 70 个源全部通过；新增源若只在可选性测试里加一行，CI 会直接点名。

## 2. 定价种子重建

`node scripts/admin/sync-pricing.mjs --check --summary` 的结论：

| 项 | 数值 |
| --- | --- |
| 上游带价条目 | 5,294（原 3,930） |
| 新增 | +1,386（绝大多数为图片/视频/embedding，不参与 token 成本） |
| 删除 | -22（`opencode_go/*` 为主、bedrock gov、friendliai、empiriolabs） |
| 调价 | 187（126 条数字变动 + 61 条仅成本字段增删；如 `azure_ai/jais-30b-chat` $3200→$3.20/MTok 的单位修正、`deepseek-v4-flash-0731` $0.20→$0.44） |

> **勘误（2026-12-20）**：初次汇报的 +3,718 / -16 / 125 有误——把旧种子和**未过滤的**上游全集对比，
> 且漏算了成本字段增删。以上为过滤后 seed 的真实差集。

决策：

- 接受重建。种子是**出厂数据**：CLI/web/monitor-ui 都不在运行时刷新 LiteLLM 价目，
  不重建则 11-06 之后的新模型长期无价、已知错价继续生效。
- 删除的 22 个模型**不手工钉价**：`opencode_go/*` 是订阅制额度（与
  `PI_SUBSCRIPTION_SOURCES` 同类语义），上游撤下计价条目符合「订阅不按 token 计费」的既有口径；
  其余为已退役模型，落回 strip/fuzzy 或无价。
- 已知代价：187 个模型的历史成本按新价重算（读时定价的既有设计）。

产物：三份 seed 均为 **670,408 B / 5,294 模型**，哈希一致。

## 3. 验证

| 命令 | 结果 |
| --- | --- |
| `node --test test/pricing-{parity,meta,coverage,fuzzy}.test.js` | 21 pass |
| `node --test "test/*.test.js"` | 600 tests / 599 pass / 0 fail / 1 skip |
| `node --test test/source-fixtures.test.js`（含新守卫） | 18 pass |

## 4. 后续

- 合并后 `pricing-sync` 每周自动检查；后续 PR 只含真实增量，不再是首次的追平。
- 0.12.0 发版在合并后执行（打 tag + release workflow）。

## 5. 2026-12-20 修正：pricing-sync 首次手动跑暴露的两个 bug

手动 `gh workflow run pricing-sync.yml`（run 50529721988）失败：`create-pull-request`
报 `File .../pricing-summary.md does not exist`。根因两条：

1. **写模式总会改 `generated_at`** → git diff 永远非空 → workflow 每周都以为有变化；
   而 `drifted` 的稳定比较为 false → 不写摘要文件 → 建 PR 步骤缺 body 文件而失败。
   修复：先比较（不含 `generated_at`）再决定是否写；无变化时三份文件原样不动。
2. **摘要基线错了**：原来拿旧 seed 与**未过滤**的上游原始 payload 对比，把 2,338 条
   被丢弃的条目也算成 "added"。修复：摘要改为与过滤后的新 seed 对比，且成本字段
   增删也计入 "re-priced"。

修复后验证：fresh 状态跑写模式 → "seed unchanged; left all three files untouched"，git diff 为空；
人为注入一条价格漂移 → 写出三份 + 摘要（`+0 / -0 / 1 re-priced`）；`--check` 仍为 fresh。