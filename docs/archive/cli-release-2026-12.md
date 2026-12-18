# CLI 0.11.0 采集机升级与验收（2026-12-18）

家机 `DESKTOP-MHFON1J #48ea790e` 从 0.10.1 升到 0.11.0（当日发布）。0.11.0 只扩来源
（总数 66 = 63 本地 + 3 账户级，新增 14 个），零契约 / 零 DB 变更，服务端无需同步升级。

## 升级路径

| 项 | 结果 |
|---|---|
| npm 包 | `npm i -g tokenusage-cli@0.11.0 --prefer-online --registry=https://registry.npmjs.org`（6 包 / 3 min）；`tokenusage --version` = v0.11.0 |
| 运行时副本 | `init --yes --no-integrations --no-open` → `.runtime-ready` v0.11.0（13:36:34Z）；首采 9,425,869,986 tokens / 18 providers |
| 第二份全局副本 | `E:\nvm\nvm\v24.4.1\node_modules\tokenusage-cli` 原为 0.10.1，同日晚用 `npm i -g --prefix E:\nvm\nvm\v24.4.1 tokenusage-cli@0.11.0` 对齐（shim 随装刷新，未单独验收） |

**多版本 Node 的坑（本机特有，其它机器可对照）**：家机用 nvm-windows，`E:\nodejs` 符号链接指向
活动版本（升级时为 `v24.24.0`），而 0.10.1 当初装在 `v24.4.1` 的全局目录里。切换版本后
`tokenusage` 既不在 PATH，也没参与过 `init`；采集未中断，是因为计划任务走
`E:\nodejs\node.exe` + `~/.tokenusage/bin/sync-entry.js`（按「已装包 vs 运行时副本取新」解析），
实际一直用 0.10.1 的副本采集。

## 验收数据

| 项 | 结果 |
|---|---|
| `doctor` | **18 OK / 0 warn / 0 fail**（`runtime.copy` v0.11.0；7 天计价覆盖 100%，66/66 桶） |
| `reconcile --days 7` | **OK**：121 桶逐键匹配、0 drift、退出码 0（上传前 9 桶 pending，`sync` 后消失） |
| `reconcile --days 30` | **OK**：本地 349 桶 / 云端 349 行逐键匹配，覆盖 11 月的新来源数据 |
| `sync --drain --timing` | 解析 36,222 文件、+1 桶、上传 **19 行 / 4,009,197 tokens**、sessions 1/1；13 s（scan 7.1 s / sessions 5.5 s） |
| 计划任务实跑 | `LastTaskResult=0`；`sync.log` = parsed 36,224 files, +2 buckets, uploaded 2, 2,229,707 tokens, queue drained |
| 新来源（14 个 id） | `sync --help` 全含；vendor UI 的 14 个品牌 logo 齐全；本机命中 3 个：`free-pi` 2 个会话文件产出 **10 桶 / 1,996,315 tokens**（11-21、11-30，已上传并被 30 天对账覆盖）、`phanthy-code` 检测到 `~/.local/share/phanthy-codeo/opencode.db` 但 usage 表为空（正确产出 0 行）、`autoclaw` 已安装、0 会话 |
| 勘误验证 | `doctor --context-health` 按 0.11.0 说明被拒绝：`Error: Unknown option: --context-health`，退出码 2 |
| 查看器 | `tokenusage start --no-open --port 0`：`/api/cli-info` = `{"available":true,"version":"0.11.0"}`；bundle 含 Phanthy Code / Free Pi / WPS Comate / AutoClaw 标签 |

**遗留**：`free-pi` 的两个会话落在 11 月，7 天窗口看不到，需 `reconcile --days 30` 才覆盖；
`doctor` 的 `sources.coverage` 报 `free-pi` 约 17 天未动，与本机最后会话（11-30）一致，
不是升级引入的问题。

## 复现命令

```bash
npm i -g tokenusage-cli@0.11.0 --prefer-online --registry=https://registry.npmjs.org
tokenusage init --yes --no-integrations --no-open
tokenusage doctor
tokenusage reconcile --days 7
tokenusage sync --drain --timing
```