"use client";

// 2026-11-05: the public page shows exactly the dashboard's heatmap —
// last 52 weeks, month/weekday rulers, the shared portal tooltip with source
// breakdown, timezone footnote and legend. Differences: no platform filter,
// no day-click drill-down, no card chrome / background, a 12px cell floor so
// the full window survives the narrower 944px column, and the numbers use the
// viewer's format preferences (HeatmapCard's default useFormat).

import type { Locale } from "@/lib/copy/locale-config";
import type { PublicPageCopy } from "@/lib/copy/public-page";
import type { HeatmapPayload } from "@/lib/dashboard/api";

import { HeatmapCard } from "@/components/heatmap-card";
import { DASHBOARD_COPY } from "@/lib/copy/dashboard";

// /u/<token> caps at max-w-5xl (1024px, 944px after md:px-10). The shared
// 15px floor only fits 48 of the 53 week columns there, silently trimming the
// first five weeks (the window starts 2025-12-04 but the grid began
// 2026-01-05). A 12px floor yields 13px cells at that width and keeps the
// whole window; narrower viewports still trim weeks like the dashboard.
const PUBLIC_HEATMAP_MIN_CELL = 12;

export function UHeatmap({
  payload,
  copy,
  locale,
  timezone,
}: {
  payload: HeatmapPayload;
  copy: PublicPageCopy;
  locale: Locale;
  timezone: string;
}) {
  return (
    <section className="u-reveal" style={{ animationDelay: "200ms" }}>
      <HeatmapCard
        bare
        hideFilter
        copy={DASHBOARD_COPY[locale]}
        emptyLabel={copy.empty}
        locale={locale}
        minCellSize={PUBLIC_HEATMAP_MIN_CELL}
        payload={payload}
        timezone={timezone}
      />
    </section>
  );
}
