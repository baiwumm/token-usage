# @token-usage/landing

token-usage.cc 官方站：营销首页 + `/docs` 文档区，静态导出（`output: "export"`，产物
`out/`），暗色单主题，无数据面、无运行时 API、无登录。UI 规则先读 `docs/ui-spec.md`
「落地页」节。

## 本地开发

```bash
pnpm dev:landing     # http://localhost:3000
pnpm build:landing   # 静态导出到 out/
pnpm verify          # 根门禁（web + cli + landing + monitor-ui + desktop）
```

## 数据快照

`src/data/snapshot.json` 是操作者公开页的聚合数字快照（`fetchedAt` 标注窗口右端）。
它由脚本生成，**不再手工抄数字**：

```bash
pnpm --filter @token-usage/landing sync:snapshot   # 拉一次并改写 snapshot.json
pnpm build:landing:deploy                          # 同步 + 构建（部署用）
```

- 数据源：`GET /api/badge/data?token=…`（`docs/badge.md` §2.4），与 `/u/<token>` 走
  同一个 service-role 加载器，两处数字必然一致；
- 令牌与实例 origin 仍从仓库根 `README.md` 解析（同 `src/lib/badge-url.ts`），不硬编码；
- 任一失败（README 缺、离线、非 200、结构不符）只告警并**保留已提交的快照**，构建不中断；
  `TOKEN_USAGE_SNAPSHOT_SYNC=off` 跳过网络调用，`TOKEN_USAGE_SNAPSHOT_URL` 覆盖同步地址
  （本地联调 / 预发）；
- `pnpm verify` 里的 `next build` 不跑同步，门禁保持离线、可重复；
- 部署构建命令即 `pnpm build:landing:deploy`（见下文「部署」），产物里的数字是构建时刻的
  最新值（部署后仍是冻结静态页，直到下次构建）。**刷新只有这一条路径**，不做定时重建；
- Hero 的「数据快照 · 截至 …」日期从 `snapshot.json` 的 `fetchedAt` **派生**（`fetchedAt`
  是数据窗口右端，不是打包时间），文案里不手写日期；同步失败沿用旧快照时这行会显示旧日期，
  陈旧一眼可见。

快照文件形状：`heatmap.cells` 为 `[day, tokens, level]` 三元组（52 列 × 7 行，周序，
`level` 与仪表盘同一套 0–4 分档），`series` 为近 30 天日桶。

页脚「实时公开徽章」链接在**构建期**从仓库根 `README.md` 解析
（`src/lib/badge-url.ts`），README 变更即跟随，不硬编码令牌。页脚徽章渲染
**light / dark 两版并排**（`badgeImageUrl(style, theme)`），暗色页上亮色版更醒目，
成对展示填满右半区。

## 在线演示入口

`src/lib/demo-url.ts` 是唯一来源（`DEMO_URL = https://demo.token-usage.cc`）；静态导出没有
运行时 env，故构建期固定。

- 顶栏「在线演示」图标按钮（纯图标 + tooltip）、Hero 第二个 CTA、页脚「产品」列同指 `DEMO_URL`
  （页脚走 `#live-demo` 哨兵，在 `site-footer.tsx` 的 `SENTINEL_HREFS` 里解析，解析失败则隐藏该条）；
  顶栏不再单独放「公开页」按钮——公开页入口只在页脚徽章区，顶栏留给 demo；
- 演示实例是仓库内 `apps/web` 的**只读**部署（`TOKEN_USAGE_DEMO=on`，匿名自动登录演示账号），
  数据由 `scripts/demo/seed.mjs` 每晚重灌，见 `docs/demo-instance.md`；
- 页脚徽章与 `/u/` 公开页**不受影响**：仍从仓库拷 README 解析、仍指操作者的生产实例
  （`src/lib/badge-url.ts` 不改），demo 只增加仪表盘入口。

## 首页下载区

