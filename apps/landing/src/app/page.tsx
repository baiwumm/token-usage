import cliPackage from "../../../../packages/cli/package.json";

import { BackToTop } from "@/components/landing/back-to-top";
import { DashboardPreview } from "@/components/landing/dashboard-preview";
import { Deploy } from "@/components/landing/deploy";
import { Download } from "@/components/landing/download";
import { FeatureGrid } from "@/components/landing/feature-grid";
import { Hero } from "@/components/landing/hero";
import { NavBar } from "@/components/landing/nav-bar";
import { Ownership } from "@/components/landing/ownership";
import { PromoVideo } from "@/components/landing/promo-video";
import { SiteFooter } from "@/components/landing/site-footer";
import { SourceWall } from "@/components/landing/source-wall";
import { TerminalSteps } from "@/components/landing/terminal-steps";
import { serializeJsonLd } from "@/lib/json-ld";
import { NPM_CLI_URL, REPO_URL } from "@/lib/repo-links";
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_ORGANIZATION_ID,
  SITE_URL,
} from "@/lib/seo";

// 结构化数据（SoftwareApplication）：让搜索与聚合器拿到「是什么 / 免费 /
// 哪个仓库 / 怎么装」，与页面文案同源（标题与描述都取自 lib/seo.ts）。
// 版本号直接取 CLI 包的真源，避免文案与 npm 实际发布版本漂移；站点级
// Organization / WebSite 由根布局注入，这里只按 @id 引用。
const SOFTWARE_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: SITE_NAME,
  applicationCategory: "DeveloperApplication",
  operatingSystem: "Web, Windows, macOS, Linux",
  softwareVersion: cliPackage.version,
  description: SITE_DESCRIPTION,
  url: SITE_URL,
  downloadUrl: NPM_CLI_URL,
  sameAs: [REPO_URL, NPM_CLI_URL],
  author: { "@id": SITE_ORGANIZATION_ID },
  publisher: { "@id": SITE_ORGANIZATION_ID },
  screenshot: `${SITE_URL}/dashboard/app-overview.webp`,
  license: `${REPO_URL}/blob/main/LICENSE`,
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  featureList: [
    "Multi-device pairing with per-account aggregation",
    "Dashboard, sessions, projects, achievements and yearly wrapped",
    "Windows tray companion plus a cross-platform local viewer (tokenusage start)",
    "72 capture sources with model-level cost attribution",
    "Public SVG badge and login-free public usage page",
    "Self-hosted: every instance keeps its own Supabase data",
  ],
};

// 单页十一段（2026-11-08 设计定稿，2026-12-17 追加来源墙，2026-12-21 追加下载）：
// 导航 → Hero → 下载 → 宣传片 → 三步 terminal → 仪表盘静态重绘 → 功能网格 →
// 来源墙 → 数据自主 → 自部署 → Footer。
// 页面级 metadata 不在此声明：本站单页，标题/描述/社交卡/icon 全部由
// 根布局（app/layout.tsx + app/opengraph-image.tsx）统一提供。
export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col">
      <script
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(SOFTWARE_JSON_LD) }}
        type="application/ld+json"
      />
      <NavBar />
      <main className="flex-1">
        <Hero />
        <Download />
        <PromoVideo />
        <TerminalSteps />
        <DashboardPreview />
        <FeatureGrid />
        <SourceWall />
        <Ownership />
        <Deploy />
      </main>
      <SiteFooter />
      <BackToTop />
    </div>
  );
}
