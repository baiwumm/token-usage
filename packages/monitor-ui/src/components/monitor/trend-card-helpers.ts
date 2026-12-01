import type { UsagePoint } from "../../lib/monitor";
import type { TrendPoint } from "../charts";

/**
 * Snapshot trend series → chart point (pure, unit-tested). Daily keys
 * (`YYYY-MM-DD`, length 10) compress to `MM-DD` for the X axis; monthly keys
 * (`YYYY-MM`, length 7) keep the full year so cross-year months never
 * collide. The length check was inverted before T1.8 (audit 2026-12-01):
 * daily bars carried the whole date and monthly bars lost the year.
 */
export function toTrendPoint(point: UsagePoint): TrendPoint {
  return {
    key: point.key,
    label: point.key.length === 10 ? point.key.slice(5) : point.key,
    tokens: point.tokens,
    cost: point.costUsd,
    conversations: point.conversations,
    input: point.inputTokens,
    cached: point.cacheTokens,
    output: point.outputTokens,
  };
}
