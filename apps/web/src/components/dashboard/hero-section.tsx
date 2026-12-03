import type { DashboardCopy } from "@/lib/copy/dashboard";
import type {
  AccountSummary,
  DashboardTotals,
  ModelBreakdownSource,
  SeriesPoint,
} from "@/lib/dashboard/api";

import { TotalTokensHero } from "./hero-card";

import { PanelOverlay } from "@/components/panel-overlay";

/** Hero card slot: the range total, wrapped in the refresh overlay. */
export function HeroSection({
  allTime,
  breakdown,
  budgetExceeded,
  copy,
  fromDay,
  locale,
  peakDay,
  previousSummary,
  refreshing,
  summary,
  toDay,
}: {
  allTime: DashboardTotals | null;
  breakdown: ModelBreakdownSource[];
  budgetExceeded: boolean;
  copy: DashboardCopy;
  fromDay: string;
  locale: "zh" | "en";
  peakDay: SeriesPoint | null;
  previousSummary: AccountSummary | null;
  refreshing: boolean;
  summary: AccountSummary;
  toDay: string;
}) {
  return (
    <div className="relative">
      <PanelOverlay active={refreshing} />
      <TotalTokensHero
        allTime={allTime}
        breakdown={breakdown}
        budgetExceeded={budgetExceeded}
        copy={copy}
        fromDay={fromDay}
        locale={locale}
        peakDay={peakDay}
        previousSummary={previousSummary}
        summary={summary}
        toDay={toDay}
      />
    </div>
  );
}
