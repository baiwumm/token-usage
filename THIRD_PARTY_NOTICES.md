# Third-Party Notices

Token Usage 以 MIT 发布，许可正文与版权行见 [`LICENSE`](./LICENSE)（其中
「Contains code derived from TokenTracker by xiufengsun (MIT)」是上游代码的衍生声明）。
本文件登记仓库内其余第三方资产的来源与许可；品牌名、标识与商标归各自权利人所有。

## 上游 TokenTracker（CLI 代码来源）

CLI 采集端 [`packages/cli/`](./packages/cli/) 由 [TokenTracker](https://github.com/xiufengsun/TokenTracker)
（MIT，Copyright (c) xiufengsun）fork 并改造：会话解析器、各工具 hook 集成与上传骨架沿用上游，
上报目标与契约换成本仓库的 `docs/cli-contract.md`。包内随附独立登记的
[`packages/cli/LICENSE`](./packages/cli/LICENSE) 与
[`packages/cli/THIRD_PARTY_NOTICES.md`](./packages/cli/THIRD_PARTY_NOTICES.md)。
本项目是独立社区维护的版本，与上游无隶属或背书关系。

## Provider 品牌图标

品牌图标唯一源为 `assets/brand-logos/`，构建前通过 `scripts/sync-brand-logos.mjs` 自动同步到
`apps/web`、`apps/desktop`、`packages/monitor-ui` 的 `public/brand-logos/`（落地页从同一源选用
子集）。这些图标用于标识用量来源对应的 AI 编码工具（Anthropic Claude
Code、OpenAI Codex/ChatGPT、Cursor、GitHub Copilot、Google Gemini、DeepSeek、Moonshot Kimi、
xAI Grok、TRAE、Zed、Qoder、Kiro、MiniMax、腾讯混元、NVIDIA Nemotron 等）。名称与图形是各厂商
的商标，此处仅作来源指示（nominative use），不代表任何隶属或背书关系。

其中多数图标沿用上游 TokenTracker（MIT）随包的品牌资产，补充图标（如 `workbuddy.svg`）
取自 juejin-usage（MIT）；暗色变体（`*-dark.*`）沿用同一套资产并重着色为 `currentColor`
以便跟随主题。新增或替换图标时，请在此登记来源。

后补的厂商标（`minimax.svg`、`hunyuan.svg`、`nvidia.svg`）由操作者从公开图标库
（iconfont 导出，文件内保留 `p-id` 图标库元数据）取得，仅作来源指示使用。

新增的 `catpaw.png`、`office-raccoon.svg`、`free-pi.svg`、`sclaw.png`，以及
`craft-agents.png`、`droid.svg`、`dumate.svg`、`every-code.svg`、`goose.png`、
`goose-dark.png`、`muse.svg`、`omo.svg`、`prime-agent.png`、`roocode.png`、
`deepai.svg`、`deepai-dark.svg`、`wps-comate.svg`、`pi-desktop.png`、`autoclaw.png`
由操作者提供，仅作来源指示使用。

## Maple Mono CN 字体

`apps/web/public/fonts/maple-mono-cn-regular.woff2` 是
[Maple Mono](https://github.com/subframe7536/maple-font) v7.9 的子集（GB2312 常用汉字 + ASCII
+ CJK 标点，6,893 字形），按 SIL Open Font License 1.1（OFL-1.1）自托管分发；子集化与
`unicode-range` 配置见 `apps/web/src/styles/globals.css`。OFL 允许随产品打包与子集化，字体
本身不单独售卖。

## 定价数据

`apps/web/src/lib/pricing/seed-snapshot.json` 与
`packages/cli/src/lib/pricing/seed-snapshot.json` 是 vendored 的
[LiteLLM](https://github.com/BerriAI/litellm)（MIT）公开价格快照，仅用于本地成本估算。
两份 `curated-overrides.json`（web 与 CLI，内容保持一致）以人工校准值为主；其中
volcengine / xiaomi / meta(muse) / alibaba-cn / moonshotai-cn 五组共 69 条 exact 条目
（2026-11-03 导入）取自 [juejin-usage](https://github.com/juejin-cn/juejin-usage)
（MIT，Copyright (c) juejin-cn）commit `f72ca4d` 的
`packages/core/src/pricing/pricing.json`（models.dev 官方渠道价格集），各条 `note`
中注明来源。其余条目来源在各条 `note` 中注明。价格仅供估算，请以厂商账单为准。

## 设计参考

热力图、来源分布卡片、来源 id 归一化与图表调色板数值参考了 juejin-usage（MIT）。
项目列表的文件夹图标（web / monitor-ui 的 `ProjectFolderMark`）复用其
`packages/dashboard/src/components/ProjectUsagePanel.tsx` 的 `FolderMark` 几何
（MIT, Copyright (c) juejin-cn）。
