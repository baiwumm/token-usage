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
| 新增 | +3,718（绝大多数为图片/视频/embedding，不参与 token 成本） |
| 删除 | -16（`opencode_go/*` 为主、bedrock gov、friendliai、empiriolabs） |
| 调价 | 125（如 `azure_ai/jais-30b-chat` $3200→$3.20/MTok 的单位修正、`deepseek-v4-flash-0731` $0.20→$0.44） |

决策：

- 接受重建。种子是**出厂数据**：CLI/web/monitor-ui 都不在运行时刷新 LiteLLM 价目，
  不重建则 11-06 之后的新模型长期无价、已知错价继续生效。
- 删除的 16 个模型**不手工钉价**：`opencode_go/*` 是订阅制额度（与
  `PI_SUBSCRIPTION_SOURCES` 同类语义），上游撤下计价条目符合「订阅不按 token 计费」的既有口径；
  其余为已退役模型，落回 strip/fuzzy 或无价。
- 已知代价：125 个模型的历史成本按新价重算（读时定价的既有设计）。

产物：三份 seed 均为 **670,408 B / 5,294 模型**，哈希一致。

## 3. 验证

| 命令 | 结果 |
| --- | --- |
| `node --test test/pricing-{parity,meta,coverage,fuzzy}.test.js` | 21 pass |
| `node --test "test/*.test.js"` | 600 tests / 599 pass / 0 fail / 1 skip |
| `node --test test/source-fixtures.test.js`（含新守卫） | 18 pass |

## 4. 后续

- 合并后 `pricing-sync` 每周自动检查；后续 PR 只含真实增量，不再是 3.7k 条的追平。
- 0.12.0 发版在合并后执行（打 tag + release workflow）。