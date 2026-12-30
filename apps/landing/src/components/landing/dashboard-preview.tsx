"use client";

// 仪表盘静态重绘（设计定稿 03 段）：真实快照数据的纯展示卡——头卡
// （大数字 + KPI 条 + 来源堆叠色条）+ 近 30 天趋势（手绘 SVG 柱）+
// 近一年热力图缩样。装饰性重绘不引 recharts（已批准的例外）。
// 2026-11-08 增补：重绘卡下方加「后台实拍」轮播（操作者指令——真实实例
// 截图，深色 + netflix 主题色与本页朱红同调，侧栏邮箱区域已打码）。

import { useEffect, useState } from "react";
import { PauseFill, PlayFill } from "@gravity-ui/icons";
import { Button, Tooltip, Typography } from "@heroui/react";

import { FlowNumber } from "./flow-number";
import { SectionHeader } from "./section-header";

import { LANDING_COPY } from "@/lib/copy";
import { formatCompactTokens, formatCost, SNAPSHOT } from "@/lib/snapshot";

/** seriesColor 对齐 web lib/charts/theme.ts：第 N 概念 = var(--color-chart-N)。 */
function seriesColor(index: number): string {
  return `var(--color-chart-${(index % 8) + 1})`;
}

export function DashboardPreview() {
  const copy = LANDING_COPY.zh;
  const { totals, meta, sources, series, heatmap } = SNAPSHOT;

  // 来源堆叠色条：top-5 用真实占比，剩余归"其他"（chart-8 灰）。
  const top5Share = sources.reduce((sum, s) => sum + s.share, 0);
  const segments = [
    ...sources.map((source, index) => ({
      color: seriesColor(index),
      share: source.share,
      label: source.label,
    })),
    // 只有确实存在"其他"份额时才补尾段（T3.15, audit 2026-12-01）：份额
    // 恰为 1 时 0 长度段会渲染出 0.5% 的幽灵灰块。
    ...(top5Share < 1
      ? [{ color: seriesColor(7), share: 1 - top5Share, label: "其他" }]
      : []),
  ];

  const kpis = [
    { label: copy.preview.kpiLabels.cost, value: formatCost(totals.costUsd) },
    {
      label: copy.preview.kpiLabels.activeDays,
      value: String(totals.activeDays),
    },
    { label: copy.preview.kpiLabels.sources, value: String(meta.sourceCount) },
    { label: copy.preview.kpiLabels.models, value: String(meta.modelCount) },
  ];

  return (
    <section className="border-t border-default/50">
      <div className="mx-auto w-full max-w-6xl px-6 py-20 sm:py-24">
        <SectionHeader
          eyebrow={copy.preview.eyebrow}
          sub={copy.preview.sub}
          title={copy.preview.title}
        />

        <div className="mt-10 overflow-hidden rounded-2xl border border-default/50 bg-surface-secondary">
          {/* 头卡：大号数字 + KPI 条 + 来源堆叠色条（hero-card.tsx 重绘）。 */}
          <div className="flex flex-col gap-6 border-b border-default/50 px-6 py-8 sm:px-10 sm:py-10">
            <div className="flex flex-wrap items-end justify-between gap-6">
              <div className="flex min-w-0 flex-col gap-1">
                <Typography color="muted" type="body-xs">
                  {copy.preview.totalLabel}
                </Typography>
                <FlowNumber
                  className="text-4xl tabular-nums sm:text-5xl"
                  text={formatCompactTokens(totals.tokens)}
                />
                <noscript>
                  <span className="text-base">
                    {formatCompactTokens(totals.tokens)} tokens
                  </span>
                </noscript>
              </div>
              <div className="grid grid-cols-2 gap-x-10 gap-y-3 sm:grid-cols-4">
                {kpis.map((kpi) => (
                  <div key={kpi.label} className="flex flex-col gap-0.5">
                    <Typography color="muted" type="body-xs">
                      {kpi.label}
                    </Typography>
                    <Typography
                      className="tabular-nums"
                      type="body-sm"
                      weight="medium"
                    >
                      {kpi.value}
                    </Typography>
                  </div>
                ))}
              </div>
            </div>

            <div
              aria-hidden="true"
              className="flex h-2 overflow-hidden rounded-full"
            >
              {segments.map((segment) => (
                <span
                  key={segment.label}
                  style={{
                    background: segment.color,
                    width: `${Math.max(segment.share * 100, 0.5)}%`,
                  }}
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1.5">
              {segments.map((segment) => (
                <span key={segment.label} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ background: segment.color }}
                  />
                  <Typography type="body-xs">{segment.label}</Typography>
                  <Typography
                    className="tabular-nums"
                    color="muted"
                    type="body-xs"
                  >
                    {Math.round(segment.share * 100)}%
                  </Typography>
                </span>
              ))}
            </div>
          </div>

          {/* 趋势 + 热力：单列堆叠，<sm 也不横向滚。 */}
          <div className="flex flex-col gap-8 px-6 py-8 sm:px-10 sm:py-10">
            <div className="flex flex-col gap-4">
              <Typography type="body-sm" weight="medium">
                {copy.preview.trendTitle}
              </Typography>
              <TrendBars series={series} />
            </div>
            <div className="flex flex-col gap-4">
              <Typography type="body-sm" weight="medium">
                {copy.preview.heatmapTitle}
              </Typography>
              <MiniHeatmap cells={heatmap.cells} />
            </div>
          </div>
        </div>

        {/* 后台实拍轮播（2026-11-08 操作者指令）。 */}
        <ShotsCarousel />
      </div>
    </section>
  );
}

// 近 30 天手绘 SVG 柱（快照 series）：只装饰不交互，无坐标轴文案。
function TrendBars({ series }: { series: number[] }) {
  // 空序列守卫（T3.15, audit 2026-12-01）：快照 series 允许为空，除零会把
  // 柱宽变成 Infinity、"峰值 -Infinity" 直接印在页面上。
  if (series.length === 0) {
    return (
      <div className="relative">
        <div className="text-muted flex h-28 items-center justify-center text-xs">
          暂无趋势数据
        </div>
        <Typography className="mt-1.5" color="muted" type="body-xs">
          峰值 —
        </Typography>
      </div>
    );
  }
  const max = Math.max(...series, 1);
  const barW = 100 / series.length;

  return (
    <div className="relative">
      <svg
        aria-hidden="true"
        className="h-28 w-full"
        preserveAspectRatio="none"
        role="img"
        viewBox="0 0 100 40"
      >
        {series.map((tokens, index) => {
          const h = Math.max((tokens / max) * 40, 0.6);

          return (
            <rect
              key={index}
              fill={seriesColor(0)}
              height={h}
              opacity={0.85}
              rx={0.6}
              width={barW * 0.62}
              x={index * barW}
              y={40 - h}
            />
          );
        })}
      </svg>
      <Typography className="mt-1.5" color="muted" type="body-xs">
        峰值 {formatCompactTokens(Math.max(...series))}
      </Typography>
    </div>
  );
}

// 热力图缩样：同一份 364 格（52 列 × 7 行），复用 HeroMotif 的排布手法。
function MiniHeatmap({ cells }: { cells: Array<[string, number, number]> }) {
  return (
    <div aria-hidden="true" className="grid grid-cols-52 gap-0.75">
      {cells.map(([day, , level]) => (
        <span
          key={day}
          className="aspect-square rounded-xs"
          style={{
            background:
              level === 0 ? "var(--heatmap-0)" : `var(--heatmap-${level})`,
            opacity: level === 0 ? 0.5 : undefined,
          }}
        />
      ))}
    </div>
  );
}

// 后台实拍轮播：真实实例截图（1440×900，深色 + netflix 主题色，侧栏邮箱
// 区域已打码）。四张全部预载（absolute 叠放 + opacity 过渡即交叉淡入）；
// 每 6s 自动前进，悬停/聚焦暂停，并提供暂停按钮；prefers-reduced-motion
// 时不自动轮播。
const SHOTS = [
  { file: "/dashboard/app-overview.webp", alt: "仪表盘总览截图" },
  { file: "/dashboard/app-trends.webp", alt: "用量趋势截图" },
  { file: "/dashboard/app-achievements.webp", alt: "成就墙截图" },
  { file: "/dashboard/app-wrapped.webp", alt: "年度回顾截图" },
];

const SHOT_INTERVAL_MS = 6000;

function ShotsCarousel() {
  const copy = LANDING_COPY.zh;
  const [index, setIndex] = useState(0);
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);

    update();
    query.addEventListener("change", update);

    return () => query.removeEventListener("change", update);
  }, []);

  const paused = manuallyPaused || hovered || focused || reducedMotion;

  const togglePaused = () => {
    if (paused) {
      setManuallyPaused(false);
      setHovered(false);
      setFocused(false);

      return;
    }

    setManuallyPaused(true);
  };

  useEffect(() => {
    if (paused) return;

    const timer = setInterval(() => {
      setIndex((current) => (current + 1) % SHOTS.length);
    }, SHOT_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [paused]);

  return (
    <div
      className="mt-12 flex flex-col gap-5"
      onBlurCapture={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setFocused(false);
        }
      }}
      onFocusCapture={() => setFocused(true)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <Typography type="body-sm" weight="semibold">
          {copy.preview.shotsTitle}
        </Typography>
        <Typography color="muted" type="body-xs">
          {copy.preview.shotsNote}
        </Typography>
      </div>

      {/* 16:10 容器（截图 1440×900）+ absolute 叠放：交叉淡入且不撑高。 */}
      <div className="relative aspect-16/10 overflow-hidden rounded-2xl border border-default/50 bg-surface-secondary">
        {SHOTS.map((shot, shotIndex) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={shot.file}
            alt={shot.alt}
            className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-500 ${
              shotIndex === index ? "opacity-100" : "opacity-0"
            }`}
            height={900}
            loading={shotIndex === 0 ? "eager" : "lazy"}
            src={shot.file}
            width={1440}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Typography color="muted" type="body-xs">
          {copy.preview.shots[index]}
        </Typography>
        <div className="flex items-center gap-2">
          <Tooltip delay={0}>
            <Tooltip.Trigger>
              <Button
                isIconOnly
                aria-label={
                  reducedMotion
                    ? copy.preview.shotsReducedMotion
                    : paused
                      ? copy.preview.shotsPlay
                      : copy.preview.shotsPause
                }
                isDisabled={reducedMotion}
                size="sm"
                variant="ghost"
                onPress={togglePaused}
              >
                {paused ? (
                  <PlayFill aria-hidden="true" className="size-4" />
                ) : (
                  <PauseFill aria-hidden="true" className="size-4" />
                )}
              </Button>
            </Tooltip.Trigger>
            <Tooltip.Content showArrow>
              <Tooltip.Arrow />
              {reducedMotion
                ? copy.preview.shotsReducedMotion
                : paused
                  ? copy.preview.shotsPlay
                  : copy.preview.shotsPause}
            </Tooltip.Content>
          </Tooltip>
          {SHOTS.map((shot, shotIndex) => (
            <button
              key={shot.file}
              aria-current={shotIndex === index ? "true" : undefined}
              aria-label={`切换到第 ${shotIndex + 1} 张：${shot.alt}`}
              className="flex size-6 items-center justify-center rounded-full"
              type="button"
              onClick={() => setIndex(shotIndex)}
            >
              <span
                aria-hidden="true"
                className="block size-2 rounded-full transition-colors"
                style={{
                  background:
                    shotIndex === index ? "var(--accent)" : "var(--default)",
                }}
              />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