`src/components/landing/download.tsx` 是 Hero 下方三平台下载区：Windows 主按钮指向
`src/lib/repo-links.ts` 的 `DESKTOP_DOWNLOAD_URL`（滚动 Release `desktop-latest` 的固定
安装包 `token-usage-desktop-x64-setup.exe`，由 `release-desktop-latest.yml` 在每次
`desktop-v*` 发布后覆盖刷新）。点击不新开窗口，依赖 GitHub Release 资产的
`Content-Disposition: attachment` 在当前页触发下载；跨域直链无法监听下载完成，按钮用
2.5 秒短暂 Spinner +“正在下载…”做反馈。macOS / Linux 只给 `/docs/cli/` 文档入口与全平台
CLI 的 npm 安装命令，桌面端仅 Windows 有安装包（`docs/desktop-plan.md` §10）。

## 首访体验（遮罩与徽章占位）

- **首访遮罩**：根布局输出 `#boot-veil`（品牌 logo + 字标，`visibility:hidden` 待命）+
  一段内联脚本；本会话首次访问才加 `.boot-veil-on` 显示，DOMContentLoaded 淡出，3s 由
  CSS 兜底动画强制隐藏（内联脚本失效也必消失）。sessionStorage 门控，复访零闪现。
  踩坑记录：脚本在水合前改的 className 必须配 veil div 上的 `suppressHydrationWarning`，
  否则 React 19 水合会把类抹掉；复访路径只能「不显示」，不能 remove 节点——结构性缺失
  会触发水合报错并把节点插回来。
- **徽章占位**：footer 两张徽章 `<img>` 指向操作者实例（跨境外链，实测单次 8s+），首访
  慢网时原本空白。`components/landing/badge-preview.tsx` 用 img 的 width/height 属性
  （600×176，真实画布尺寸见 `docs/badge.md` §5.2）让浏览器加载前预留等比空间 + shimmer
  脉冲占位，onLoad 后淡入；img `h-auto` 自然高度渲染，**不做任何裁剪**。

## 文档区（`/docs`，fumadocs）

2026-11-16 立项：文档站**不用 `docs.` 子域**，直接挂在本站 `/docs` 路径
（`docs/rewrite-plan.md` §7）。技术栈 fumadocs（`fumadocs-core` / `fumadocs-ui` /
`fumadocs-mdx`），静态导出链路同 better-admin/apps/website。

- **内容是本站自建精编内容**：`src/content/docs/*.mdx` + `meta.json` **提交进仓库**
  （内容真源，不 gitignore）。写法面向读者——提取上手重点、配代码块与截图
  （`public/dashboard/*`、`public/achievement-art/*` 等），与仓库根 `docs/` 解耦：
  那边面向开发者与 AI Agent，整篇照搬会又长又冗（同 better-admin 站的最终结论）。
  改文档直接改 mdx，`fumadocs-mdx` 构建期编译；页面新增/删除同步改 `meta.json`。
- **完整规范出口**：文档页内的「完整规范」链接指向 GitHub blob（仓库根 `docs/`），
  首页的文档入口则全部指向站内页，不外跳。
- **MDX 注意**（手写内容也要守）：正文裸 `{`/`}` 会被当 JSX 表达式（用 `\{` 转义或
  放进代码）；**表格 code span 里不能写裸 `|`**（GFM 切格不尊重 code span，要写
  `\|`）；图片走白名单里的原生 `img` 映射（外链徽章 URL 过不了 next/image 的
  remotePatterns）。
- **搜索**：静态导出没有服务端运行时，`src/app/api/search/route.ts` 用
  `force-static` + `staticGET` 把索引固化成 `out/api/search` 静态文件，前端
  `components/search-dialog.tsx`（`useStaticSearch`，经 RootProvider
  `search.SearchDialog` 注入）拉取后本地搜索。
- **主题**：本站暗色单主题——根布局 `forcedTheme: "dark"` + `DocsLayout`
  `themeSwitch: { enabled: false }`；`globals.css` 里 `--color-fd-*` 主色映射到
  Vermillion `--accent`，文档区与首页同一品牌色。
