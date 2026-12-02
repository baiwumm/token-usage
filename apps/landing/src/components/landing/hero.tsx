"use client";

// Hero（设计拍板 2026-11-08）：暗底 + 真实数据。右侧一年热力图纹样用快照
// 里 364 个真实日桶等级（数据即装饰），四个计数器滚入真实数字（no-JS 由
// noscript 兜底）；双 CTA = 立即开始（站内文档快速开始 /docs/start/）+
// GitHub 仓库链接（2026-11-16 换：文档区内页已落地，第一跳直接进文档）。

import { ArrowUpRight, ChartLineArrowUp } from "@gravity-ui/icons";
import Link from "next/link";
import { buttonVariants, Typography } from "@heroui/react";

import { FlowNumber } from "./flow-number";
import { SourceLogoLoop } from "./source-logo-loop";

import { LANDING_COPY } from "@/lib/copy";
import { DEMO_URL } from "@/lib/demo-url";
import { DEPLOY_GUIDE_URL, REPO_URL } from "@/lib/repo-links";
import { formatCompactTokens, formatCost, SNAPSHOT } from "@/lib/snapshot";

export function Hero() {
  const copy = LANDING_COPY.zh;
  const { totals, meta } = SNAPSHOT;

  const counters = [
    {
      label: copy.hero.counters.tokens,
      text: formatCompactTokens(totals.tokens),
      noscript: `${formatCompactTokens(totals.tokens)} tokens`,
    },
    {
      label: copy.hero.counters.activeDays,
      text: String(totals.activeDays),
      noscript: `${totals.activeDays} 天`,
    },
    {
      label: copy.hero.counters.sources,
      text: String(meta.sourceCount),
      noscript: `${meta.sourceCount} 个`,
    },
    {
      label: copy.hero.counters.models,
      text: String(meta.modelCount),
      noscript: `${meta.modelCount} 个`,
    },
  ];

  const facts = [
    { label: copy.hero.facts.cost, value: formatCost(totals.costUsd) },
    {
      label: copy.hero.facts.streak,
      value: `${meta.longestStreakDays} 天`,
    },
    {
      label: copy.hero.facts.peak,
      value: formatCompactTokens(meta.peakDay.tokens),
    },
  ];

  return (
    <section className="relative overflow-hidden">
      {/* 暗底氛围光：accent 朱红的低占比 radial glow（login 品牌区同款手法）。 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(720px circle at 82% 30%, color-mix(in oklab, var(--accent) 13%, transparent), transparent 72%)",
        }}
      />

      <div className="relative mx-auto w-full max-w-6xl px-6 pb-16 pt-16 sm:pt-24">
        <div className="flex flex-col gap-12 lg:flex-row lg:items-center lg:gap-16">
          <div className="flex min-w-0 flex-1 flex-col gap-6">
            <Typography
              className="landing-reveal text-[11px] tracking-[0.2em] uppercase text-accent"
              type="body-xs"
              weight="semibold"
            >
              {copy.hero.eyebrow}
            </Typography>
            <Typography
              className="landing-reveal max-w-xl text-balance text-4xl leading-tight sm:text-5xl"
              style={{ animationDelay: "80ms" }}
              type="h1"
              weight="semibold"
            >
              {copy.hero.sloganMain}
            </Typography>
            <Typography
              className="landing-reveal max-w-xl text-balance"
              color="muted"
              style={{ animationDelay: "160ms" }}
              type="body-sm"
            >
              {copy.hero.sloganSub}
            </Typography>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {/* 语义链接（T3.15, audit 2026-12-01）：CTA 之前是 Button +
                  onPress 编程导航——SEO 不发现、中键/新标签页/无 JS 全废。
                  buttonVariants 保留按钮视觉，Link 回归语义锚点。 */}
              <Link
                className={`${buttonVariants({ variant: "primary" })} landing-reveal`}
                href={DEPLOY_GUIDE_URL}
                style={{ animationDelay: "240ms" }}
              >
                {copy.hero.startCta}
              </Link>
              <Link
                className={`${buttonVariants({ variant: "outline" })} landing-reveal`}
                href={DEMO_URL}
                rel="noopener noreferrer"
                style={{ animationDelay: "320ms" }}
                target="_blank"
              >
                {copy.hero.liveDemoCta}
                <ChartLineArrowUp className="size-4" />
              </Link>
              <Link
                className={`${buttonVariants({ variant: "tertiary" })} landing-reveal`}
                href={REPO_URL}
                rel="noopener noreferrer"
                style={{ animationDelay: "400ms" }}
                target="_blank"
              >
                {copy.hero.githubCta}
                <ArrowUpRight className="size-4" />
              </Link>
            </div>
          </div>

          <div className="relative flex min-w-0 flex-1 flex-col">
            <HeroMotif />
            <SourceLogoLoop />
          </div>
        </div>

        <ul
          className="landing-reveal mt-14 grid gap-6 border-y border-default/50 py-6 sm:grid-cols-2 lg:grid-cols-5"
          style={{ animationDelay: "480ms" }}
        >
          {copy.hero.highlights.map((item) => (
            <li key={item.title} className="flex min-w-0 flex-col gap-1.5">
              <Typography
                className="flex items-center gap-2"
                type="body-xs"
                weight="medium"
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ background: "var(--accent)" }}
                />
                {item.title}
              </Typography>
              <Typography color="muted" type="body-xs">
                {item.body}
              </Typography>
            </li>
          ))}
        </ul>

        <div className="mt-8">
          <div
            className="landing-reveal grid grid-cols-2 gap-8 sm:grid-cols-4"
            style={{ animationDelay: "560ms" }}
          >
            {counters.map((counter) => (
              <div key={counter.label} className="flex min-w-0 flex-col gap-1">
                <Typography color="muted" type="body-xs">
                  {counter.label}
                </Typography>
                <FlowNumber
                  className="text-3xl tabular-nums sm:text-4xl"
                  text={counter.text}
                />
                <noscript>
                  <span className="text-sm text-foreground">
                    {counter.noscript}
                  </span>
                </noscript>
              </div>
            ))}
          </div>

          <div
            className="landing-reveal mt-8 flex flex-wrap items-center gap-2.5"
            style={{ animationDelay: "640ms" }}
          >
            {facts.map((fact) => (
              <span
                key={fact.label}
                className="flex items-center gap-2 rounded-full border border-default/50 px-3 py-1.5"
              >
                <Typography color="muted" type="body-xs">
                  {fact.label}
                </Typography>
                <Typography
                  className="tabular-nums"
                  type="body-xs"
                  weight="medium"
                >
                  {fact.value}
                </Typography>
              </span>
            ))}
            <span className="ms-auto flex items-center gap-2 text-[11px] text-muted">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full"
                style={{ background: "var(--accent)" }}
              />
              {copy.hero.snapshotNote(SNAPSHOT.fetchedAt)}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

// 真实的一年：364 个日桶等级来自快照（近 52 周），横排 52 列 × 7 行，
// 两端 mask 渐隐。等级 0 用 default 弱化，其余走 accent 派生热力阶。
function HeroMotif() {
  const cells = SNAPSHOT.heatmap.cells;

  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-52 gap-0.75 mask-[linear-gradient(to_right,transparent,black_10%,black_90%,transparent)]"
    >
      {cells.map(([day, , level], index) => (
        <span
          key={day}
          className="landing-heat-cell aspect-square rounded-[2px]"
          style={{
            animationDelay: `${Math.min(index * 2.5, 900)}ms`,
            background:
              level === 0 ? "var(--heatmap-0)" : `var(--heatmap-${level})`,
            // 等级 0 的格子再压一层透明度，纹理才有呼吸感。
            opacity: level === 0 ? 0.55 : undefined,
          }}
        />
      ))}
    </div>
  );
}
