// 落地页文案字典。v1 中文单语（2026-11-08 拍板）；en 保留结构位，不接
// locale 机制——上双语时在此补全 en 对象并加选择逻辑即可。

export interface LandingCopy {
  nav: {
    liveDemo: string;
    docs: string;
  };
  hero: {
    eyebrow: string;
    sloganMain: string;
    sloganSub: string;
    highlights: Array<{ title: string; body: string }>;
    startCta: string;
    githubCta: string;
    liveDemoCta: string;
    counters: {
      tokens: string;
      activeDays: string;
      sources: string;
      models: string;
    };
    facts: {
      cost: string;
      streak: string;
      peak: string;
    };
    /** 「截至」日期由 snapshot.json 的 fetchedAt 派生（部署同步时刷新）。 */
    snapshotNote: (asOf: string) => string;
  };
  download: {
    eyebrow: string;
    title: string;
    sub: string;
    downloading: string;
    platforms: Array<{
      id: "windows" | "macos" | "linux";
      name: string;
      body: string;
      meta: string;
      cta: string;
    }>;
    cliNote: string;
    cliCommand: string;
  };
  promo: {
    title: string;
    play: string;
    note: string;
  };
  terminal: {
    eyebrow: string;
    title: string;
    sub: string;
    note: string;
  };
  preview: {
    eyebrow: string;
    title: string;
    sub: string;
    totalLabel: string;
    periodLabel: string;
    kpiLabels: {
      cost: string;
      activeDays: string;
      sources: string;
      models: string;
    };
    trendTitle: string;
    heatmapTitle: string;
    shotsTitle: string;
    shotsNote: string;
    shotsPause: string;
    shotsPlay: string;
    shotsReducedMotion: string;
    /** 与组件内 SHOTS 文件顺序一一对应。 */
    shots: string[];
  };
  features: {
    eyebrow: string;
    title: string;
    sub: string;
    items: Array<{ title: string; body: string }>;
    shareCardsTitle: string;
    shareCardsSub: string;
    zoomHint: string;
    closePreview: string;
  };
  sources: {
    eyebrow: string;
    title: string;
    sub: string;
    docsCta: string;
  };
  ownership: {
    eyebrow: string;
    title: string;
    statement: string;
    points: Array<{ title: string; body: string }>;
  };
  deploy: {
    eyebrow: string;
    title: string;
    sub: string;
    steps: Array<{ title: string; body: string }>;
    guideCta: string;
  };
  footer: {
    badgeTitle: string;
    badgeSub: string;
    columns: Array<{
      title: string;
      links: Array<{ label: string; href: string }>;
    }>;
    attribution: string;
    /** 备案信息：展示在页脚右下角；空串隐藏对应条目。 */
    beian: {
      /** 工信部 ICP 备案号，链接固定指向 beian.miit.gov.cn。 */
      icp: string;
      /** 公安网安备号，链接由其中数字自动生成。 */
      police: string;
    };
    rights: string;
  };
}