- **类型生成**：`postinstall: fumadocs-mdx` 产出 `.source/`（gitignore）；`tsc` 依赖它，
  新克隆先 `pnpm install` 再跑门禁。

## SEO 与社交分享

首页与 `/docs` 的 SEO 事实源是 `src/lib/seo.ts`（站点名、标题、描述、关键词、规范域
`SITE_URL = https://www.token-usage.cc`）：根布局 `src/app/layout.tsx` 用它拼 `metadata`
（canonical / Open Graph / Twitter / robots / icons / themeColor），文档页的
`generateMetadata` 再按页覆盖标题、描述、canonical 与 Open Graph。**规范主机名是 www**
（apex 由 EdgeOne 301 到 www），任何 canonical / sitemap / JSON-LD 都不要再写 apex，否则
爬虫拿到的每条 URL 都要多跳一次。

- **社交卡**：`src/app/opengraph-image.tsx` 用 `next/og` 的 `ImageResponse` 在**构建期**
  生成一张 1200×630 的暗黑终端风格卡片（终端窗口 + 一年热力条），数字直接读
  `src/data/snapshot.json`，与 Hero 同源；品牌标构建期读 `public/logo-dark.svg` 成 base64
  data URI 交给 Satori（与顶栏同一份素材，换 logo 不用改卡片代码）。文件约定会自动注入
  `og:image`，所以 `metadata` 里**不要**手写 `images`（会覆盖文件约定）。
- **字体限制**：Satori 只接受 ttf / otf / woff，仓库里预置的是 woff2 子集
  （`public/fonts/maple-mono-cn-regular.woff2`），因此卡片文案目前是 ASCII 英文。要换
  中文标题，先补一份 ttf/otf 子集（只含卡片用到的字），再用 `fonts: [{ name, data,
  style, weight }]` 传入并在样式里 `fontFamily` 指定。
- **无扩展名的产物**：静态导出把该路由写成 `out/opengraph-image`（无 `.png` 后缀，
  `og:image` 指向 `/opengraph-image?<hash>`）。静态托管按扩展名推断 MIME，因此仓库根
  `edgeone.json` 为这条路径固定 `Content-Type: image/png`——换托管或改文件名时别丢这条
  头，否则爬虫可能拿到 `application/octet-stream`。
- **热力条配色**：Satori 不支持 `oklch(from …)`，卡片内的 `HEAT` 是 `--heatmap-1..4` 的
  静态近似；改 `globals.css` 的强调色时同步那一组常量。
- **sitemap / robots**：`src/app/sitemap.ts` 与 `src/app/robots.ts` 在构建期静态产出
  `/sitemap.xml`、`/robots.txt`（原 `public/robots.txt` 已删除——同路径只能有一个来源）。
  sitemap 覆盖首页 + `/docs` 全部文档页（`source.getPages()` 枚举；`index.mdx` 的 slug 为空，
  由 `docsPageUrl()` 落成 `/docs/` 而非 `/docs//`）；只有首页写 `lastModified`（取快照的
  `fetchedAt`，未同步到新数据时不会虚报更新）——文档页没有逐页日期，统一盖成快照时间等于
  每天谎报更新，Google 会忽略该字段，因此干脆不写。`robots.txt` 的 `Host` 输出裸主机名。
- **llms.txt**：`src/app/llms.txt/route.ts` 构建期从文档源生成 `/llms.txt`（llmstxt.org
  约定），新增 mdx 自动进入索引，不需要手工维护列表。
- **结构化数据**：`src/app/layout.tsx` 每页注入 `Organization` + `WebSite` 两个站点实体
  （`@id` 定义在 `lib/seo.ts`，`sameAs` 指向 GitHub / npm）；`src/app/page.tsx` 的
  `SoftwareApplication` 通过 `@id` 引用这两个实体，`softwareVersion` 直接取
  `packages/cli/package.json`；文档页在 `docs/[[...slug]]/page.tsx` 内联 `TechArticle`
  （目录页为 `CollectionPage`）+ `BreadcrumbList`，标题、描述与面包屑都从当前文档派生。
