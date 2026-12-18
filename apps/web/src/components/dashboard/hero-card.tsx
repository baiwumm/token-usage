"use client";

// Hero card for the range's total tokens (docs/ui-spec.md 仪表盘): big centered
// count, absorbed KPI metrics (billable / conversations / active days),
// approximate cost with an unpriced-models note plus the all-time cost, the
// range window, a source-share stacked bar and one share chip per source.

import type { DashboardCopy } from "@/lib/copy/dashboard";
import type {
  AccountSummary,
  DashboardTotals,
  ModelBreakdownSource,
  SeriesPoint,
} from "@/lib/dashboard/api";

import { CircleInfo, Layers } from "@gravity-ui/icons";
import { Button, Card, Tooltip, Typography, cn } from "@heroui/react";
import { useMemo, useState } from "react";

import { canonicalSourceRows, mergeModelsAcrossSources } from "./aggregate";
import { ModelListModal } from "./model-list-dialog";

import { seriesColor } from "@/components/mini-charts";
import { SourceIcon } from "@/components/source-icon";
import { FlowNumber } from "@/components/flow-number";
import { formatMessage } from "@/lib/copy/message";
import { useFormat } from "@/lib/format/format";

export function TotalTokensHero({
  allTime,
  summary,
  breakdown,
  copy,
  locale,
  fromDay,
  toDay,
  peakDay,
  previousSummary,
  budgetExceeded,
}: {
  allTime: DashboardTotals | null;
  summary: AccountSummary;
  breakdown: ModelBreakdownSource[];
  copy: DashboardCopy;
  locale: "zh" | "en";
  fromDay: string;
  toDay: string;
  /** Highest-usage day of the window (client-side read from the daily series). */
  peakDay: SeriesPoint | null;
  previousSummary: AccountSummary | null;
  /** Monthly budget from settings is crossed — the cost line turns danger. */
  budgetExceeded?: boolean;
}) {
  const { formatTokens, formatCost, formatPercent, formatDate, formatNumber } =
    useFormat();

  const sources = useMemo(() => canonicalSourceRows(breakdown), [breakdown]);
  // Clicking a source share chip opens its model breakdown (juejin-style
  // distribution modal, shared with the detail table's model count column).
  const [openSourceId, setOpenSourceId] = useState<string | null>(null);
  // "all" opens the merged cross-source model ranking; any other id opens
  // that canonical source's own models. Sorting lives in ModelListModal.
  const openSource =
    openSourceId == null || openSourceId === "all"
      ? null
      : (sources.find((source) => source.id === openSourceId) ?? null);
  const modalRows = useMemo(() => {
    if (openSourceId === "all") {
      // Merged cross-source ranking: one row per model name.
      return mergeModelsAcrossSources(breakdown).map((row) => ({
        model: row.model,
        tokens: row.totals.total_tokens,
        cost: row.totals.total_cost_usd,
        credits: row.totals.credits,
        source: row.sources[0],
      }));
    }

    return (openSource?.models ?? []).map((model) => ({
      model: model.model,
      tokens: model.totals.total_tokens,
      cost: Number(model.totals.total_cost_usd),
      credits: model.totals.credits,
      source: openSource?.id,
    }));
  }, [breakdown, openSource, openSourceId]);
  const modalTitle =
    openSourceId === "all" ? copy.cards.heroAll : (openSource?.label ?? "");
  const totalTokens = summary.totals.total_tokens;
  const tokenDelta =
    previousSummary && previousSummary.totals.total_tokens > 0
      ? (totalTokens - previousSummary.totals.total_tokens) /
        previousSummary.totals.total_tokens
      : null;
  const costDelta =
    previousSummary && Number(previousSummary.totals.total_cost_usd) > 0
      ? (Number(summary.totals.total_cost_usd) -
          Number(previousSummary.totals.total_cost_usd)) /
        Number(previousSummary.totals.total_cost_usd)
      : null;
  const deltaText = (delta: number | null) =>
    delta == null
      ? null
      : `${delta > 0 ? "+" : delta < 0 ? "-" : ""}${formatPercent(Math.abs(delta))}`;
  const hasUnpriced = sources.some((source) =>
    source.models.some((model) => model.pricing.status === "unpriced"),
  );
  const totalModels = sources.reduce(
    (sum, source) => sum + source.models.length,
    0,
  );

  return (
    <Card className="p-6">
      <Card.Content className="flex flex-col items-center gap-3">
        <Typography color="muted" type="body-xs">
          {copy.cards.totalTokens}
        </Typography>
        <Typography className="tabular-nums text-5xl" type="h1" weight="bold">
          <FlowNumber text={formatTokens(totalTokens)} />
          {tokenDelta != null ? (
            <span
              className={
                tokenDelta >= 0
                  ? "ms-2 align-middle text-xs text-success"
                  : "ms-2 align-middle text-xs text-danger"
              }
              title={copy.popDelta}
            >
              {deltaText(tokenDelta)}
            </span>
          ) : null}
        </Typography>
        {/* Absorbed KPI tiles: billable tokens / conversations / active days
            ride under the headline so the top area stays three cards total. */}
        <div className="text-muted flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-xs">
          <span className="flex items-center gap-1.5">
            {copy.cards.billableTokens}
            <FlowNumber
              className="text-foreground font-medium tabular-nums"
              text={formatTokens(summary.totals.billable_total_tokens)}
            />
          </span>
          <span className="flex items-center gap-1.5">
            {copy.cards.conversations}
            <FlowNumber
              className="text-foreground font-medium tabular-nums"
              text={formatNumber(summary.totals.conversation_count)}
            />
          </span>
          <span className="flex items-center gap-1.5">
            {copy.cards.activeDays}
            <FlowNumber
              className="text-foreground font-medium tabular-nums"
              text={formatNumber(summary.days)}
            />
          </span>
          <span className="flex items-center gap-1.5">
            {copy.cards.avgPerActiveDay}
            <FlowNumber
              className="text-foreground font-medium tabular-nums"
              text={formatTokens(
                summary.rolling.last_30d.avg_per_active_day ?? 0,
              )}
            />
          </span>
          {peakDay && peakDay.day ? (
            <span className="flex items-center gap-1.5">
              {copy.cards.peakDay}
              <FlowNumber
                className="text-foreground font-medium tabular-nums"
                text={formatTokens(peakDay.total_tokens)}
              />
              <span className="text-muted tabular-nums">
                {formatDate(`${peakDay.day}T12:00:00Z`, {
                  month: "short",
                  day: "numeric",
                  timeZone: "UTC",
                })}
              </span>
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          <Typography
            className={cn(
              "tabular-nums",
              budgetExceeded ? "text-danger" : "text-success",
            )}
            type="body-sm"
          >
            {hasUnpriced ? "≥ " : ""}
            <FlowNumber text={formatCost(summary.totals.total_cost_usd)} />
            {costDelta != null ? (
              <span
                className={
                  costDelta >= 0
                    ? "ms-1 text-xs text-success"
                    : "ms-1 text-xs text-danger"
                }
                title={copy.popDelta}
              >
                {deltaText(costDelta)}
              </span>
            ) : null}
          </Typography>
          <Tooltip delay={0}>
            <Button
              aria-label={copy.cards.heroCostNote}
              className="size-5 p-0"
              size="sm"
              variant="ghost"
            >
              <CircleInfo aria-hidden="true" className="text-muted size-3.5" />
            </Button>
            <Tooltip.Content showArrow placement="bottom">
              <Tooltip.Arrow />
              {copy.cards.heroCostNote}
            </Tooltip.Content>
          </Tooltip>
          {allTime ? (
            <Typography className="text-muted tabular-nums" type="body-xs">
              · {copy.cards.allTimeSuffix}{" "}
              <FlowNumber text={formatCost(allTime.total_cost_usd)} />
            </Typography>
          ) : null}
        </div>
        {hasUnpriced ? (
          <Typography color="muted" type="body-xs">
            {copy.cards.heroCostApprox}
          </Typography>
        ) : (
          <Typography color="muted" type="body-xs">
            {copy.cards.heroCostNote}
          </Typography>
        )}
        <Typography color="muted" type="body-xs">
          {/* Day keys are logical dates already bucketed in the selected tz;
              render them in UTC so an east-of-UTC browser never shows +1 day. */}
          {formatDate(`${fromDay}T12:00:00Z`, {
            dateStyle: "medium",
            timeZone: "UTC",
          })}{" "}
          —{" "}
          {formatDate(`${toDay}T12:00:00Z`, {
            dateStyle: "medium",
            timeZone: "UTC",
          })}
        </Typography>

        {sources.length > 0 ? (
          <div className="flex w-full flex-col gap-2.5">
            <div className="flex w-full items-center justify-between gap-2">
              <Typography color="muted" type="body-xs">
                {copy.cards.heroSourcesTitle}
              </Typography>
              <Typography color="muted" type="body-xs">
                {formatMessage(copy.cards.heroSourcesCount, locale, {
                  count: sources.length,
                })}
              </Typography>
            </div>
            <div
              aria-hidden="true"
              className="bg-default flex h-2.5 w-full overflow-hidden rounded-full"
            >
              {sources.map((source, index) => (
                <div
                  key={source.id}
                  style={{
                    background: seriesColor(index),
                    width: `${
                      totalTokens > 0
                        ? (source.totalTokens / totalTokens) * 100
                        : 0
                    }%`,
                  }}
                />
              ))}
            </div>
            <div className="grid w-full grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
              <button
                aria-label={copy.cards.heroAll}
                className="border-accent/35 bg-surface hover:bg-accent-soft/60 flex cursor-pointer flex-col gap-2 rounded-xl border p-3.5 text-start transition-colors"
                type="button"
                onClick={() => setOpenSourceId("all")}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="bg-accent-soft text-accent-soft-foreground ring-accent/20 flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg ring-1">
                    <Layers aria-hidden="true" className="size-4" />
                  </span>
                  <span className="truncate text-sm font-medium">
                    {copy.cards.heroAll}
                  </span>
                </span>
                <span className="flex items-baseline justify-between gap-2">
                  <span className="tabular-nums text-[22px] leading-7 font-bold whitespace-nowrap">
                    {formatPercent(totalTokens > 0 ? 1 : 0)}
                  </span>
                  <span className="text-muted min-w-0 truncate text-xs">
                    {formatMessage(copy.cards.heroModelsCount, locale, {
                      count: totalModels,
                    })}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="bg-default flex h-1 w-full overflow-hidden rounded-full"
                >
                  <span className="bg-accent block h-full w-full rounded-full opacity-80" />
                </span>
              </button>
              {sources.map((source, index) => {
                const share =
                  totalTokens > 0 ? source.totalTokens / totalTokens : 0;

                return (
                  <button
                    key={source.id}
                    aria-label={source.label}
                    className={cn(
                      "border-border/60 hover:border-accent/40 hover:bg-default/50 bg-surface flex cursor-pointer flex-col gap-2 rounded-xl border p-3.5 text-start transition-colors",
                      share === 0 && "opacity-60",
                    )}
                    type="button"
                    onClick={() => setOpenSourceId(source.id)}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg">
                        <SourceIcon label={source.id} size={28} />
                      </span>
                      <span
                        className="text-foreground truncate text-sm font-medium"
                        title={source.label}
                      >
                        {source.label}
                      </span>
                    </span>
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="tabular-nums text-[22px] leading-7 font-bold whitespace-nowrap">
                        {formatPercent(share)}
                      </span>
                      <span className="text-muted min-w-0 truncate text-xs">
                        {formatMessage(copy.cards.heroModelsCount, locale, {
                          count: source.models.length,
                        })}
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="bg-default flex h-1 w-full overflow-hidden rounded-full"
                    >
                      <span
                        className="block h-full rounded-full opacity-80"
                        style={{
                          background: seriesColor(index),
                          width: `${share * 100}%`,
                        }}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </Card.Content>
      <ModelListModal
        copy={copy}
        open={openSourceId != null}
        rows={modalRows}
        title={modalTitle}
        onOpenChange={(open) => {
          if (!open) setOpenSourceId(null);
        }}
      />
    </Card>
  );
}
