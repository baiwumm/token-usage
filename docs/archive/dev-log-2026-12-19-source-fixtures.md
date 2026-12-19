# 开发日志：采集器回归网 fixture（feat/source-fixtures）

- 计划：`docs/archive/plan-2026-12-19-source-parity.md` §3–4（批次 B/C）
- 分支：`feat/source-fixtures`（从 `main abdc09f` 切出）
- **合并**：PR #22 → `main`，merge commit `d3f8036`（2026-12-19 21:27，ubuntu + windows CI 全绿后合并，分支已删）
- 开始 / 完成：2026-12-19 21:10 → 21:30
- 当前状态：**B1–B3 与 C 全部完成，守卫转绿；B4 按偏差说明未做**

## 1. 目标与结果

| 项 | 计划 | 结果 |
| --- | --- | --- |
| B1 | 临时 HOME / env 隔离 | ✅ `test/support/fixture-home.js`；cleanup 现在**快照并还原整个 process.env**，fixture 自己设的 `TOKENUSAGE_*` / `KILO_HOME` 不再泄漏到下一个 |
| B2 | 表驱动 registry | ✅ `test/fixtures/registry.js` + 6 个分组文件 |
| B3 | 守卫：每个 AUTO 源都要有覆盖 | ✅ `test/source-fixtures.test.js`：registry 命中 **或** 其它 `*.test.js` 里出现该 id，否则 CI 红并列出缺口 |
| B4 | 把 18 个新源迁进 registry | ⚠️ 未做，见 §4 偏差 |
| C | 16 个零测试源补 fixture | ✅ 16/16，见 §2 |

## 2. 覆盖清单（16 源，全部走生产解析器）

| 源 | 数据形态 | 断言要点 |
| --- | --- | --- |
| `anythingllm` | SQLite `workspace_chats.response.metrics` | 2 行、两小时桶、source |
| `devin` | SQLite `message_nodes`（chat_message JSON） | 同 request_id 的 replay 节点只计一次（records 3 / events 2） |
| `dumate` | SQLite opencode 形状 `message` | 只采 `QianfanPersonalQuota`，诱饵 provider 被排除 |
| `goose` | SQLite `sessions` 累计列 | 单会话桶、model 解析 |
| `hermes` | SQLite `sessions` | 已结束 + 活跃会话（`unfinishedSessionIds`） |
| `kilo-cli` | SQLite opencode v1（`%APPDATA%/kilo/kilo.db` 或 `KILO_HOME`） | assistant 过滤、两桶 |
| `claude-science` | **SQLite** `operon-cli.db` 的 `frames`（不是 JSONL） | input 含缓存需拆、`aux_*` 额外计费、seed/demo 帧过滤 |
| `craft` | JSONL，只读首行 SessionHeader 的预聚合 `tokenUsage` | 半小时桶、conversation_count=1 |
| `cline` | `data/sessions/<sid>/<sid>.messages.json` | input 含 cacheRead+cacheWrite，先减后入账 |
| `kilocode` | `ui_messages.json` 数组（`api_req_started.text` JSON） | 队列行 source 实测为 **`kilo-code`**（canonical 由 sync 别名折叠到 `kilocode`） |
| `roocode` | `ui_messages.json` + 同目录 `api_conversation_history.json` | 模型取自 sibling history，不在 payload |
| `droid` | `<sessions>/<ws>/<uuid>.settings.json` | 桶时间取文件 mtime（fixture 用 `utimesSync` 固定） |
| `minimax-code` | 会话 JSONL | 六元组 + 桶 |
| `muse` | 会话文件 | 六元组 + 桶 |
| `reasonix` | telemetry 文件 | 六元组 + 桶 |
| `unsloth` | SQLite（`resolveUnslothDbPath`） | 六元组 + 桶 |

## 3. 验证记录

| 命令 | 结果 |
| --- | --- |
| `node --test test/source-fixtures.test.js` | **18 pass / 0 fail**（守卫 + registry 校验 + 16 fixture，每条还跑第二次 run 验幂等） |
| `node --test "test/*.test.js"`（CLI 全量） | 600 tests / **599 pass / 0 fail / 1 skip** |

## 4. 偏差与说明

1. **B4 未做**：18 个新源已有各自测试（`new-sources.test.js` 等），守卫把它们算作「已覆盖」。
   迁移进 registry 只是格式统一，收益低于成本，记录在此，需要时再做。
2. **`claude-science` 是 SQLite 不是 JSONL**，文件名沿用分组名（`jsonl-claude-science-craft.js`），
   分组名只表示批次，不代表形态。
3. **`kilocode` 的队列行 source 是 `kilo-code`**（解析器原样写入，`AUTO_SYNC_SOURCES` 的
   `kilocode` 只是选择器 id，由 `AUTO_SYNC_SOURCE_ALIASES` 折叠）。fixture 按真实契约断言。
4. **环境隔离加强**：`fixture-home` 的 cleanup 由「只还原 HOME 类变量」改成「整份 process.env
   快照并还原」，否则 fixture 自己设置的 `TOKENUSAGE_*` 会污染后续用例。
5. `droid` / `devin` 等 WSL-first 的解析器在 fixture 里用 `TOKENUSAGE_WSL_MODE=native-only`
   钉住原生路径，避免测试机没有 WSL 发行版时行为不确定。

## 5. 下一步

1. `pnpm verify` 全量 → 提交 → 开 PR（走 PR 合并，沿用上一批流程）。
2. 合并后可选：把 18 个新源也迁进 registry（B4），或直接进入新的采集源开发。