- **内链**：页脚「文档」列保留 4 个主要入口（快速开始 / CLI 采集端 / 来源覆盖 / 公开徽章）；
  其余文档由 `/docs` 索引与侧边栏覆盖。新增 mdx 无需同步页脚，只有调整主要入口时才改
  `lib/copy.ts` 的 `footer.columns`（中英两份）。

## 部署（腾讯云 EdgeOne Pages · Makers）

实际托管：**腾讯云 EdgeOne Pages（Makers 套餐）**，规范域 **www.token-usage.cc**（apex
301 到 www）。仓库为
pnpm monorepo，接入方式固定为「Git 连接 + 根目录 `/`」：构建产物是静态导出目录
`apps/landing/out`，无需 Node 运行时。

### 首次建项目：控制台「配置项目」怎么填

| 字段 | 值 |
|------|-----|
| 导入仓库 | `baiwumm/token-usage`；首次可先选 `main`，自动部署 workflow 首次运行后必须改为 `landing-release` |
| 项目名称 | `token-usage` |
| 可用区 | 全球可用区（含中国大陆） |
| 框架预设 | `Other`（纯静态导出，不用框架自动识别） |
| 根目录 | `/` |
| 安装命令 | `pnpm install --frozen-lockfile` |
| 构建命令 | `pnpm build:landing:deploy` |
| 输出目录 | `apps/landing/out` |
| Node 版本 | `24.18.0`（平台预装列表内，见下「构建运行时 Node 版本」） |
| 环境变量 | 无 |

其中安装命令、构建命令、输出目录、Node 版本已写在仓库根 `edgeone.json`，该文件会
**覆盖控制台设置**——控制台值只是建项目时的初始值，之后改配置改文件即可（重部署生效）。
**根目录必须留 `/`**：`edgeone.json` 只从项目根目录读取，挪到 `apps/landing/` 不生效。

构建命令必须是 `pnpm build:landing:deploy`（`sync:snapshot` → `next build`），这样每次
部署都会刷新快照数字（文档区内容已提交进仓库，随构建直接编译）；只想验证构建时用
`pnpm build:landing`（离线、不联网）。
**部署顺序**：先让 `apps/web` 上线（`/api/badge/data` 存在于线上），再触发本站构建；
否则同步失败只告警、沿用已提交的旧快照（见上文「数据快照」）。

### 自动部署与线上验证

`.github/workflows/deploy-landing.yml` 在 main 的相关路径变化时运行，也支持从 main 手动
触发。触发范围除 `apps/landing/**` 外，还包含 `edgeone.json`、CLI 版本文件、根
`README.md`、lockfile、workspace、根 `package.json`、`.npmrc` 与 workflow 自身，避免
构建输入变化后仍部署旧产物。品牌同步脚本不参与 landing 构建，因此不在触发范围内。

流程固定为：

1. 写入 `apps/landing/public/deployment.json`，内容为触发提交的完整 SHA、GitHub Actions
   `run_id-run_attempt` 与 UTC 时间；该文件随正常构建复制到 `out/deployment.json`；
2. 执行原来的 `pnpm build:landing:deploy`，快照同步仍保持 best-effort 语义；
3. 在触发提交之上仅新增标记文件，并把该提交推送到 `landing-release`，EdgeOne 仍按
   `edgeone.json` 正常构建；
4. 轮询 `https://www.token-usage.cc/deployment.json?deployment=<run id>`，最多 15 分钟，
   只有 SHA 与本次 run 身份都完全相等才成功，否则 workflow 失败。

**首次接线必须把 EdgeOne 生产环境的关联分支改为 `landing-release`，并保留「自动部署」开启。**
在完成这一步之前，workflow 推送到 `landing-release` 不会触发生产构建，线上仍是旧产物，
所以验证会按预期在 15 分钟后红灯；这是 fail closed，不是可忽略的警告。控制台改完分支后，
在 main 重新执行 `workflow_dispatch`，等待新的 run 通过即可。不要在 main 手工提交标记文件。