export const LANDING_COPY: Record<"zh" | "en", LandingCopy> = {
  zh: {
    nav: {
      liveDemo: "在线演示",
      docs: "文档",
    },
    hero: {
      eyebrow: "开源 · 自托管 · MIT",
      sloganMain: "自托管的 AI token 用量，一块仪表盘看完。",
      sloganSub:
        "AI 编码工具的用量散落在多个客户端和本机日志里，跨设备、跨模型很难看清 token 花在哪、成本怎么变化。",
      highlights: [
        {
          title: "自部署，数据自主",
          body: "用量与成本只上报到你自己的 Supabase。",
        },
        {
          title: "多设备，一个账号",
          body: "跨机器汇总用量，也可以按设备下钻。",
        },
        {
          title: "无需改造现有工具",
          body: "直接读取本地日志，不接代理、不接 SDK。",
        },
        {
          title: "只采集用量元数据",
          body: "提示词、回复和会话标题不出本机。",
        },
        {
          title: "成本看得更清",
          body: "按来源、模型、项目和会话拆解。",
        },
      ],
      startCta: "立即开始",
      githubCta: "GitHub",
      liveDemoCta: "在线演示",
      counters: {
        tokens: "累计 Tokens",
        activeDays: "活跃天数",
        sources: "采集来源",
        models: "模型数",
      },
      facts: {
        cost: "总成本",
        streak: "最长连续",
        peak: "单日峰值",
      },
      snapshotNote: (asOf) =>
        `数据快照 · 截至 ${asOf} · 来自真实自部署实例的公开数据`,
    },
    download: {
      eyebrow: "下载",
      title: "选一个平台，马上用起来",
      sub: "Windows 托盘桌面端，加上全平台通用的 CLI 本地查看器。",
      downloading: "正在下载…",
      platforms: [
        {
          id: "windows",
          name: "Windows 桌面端",
          body: "系统托盘常驻，实时查看本机用量、采集状态，一键 sync / 暂停 / 恢复。",
          meta: "Windows · x64 · NSIS 安装包",
          cta: "下载安装包",
        },
        {
          id: "macos",
          name: "macOS",
          body: "通过 CLI 本地查看器使用同一份监控 UI（tokenusage start），按需前台运行。",
          meta: "桌面端暂未提供 · 使用 CLI 本地查看器",
          cta: "查看 CLI 文档",
        },
        {
          id: "linux",
          name: "Linux",
          body: "通过 CLI 本地查看器使用同一份监控 UI（tokenusage start），按需前台运行。",
          meta: "桌面端暂未提供 · 使用 CLI 本地查看器",
          cta: "查看 CLI 文档",
        },
      ],
      cliNote: "全平台 CLI 通过 npm 安装：",
      cliCommand: "npm i -g tokenusage-cli",
    },
    promo: {
      title: "58 秒看完 Token Usage",
      play: "播放宣传片",
      note: "从本地采集到仪表盘、成就墙与公开徽章。",
    },
    terminal: {
      eyebrow: "01 / 接入",
      title: "三步接入",
      sub: "npm 安装采集端，配对一次，每小时自动采集。",
      note: "init 注册的计划任务每小时自动采集一次；对本地 AI 工具日志只读，不改动任何文件。",
    },
    preview: {
      eyebrow: "02 / 仪表盘",
      title: "从总量到单日，逐层下钻",
      sub: "KPI、来源构成、趋势与热力图——以下为真实实例数据的静态重绘。",
      totalLabel: "总 Tokens",
      periodLabel: "全部时间",
      kpiLabels: {
        cost: "总成本",
        activeDays: "活跃天数",
        sources: "采集来源",
        models: "模型数",
      },
      trendTitle: "近 30 天趋势",
      heatmapTitle: "近一年活跃热力图",
      shotsTitle: "后台实拍",
      shotsNote: "真实实例截图 · 深色主题，与本页同一抹朱红",
      shotsPause: "暂停自动轮播",
      shotsPlay: "播放自动轮播",
      shotsReducedMotion: "系统已启用减少动态效果，自动轮播已关闭",
      shots: [
        "仪表盘总览 —— 总量、来源构成与模型占比",
        "用量趋势 —— 按日/按月切换、构成拆分与成本分析",
        "成就墙 —— 20 条成就 × 5 档段位，读时计算",
        "年度回顾 —— 全年聚合、月度趋势与年度成就",
      ],
    },
    features: {
      eyebrow: "03 / 功能",
      title: "功能一览",
      sub: "仪表盘、明细、成就、徽章——自托管实例的完整功能面。",
      items: [
        {
          title: "多设备配对",
          body: "桌面 / 笔记本各自独立配对、独立吊销，用量按账户聚合、按设备下钻。",
        },
        {
          title: "桌面端与本地查看器",
          body: "Windows 托盘伴生工具与跨平台 tokenusage start 共用监控 UI；项目按 basename 归因，会话与成本可下钻。",
        },
        {
          title: "Sessions 会话明细",
          body: "会话级明细可排序筛选，按当前条件导出 CSV。",
        },
        {
          title: "四风格分享卡",
          body: "特刊 / 小票 / 霓虹 / 唱片四种版式，Canvas 直出 PNG，复制即分享。",
        },
        {
          title: "成就墙",
          body: "20 条成就 × 5 档段位（铜银金钻王者），账号级、只升不降。",
        },
        {
          title: "公开徽章与公开页",
          body: "SVG 徽章可嵌 README，/u/ 公开用量页令牌即凭证，无需登录。",
        },
        {
          title: "年度回顾",
          body: "wrapped 页回看一年的用量、模型与成就。",
        },
        {
          title: "来源与模型双维度",
          body: "73 个采集来源（Claude Code / Codex / Cursor / ZCode / Qwen / Amp / Warp / StepCode…），模型级成本归因。",
        },
        {
          title: "credits 独立维度",
          body: "订阅积分作为独立维度展示，不混入 token 与成本口径。",
        },
      ],
      shareCardsTitle: "分享卡 · 四种版式",
      shareCardsSub:
        "同一份数据，四种气质——由 Canvas 手绘引擎直出，点击卡片放大预览。",
      zoomHint: "放大预览",
      closePreview: "关闭预览",
    },
    sources: {
      eyebrow: "04 / 来源",
      title: "覆盖 73 个采集来源",
      sub: "本地日志、SQLite 与账户级 API 全覆盖；按工具品牌合并展示 70 项，持续覆盖主流 AI 编码工具。",
      docsCta: "查看来源覆盖文档",
    },
    ownership: {
      eyebrow: "05 / 数据自主",
      title: "数据在你手里",
      statement: "采集端只向配对实例上报，跨实例零共享。",
      points: [
        {
          title: "本地采集",
          body: "采集端解析本地 AI 工具日志，只读不改动，离线时先入队、联网后补传。",
        },
        {
          title: "独立上报",
          body: "每个部署实例绑定自己的 Supabase 项目，采集端只向配对实例上报。",
        },
        {
          title: "完全自主",
          body: "token_* 表对匿名角色零 policy，浏览器端零数据库直连，数据面全部走服务端。",
        },
      ],
    },
    deploy: {
      eyebrow: "06 / 自部署",
      title: "五分钟自部署",
      sub: "Supabase 建库 + Vercel 部署 + CLI 配对，从零跑通完整闭环。",
      steps: [
        {
          title: "创建 Supabase 项目",
          body: "跑迁移建 token_* 表（RLS 全拒），配置 Auth 与站点 URL。",
        },
        {
          title: "部署到 Vercel",
          body: "一键 Deploy 按钮 + 4 个环境变量，框架自动识别。",
        },
        {
          title: "配对采集端",
          body: "tokenusage init / device-login / sync，浏览器批准配对码即完成。",
        },
      ],
      guideCta: "阅读部署指南",
    },
    footer: {
      badgeTitle: "实时公开徽章",
      badgeSub: "作者实例的真实用量，由本项目的公开徽章端点渲染",
      columns: [
        {
          title: "产品",
          links: [
            { label: "功能一览", href: "#features" },
            { label: "自部署", href: "#deploy" },
            // Sentinel: replaced with the README-derived public page URL
            // at render time (the demo lives on the operator's instance).
            { label: "公开页演示", href: "#public-page" },
            { label: "在线演示", href: "#live-demo" },
          ],
        },
        {
          title: "文档",
          // 页脚只保留 4 个主要入口；其余页面由 /docs 索引与侧边栏覆盖。
          links: [
            { label: "快速开始", href: "/docs/start/" },
            { label: "CLI 采集端", href: "/docs/cli/" },
            { label: "来源覆盖", href: "/docs/sources/" },
            { label: "公开徽章", href: "/docs/badge/" },
          ],
        },
        {
          title: "资源",
          links: [
            { label: "GitHub", href: "https://github.com/baiwumm/token-usage" },
            {
              label: "npm",
              href: "https://www.npmjs.com/package/tokenusage-cli",
            },
            // Sentinel hrefs resolved to the repo LICENSE files at render
            // time (AGENTS 规则 10：署名只指向这两份文件).
            { label: "LICENSE", href: "#license" },
            { label: "THIRD_PARTY_NOTICES", href: "#third-party" },
          ],
        },
      ],
      attribution: "代码来源与第三方许可见 LICENSE 与 THIRD_PARTY_NOTICES。",
      beian: {
        icp: "粤ICP备2023007649号-5",
        police: "粤公网安备44030002019701号",
      },
      rights: "© 2026 Token Usage · token-usage.cc",
    },
  },
  en: {
    nav: {
      liveDemo: "Live demo",
      docs: "Docs",
    },
    hero: {
      eyebrow: "Open source · Self-hosted · MIT",
      sloganMain: "Self-hosted AI token usage, one dashboard.",
      sloganSub:
        "AI coding tool usage is scattered across clients and local logs, making tokens and costs hard to reconcile across devices and models.",
      highlights: [
        {
          title: "Self-hosted, your data",
          body: "Usage and costs are reported only to your own Supabase.",
        },
        {
          title: "Many devices, one account",
          body: "Aggregate every machine, then drill down by device.",
        },
        {
          title: "No changes to your tools",
          body: "Read local logs directly, without a proxy or SDK.",
        },
        {
          title: "Usage metadata only",
          body: "Prompts, replies and session titles stay on your machine.",
        },
        {
          title: "Clearer costs",
          body: "Break usage down by source, model, project and session.",
        },
      ],
      startCta: "Get started",
      githubCta: "GitHub",
      liveDemoCta: "Live demo",
      counters: {
        tokens: "Total tokens",
        activeDays: "Active days",
        sources: "Capture sources",
        models: "Models",
      },
      facts: {
        cost: "Total cost",
        streak: "Longest streak",
        peak: "Peak day",
      },
      snapshotNote: (asOf) =>
        `Data snapshot · as of ${asOf} · from a real self-hosted instance`,
    },
    download: {
      eyebrow: "Download",
      title: "Pick your platform and get started",
      sub: "The Windows tray companion, plus a cross-platform CLI local viewer.",
      downloading: "Downloading…",
      platforms: [
        {
          id: "windows",
          name: "Windows desktop",
          body: "Lives in the system tray: local usage, capture health and one-click sync / pause / resume.",
          meta: "Windows · x64 · NSIS installer",
          cta: "Download installer",
        },
        {
          id: "macos",
          name: "macOS",
          body: "Use the CLI local viewer for the same monitor UI (tokenusage start), running on demand.",
          meta: "No desktop build yet · use the CLI local viewer",
          cta: "Read CLI docs",
        },
        {
          id: "linux",
          name: "Linux",
          body: "Use the CLI local viewer for the same monitor UI (tokenusage start), running on demand.",
          meta: "No desktop build yet · use the CLI local viewer",
          cta: "Read CLI docs",
        },
      ],
      cliNote: "Install the cross-platform CLI via npm:",
      cliCommand: "npm i -g tokenusage-cli",
    },
    promo: {
      title: "See Token Usage in 58 seconds",
      play: "Play the promo",
      note: "From local capture to the dashboard, achievements and the public badge.",
    },
    terminal: {
      eyebrow: "01 / Setup",
      title: "Three steps in",
      sub: "Install the collector, pair once, harvest hourly.",
      note: "init registers an hourly scheduled task; local AI tool logs are read-only.",
    },
    preview: {
      eyebrow: "02 / Dashboard",
      title: "From totals down to a single day",
      sub: "KPIs, source mix, trends and heatmap — static redraw of real instance data.",
      totalLabel: "Total tokens",
      periodLabel: "All time",
      kpiLabels: {
        cost: "Total cost",
        activeDays: "Active days",
        sources: "Sources",
        models: "Models",
      },
      trendTitle: "Last 30 days",
      heatmapTitle: "Year activity heatmap",
      shotsTitle: "Inside the app",
      shotsNote:
        "Real instance screenshots · dark theme, the same vermillion as this page",
      shotsPause: "Pause automatic rotation",
      shotsPlay: "Resume automatic rotation",
      shotsReducedMotion:
        "Reduced motion is enabled, so automatic rotation is off",
      shots: [
        "Dashboard overview — totals, source mix and model shares",
        "Usage trends — daily/monthly, composition breakdown, cost analysis",
        "Achievement wall — 20 achievements × 5 tiers, computed at read time",
        "Yearly wrapped — annual aggregates, monthly trend and year achievements",
      ],
    },
    features: {
      eyebrow: "03 / Features",
      title: "Everything in the box",
      sub: "Dashboard, sessions, achievements, badges — the full self-hosted surface.",
      items: [
        {
          title: "Multi-device pairing",
          body: "Each collector pairs and revokes independently; usage aggregates per account, drills down per device.",
        },
        {
          title: "Desktop & local viewer",
          body: "The Windows tray companion and cross-platform tokenusage start share one monitor UI, with project attribution and session/cost drill-downs.",
        },
        {
          title: "Session details",
          body: "Sortable session-level records with CSV export of the current filter.",
        },
        {
          title: "Four share-card styles",
          body: "Broadsheet / receipt / neon / vinyl — Canvas-drawn PNGs, copy and share.",
        },
        {
          title: "Achievement wall",
          body: "20 achievements × 5 tiers, account-level, never regress.",
        },
        {
          title: "Public badge & page",
          body: "SVG badge for your README; the /u/ public page unlocks with the token alone.",
        },
        {
          title: "Yearly wrapped",
          body: "Revisit a year of usage, models and achievements.",
        },
        {
          title: "Sources & models",
          body: "72 capture sources (Claude Code / Codex / Cursor / ZCode / Qwen / Amp / Warp / StepCode…) with model-level cost attribution.",
        },
        {
          title: "Credits as a dimension",
          body: "Subscription credits shown as their own dimension, never mixed into tokens or cost.",
        },
      ],
      shareCardsTitle: "Share cards · four styles",
      shareCardsSub:
        "One dataset, four temperaments — drawn by the Canvas engine. Click a card to zoom in.",
      zoomHint: "Zoom in",
      closePreview: "Close preview",
    },
    sources: {
      eyebrow: "04 / Sources",
      title: "72 capture sources, covered",
      sub: "Local logs, SQLite and account-level APIs; 69 brands after merging tool aliases.",
      docsCta: "Browse source coverage",
    },
    ownership: {
      eyebrow: "05 / Data ownership",
      title: "Your data stays yours",
      statement:
        "Collectors report only to their paired instance; zero cross-instance sharing.",
      points: [
        {
          title: "Captured locally",
          body: "Parses local AI tool logs read-only; queues offline, uploads when back online.",
        },
        {
          title: "Paired reporting",
          body: "Each deployment binds its own Supabase project; collectors talk only to their pair.",
        },
        {
          title: "Fully yours",
          body: "token_* tables grant nothing to anon roles; the browser never touches the database.",
        },
      ],
    },
    deploy: {
      eyebrow: "06 / Self-host",
      title: "Self-host in five minutes",
      sub: "Supabase schema + Vercel deploy + CLI pairing — a full loop from zero.",
      steps: [
        {
          title: "Create the Supabase project",
          body: "Run migrations for the token_* tables (RLS fully denied), configure Auth and the site URL.",
        },
        {
          title: "Deploy to Vercel",
          body: "One-click Deploy button + 4 environment variables; the framework is auto-detected.",
        },
        {
          title: "Pair the collector",
          body: "tokenusage init / device-login / sync; approve the pairing code in the browser.",
        },
      ],
      guideCta: "Read the deploy guide",
    },
    footer: {
      badgeTitle: "Live public badge",
      badgeSub:
        "Real usage of the author's instance, rendered by the badge endpoint",
      columns: [
        {
          title: "Product",
          links: [
            { label: "Features", href: "#features" },
            { label: "Self-host", href: "#deploy" },
            // Sentinel for the README-derived public page URL.
            { label: "Public page demo", href: "#public-page" },
            { label: "Live demo", href: "#live-demo" },
          ],
        },
        {
          title: "Docs",
          // Four primary entries; the /docs index and sidebar cover the rest.
          links: [
            { label: "Quick start", href: "/docs/start/" },
            { label: "Collector CLI", href: "/docs/cli/" },
            { label: "Source coverage", href: "/docs/sources/" },
            { label: "Public badge", href: "/docs/badge/" },
          ],
        },
        {
          title: "Resources",
          links: [
            { label: "GitHub", href: "https://github.com/baiwumm/token-usage" },
            {
              label: "npm",
              href: "https://www.npmjs.com/package/tokenusage-cli",
            },
            // Sentinel hrefs resolved to the repo LICENSE files at render time.
            { label: "LICENSE", href: "#license" },
            { label: "THIRD_PARTY_NOTICES", href: "#third-party" },
          ],
        },
      ],
      attribution:
        "Code provenance and third-party notices live in LICENSE and THIRD_PARTY_NOTICES.",
      beian: {
        icp: "",
        police: "",
      },
      rights: "© 2026 Token Usage · token-usage.cc",
    },
  },
};