`edgeone.json` 为 `/deployment.json` 固定 JSON Content-Type 与
`Cache-Control: public, max-age=0, must-revalidate`，避免 CDN 让验证读到旧标记。标记文件
只存在于部署分支，不要在 main 手工提交；本地验证可用
`TOKEN_USAGE_SNAPSHOT_SYNC=off pnpm build:landing:deploy` 走同一构建路径。部署脚本回归由根
`pnpm test:ci` 执行，已纳入 `pnpm verify`。

### 仓库根 `edgeone.json`（重定向与缓存）

- **重定向**：`$host` → `$wwwhost`（301），即 `token-usage.cc` → `www.token-usage.cc`。
  **www 是规范域**：`src/lib/seo.ts` 的 `SITE_URL`、canonical / OG / sitemap / robots /
  JSON-LD 一律写 `https://www.token-usage.cc`，与线上实际响应对齐。`$host` / `$wwwhost`
  只在自定义域名上生效（平台分配的预览域名不受影响），且**apex 与 www 两个域名都要绑定到
  本项目**，否则 apex 请求到不了 EdgeOne，301 无从触发；反方向（www → apex）只需对调
  `source` / `destination`，并同步改 `SITE_URL`；
- **安全头**：`/*` 统一加 `Strict-Transport-Security: max-age=31536000`（不含
  `includeSubDomains`，避免影响 demo 子域）；强制 HTTP → HTTPS 跳转仍在 EdgeOne 控制台的
  域名 / HTTPS 配置里开启，仓库代码无法替代；
- **缓存头**：`/_next/static/*` 一年 `immutable`（文件名带内容哈希，安全）；其余资源与
  HTML 不设长缓存，重新部署即时生效。`/api/search` 是静态导出的无扩展名 JSON 文件，
  `edgeone.json` 对它显式固定 `Content-Type: application/json; charset=utf-8` 与
  `max-age=0, must-revalidate`。**2026-12-05 实测生效**：线上响应
  `Content-Type: application/json; charset=utf-8`。之前“平台不改写回源 Content-Type”的
  结论是错的，那次测量落在冻结的旧产物上（配置从未上线，见下文 Node 版本事故）。
  `headers` / `redirects` 的 `source` 是 URL 路径通配符（`*` 不是文件 glob）；
- 本项目一律走 Git 连接构建；「直接上传 `out/`」没有构建步骤，安装/构建/输出目录三项
  无意义，不作为部署路径。

排障：平台构建容器以非 root 运行，**禁止用 `corepack enable`**——它要往
`/usr/local/bin` 写全局符号链接，实测报 `EACCES: permission denied, symlink
.../yarnpkg.js -> '/usr/local/bin/yarnpkg'`，安装 0.2 秒即失败。平台预装 pnpm 低于
仓库声明的 `pnpm@12.11.2`（不认识 `pnpm-workspace.yaml` 的 `trustPolicy` /
`minimumReleaseAgeExclude`，也读不动 pnpm 12 的多文档 lockfile），因此安装命令固定为
`npx --yes pnpm@12.11.2 install --frozen-lockfile`：npx 只写用户缓存、不碰全局 bin，
且显式锁定版本。升级根 `packageManager` 时需同步更新这里的版本号。

### 构建运行时 Node 版本

平台「项目设置 · Node.js 版本」的可选项（2026-12-04 实拍）：`24.18.0` / `24.11.0` /
`24.5.0` / `22.21.1` / `22.17.1` / `22.11.0` / `20.18.0` / `18.20.4` / `16.20.2` /
`14.21.3`。`edgeone.json` 的 `nodeVersion` 必须**落在这一列表里**，写列表外的版本会让
构建在切换阶段直接失败（`Switching error: Failed to switch to Node.js X`），根本走不到
安装 / 构建步骤。

现固定 `24.18.0`：与 `.github/workflows/ci.yml` 和本机同为大版本 24，门禁与生产跑同一
运行时。Node ≥ 22.12 默认开启 `require(esm)`，故**不需要**
`NODE_OPTIONS=--experimental-require-module`；而 `magic-string` 只发布 ESM
（`dist/index.mjs`，无 CJS 入口）、`@tailwindcss/node` 以 CJS `require()` 加载它，正好
依赖这个默认值。若回退到列表里的 `22.11.0`，必须把
`NODE_OPTIONS=--experimental-require-module` 加回 `buildCommand`，否则 Turbopack 在
`globals.css` 上报 `ERR_REQUIRE_ESM`——**版本与 flag 是一对，删一个就崩**。

**踩过的坑**：D4 把 `nodeVersion` 写成 `22.19.0`（不在预装列表）并去掉 flag，构建在切换
阶段就失败；当时 `deploy-landing.yml` 只把 main 镜像到 `landing-release`、从不校验平台的
构建结果，于是每次部署都失败而 CI 一路 green，线上静默冻结在 `830729a` 两天。现在 workflow
会等待并校验线上 SHA 标记，这类静默冻结会直接变红；改 `nodeVersion` 后仍应同时查看 workflow
与 EdgeOne 部署记录，定位具体失败阶段。

### 域名与备案

- 域名 `token-usage.cc` 与 `www.token-usage.cc` 均绑定到 EdgeOne，**www 为规范域**（apex
  由 `edgeone.json` 301 到 www）；
- 备案：域名已备案（粤ICP备2023007649号-5、粤公网安备44030002019701号），页脚右下角展示
  两枚备案号并分别链接工信部与公安查询页；文案在 `src/lib/copy.ts` 的 `footer.beian`
  （`icp` / `police`，空串隐藏对应条目，公安号数字自动拼进 `beian.mps.gov.cn` 查询链接）。

**对外口径仍为 Vercel**：落地页上的 Deploy to Vercel 按钮与部署指南面向的是
**自部署用户**（部署 `apps/web` 仪表盘），与本站的托管选择无关，保持不变；
本站实际托管在 EdgeOne 属运营细节，不在对外文案中提及。

## 素材说明

- `public/fonts/maple-mono-cn-regular.woff2`：与 apps/web 同一份字体子集
  （OFL-1.1，见 globals.css 头注）。
- `public/share-cards/*.webp`、`public/dashboard/*.webp`：由 apps/web 的 Canvas 分享卡引擎
  与真实实例截图导出（四风格：特刊/小票/霓虹/唱片），非操作者真实数据；发布前统一转
  WebP（quality 82），`images.unoptimized` 下没有再压缩的环节，源图不要改回 PNG。
- `public/video/token-usage-promo.mp4`：产品宣传片（1920×1080、58.8s、H.264/AAC，约 4.7MB；
  原片按 CRF 24 重编码，兼顾画质与体积）。首页宣传片卡只在点击后挂载 `<video preload="none">`，
  首屏不加载该文件；README 里内嵌的同一条片子是 GitHub user-attachments 副本，换片时两处一起换。
- `public/video/token-usage-promo.zh-CN.vtt`：宣传片中文 WebVTT 字幕，随 `<track default kind="captions">`
  挂载；换片或改旁白时必须同步更新时间轴与文案。
- `public/video/token-usage-promo-cover.webp`：宣传片封面（1920×1080，WebP quality 80，约 68KB），
  由 `.video-work/token-usage-film/covers/cover-16x9.png` 压缩，供首页视频卡使用。
- `public/brand-logos/`、`public/achievement-art/`：从 `assets/brand-logos/` 与 apps/web public
  选用的子集，更新时从唯一源同步。
- `public/beian/icp.png` / `public/beian/police.png`：页脚备案图标（14px 展示），
  取自操作者站点通用素材；换号时只改 `src/lib/copy.ts` 的 `footer.beian` 文案。
