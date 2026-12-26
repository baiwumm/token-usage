// Achievement catalog — the single source of truth for thresholds (M7).
//
// Rules from docs/achievements-plan.md §2:
//   - Tiers: 0 = locked, 1 bronze, 2 silver, 3 gold, 4 diamond, 5 king.
//   - Tier metrics must be monotone: cumulative sums, historical maxima,
//     longest streaks, distinct counts and days-since-first only. Averages,
//     ratios and costs are banned because they can shrink when data arrives;
//     ratio achievements are modelled as "best single day above a volume
//     gate", which is a historical max.
//   - Day boundaries, weekends and nights follow the caller's local timezone.
//   - Thresholds live here and nowhere else; the UI reads them from the
//     payload instead of redefining them.
//
// This module must stay dependency-free and erasable-syntax-only: the
// read-only calibration script (scripts/admin/achievements-calibrate.mjs)
// loads it directly through Node's type stripping to avoid a second copy of
// the tier tables.

export const TIERS = [
  { tier: 1, key: "bronze", copyKey: "achievements.tier.bronze" },
  { tier: 2, key: "silver", copyKey: "achievements.tier.silver" },
  { tier: 3, key: "gold", copyKey: "achievements.tier.gold" },
  { tier: 4, key: "diamond", copyKey: "achievements.tier.diamond" },
  { tier: 5, key: "king", copyKey: "achievements.tier.king" },
] as const;

export type TierConfig = (typeof TIERS)[number];
export type TierKey = TierConfig["key"];
export type Tier = TierConfig["tier"];
/** 0 = locked, 1–5 = bronze…king. */
export type AchievementTier = 0 | Tier;

/** Monotone metric kinds a tier may be derived from (guard list). */
export const METRIC_KINDS = [
  "cumulative_sum",
  "historical_max",
  "longest_streak",
  "distinct_count",
  "days_since_first",
] as const;

export type MetricKind = (typeof METRIC_KINDS)[number];

/** What each achievement's scanner measures (dispatch key for compute.ts). */
export type MetricId =
  | "total_tokens"
  | "output_tokens"
  | "cached_input_tokens"
  | "first_day_age_days"
  | "best_day_tokens"
  | "best_day_cache_hit_rate"
  | "longest_session_duration"
  | "top_session_tokens"
  | "best_day_model_count"
  | "longest_streak"
  | "active_days"
  | "weekend_days"
  | "night_owl_days"
  | "early_bird_days"
  | "distinct_models"
  | "distinct_sources"
  | "distinct_projects"
  | "top_project_tokens"
  | "distinct_devices"
  | "sync_streak";

export const ACHIEVEMENT_CATEGORIES = [
  "milestone",
  "peak",
  "rhythm",
  "exploration",
] as const;

export type AchievementCategory = (typeof ACHIEVEMENT_CATEGORIES)[number];

/** Wire units; `ratio` values and thresholds are 0–1 decimals. */
export type AchievementUnit =
  "tokens" | "days" | "count" | "duration_ms" | "ratio";

/**
 * Icon keys. The bitmap artwork carries the achievement's identity; these
 * glyphs only back the parametric SVG fallback badge, so the catalog keeps
 * the vocabulary and the guard test can reject typos before any UI exists.
 */
export const ACHIEVEMENT_ICONS = [
  "tokens",
  "feather",
  "archive",
  "calendar",
  "sparkle",
  "flask",
  "timer",
  "book",
  "layers",
  "flame",
  "route",
  "weekend",
  "moon",
  "sun",
  "globe",
  "tools",
  "compass",
  "heart",
  "devices",
  "refresh",
] as const;

export type AchievementIcon = (typeof ACHIEVEMENT_ICONS)[number];

export type Thresholds = readonly [number, number, number, number, number];

export type Achievement = {
  id: string;
  category: AchievementCategory;
  /** Scanner to run in compute.ts. */
  metric: MetricId;
  /** Monotone family of `metric`; guarded by tests. */
  kind: MetricKind;
  unit: AchievementUnit;
  icon: AchievementIcon;
  /**
   * Bitmap artwork under `public/achievement-art/` (one PNG per achievement,
   * tier-agnostic). The path MUST NOT start with a protected page prefix from
   * `src/proxy.ts`: an anonymous `/u/<token>` visitor cannot load guarded
   * assets and would silently get the parametric SVG fallback instead.
   */
  art: string;
  /** Copy key resolved by both zh and en catalogs (lib/copy/achievements.ts). */
  copyKey: string;
  descriptionKey: string;
  /**
   * Coverage note key for achievements whose history starts later than the
   * rest (Sessions collection start, sync-run reporting). Rendered in the
   * card detail; absent for achievements that cover all history.
   */
  coverageKey?: string;
  thresholds: Thresholds;
};

/**
 * `cache_alchemy` only counts a day once it holds this many tokens, so a tiny
 * day with one cached call cannot award a ratio tier.
 */
export const CACHE_ALCHEMY_MIN_DAY_TOKENS = 1_000_000;

/**
 * `marathon_session` credits at most one 24h day per 1M tokens:
 * effective duration = min(thread span, total_tokens / 1M * 24h). An idle
 * thread left open cannot reach marathon tiers, and the capped value stays
 * monotone as duration and tokens only grow.
 */
export const MARATHON_SESSION_MIN_TOKENS_PER_DAY = 1_000_000;

/** Coverage keys shared by the sessions-sourced and sync-sourced achievements. */
export const ACHIEVEMENT_COVERAGE = {
  sessions: "achievements.coverage.sessions",
  sync: "achievements.coverage.sync",
} as const;

// Typed rather than `as const`: entries without a coverage note must still be
// readable through the shared shape (and P2 adds the copy module on top).
export const ACHIEVEMENTS: readonly Achievement[] = [
  {
    id: "token_titan",
    category: "milestone",
    metric: "total_tokens",
    kind: "cumulative_sum",
    unit: "tokens",
    icon: "tokens",
    art: "/achievement-art/token_titan.png",
    copyKey: "achievements.token_titan.name",
    descriptionKey: "achievements.token_titan.description",
    thresholds: [
      100_000_000, 1_000_000_000, 10_000_000_000, 100_000_000_000,
      1_000_000_000_000,
    ],
  },
  {
    id: "wordsmith",
    category: "milestone",
    metric: "output_tokens",
    kind: "cumulative_sum",
    unit: "tokens",
    icon: "feather",
    art: "/achievement-art/wordsmith.png",
    copyKey: "achievements.wordsmith.name",
    descriptionKey: "achievements.wordsmith.description",
    thresholds: [5_000_000, 25_000_000, 50_000_000, 100_000_000, 300_000_000],
  },
  {
    id: "cachekeeper",
    category: "milestone",
    metric: "cached_input_tokens",
    kind: "cumulative_sum",
    unit: "tokens",
    icon: "archive",
    art: "/achievement-art/cachekeeper.png",
    copyKey: "achievements.cachekeeper.name",
    descriptionKey: "achievements.cachekeeper.description",
    thresholds: [
      10_000_000, 100_000_000, 1_000_000_000, 10_000_000_000, 100_000_000_000,
    ],
  },
  {
    id: "veteran",
    category: "milestone",
    metric: "first_day_age_days",
    kind: "days_since_first",
    unit: "days",
    icon: "calendar",
    art: "/achievement-art/veteran.png",
    copyKey: "achievements.veteran.name",
    descriptionKey: "achievements.veteran.description",
    thresholds: [30, 90, 180, 365, 730],
  },
  {
    id: "big_day",
    category: "peak",
    metric: "best_day_tokens",
    kind: "historical_max",
    unit: "tokens",
    icon: "sparkle",
    art: "/achievement-art/big_day.png",
    copyKey: "achievements.big_day.name",
    descriptionKey: "achievements.big_day.description",
    thresholds: [
      10_000_000, 100_000_000, 500_000_000, 3_000_000_000, 10_000_000_000,
    ],
  },
  {
    id: "cache_alchemy",
    category: "peak",
    metric: "best_day_cache_hit_rate",
    kind: "historical_max",
    unit: "ratio",
    icon: "flask",
    art: "/achievement-art/cache_alchemy.png",
    copyKey: "achievements.cache_alchemy.name",
    descriptionKey: "achievements.cache_alchemy.description",
    thresholds: [0.7, 0.85, 0.93, 0.98, 0.998],
  },
  {
    id: "marathon_session",
    category: "peak",
    metric: "longest_session_duration",
    kind: "historical_max",
    unit: "duration_ms",
    icon: "timer",
    art: "/achievement-art/marathon_session.png",
    copyKey: "achievements.marathon_session.name",
    descriptionKey: "achievements.marathon_session.description",
    coverageKey: ACHIEVEMENT_COVERAGE.sessions,
    // 2h / 6h / 24h / 72h (3d) / 336h (14d) of thread lifetime, in ms:
    // sessions here are long-lived agent threads, not single turns.
    thresholds: [7_200_000, 21_600_000, 86_400_000, 259_200_000, 1_209_600_000],
  },
  {
    id: "biggest_session",
    category: "peak",
    metric: "top_session_tokens",
    kind: "historical_max",
    unit: "tokens",
    icon: "book",
    art: "/achievement-art/biggest_session.png",
    copyKey: "achievements.biggest_session.name",
    descriptionKey: "achievements.biggest_session.description",
    coverageKey: ACHIEVEMENT_COVERAGE.sessions,
    // 2026-12-18 recalibration: `token_sessions` history only starts in
    // 2026-08, so the old 500M king (1.3x the then-best 379.79M) was crossed
    // within a month (995.69M). Diamond 500M / king 2B keep the top tier out
    // of four-month reach.
    thresholds: [1_000_000, 10_000_000, 50_000_000, 500_000_000, 2_000_000_000],
  },
  {
    id: "model_symphony",
    category: "peak",
    metric: "best_day_model_count",
    kind: "historical_max",
    unit: "count",
    icon: "layers",
    art: "/achievement-art/model_symphony.png",
    copyKey: "achievements.model_symphony.name",
    descriptionKey: "achievements.model_symphony.description",
    thresholds: [2, 3, 5, 8, 12],
  },
  {
    id: "streak",
    category: "rhythm",
    metric: "longest_streak",
    kind: "longest_streak",
    unit: "days",
    icon: "flame",
    art: "/achievement-art/streak.png",
    copyKey: "achievements.streak.name",
    descriptionKey: "achievements.streak.description",
    thresholds: [3, 7, 30, 100, 365],
  },
  {
    id: "marathoner",
    category: "rhythm",
    metric: "active_days",
    kind: "cumulative_sum",
    unit: "days",
    icon: "route",
    art: "/achievement-art/marathoner.png",
    copyKey: "achievements.marathoner.name",
    descriptionKey: "achievements.marathoner.description",
    thresholds: [7, 30, 100, 365, 730],
  },
  {
    id: "weekend_warrior",
    category: "rhythm",
    metric: "weekend_days",
    kind: "cumulative_sum",
    unit: "days",
    icon: "weekend",
    art: "/achievement-art/weekend_warrior.png",
    copyKey: "achievements.weekend_warrior.name",
    descriptionKey: "achievements.weekend_warrior.description",
    thresholds: [5, 20, 50, 100, 200],
  },
  {
    id: "night_owl",
    category: "rhythm",
    metric: "night_owl_days",
    kind: "distinct_count",
    unit: "days",
    icon: "moon",
    art: "/achievement-art/night_owl.png",
    copyKey: "achievements.night_owl.name",
    descriptionKey: "achievements.night_owl.description",
    thresholds: [3, 10, 30, 60, 120],
  },
  {
    id: "early_bird",
    category: "rhythm",
    metric: "early_bird_days",
    kind: "distinct_count",
    unit: "days",
    icon: "sun",
    art: "/achievement-art/early_bird.png",
    copyKey: "achievements.early_bird.name",
    descriptionKey: "achievements.early_bird.description",
    // Mirrors night_owl's ladder; 2026-11-08 calibration put the early-morning
    // day count (47) right beside the night count (42) on this account.
    thresholds: [3, 10, 30, 60, 120],
  },
  {
    id: "polyglot",
    category: "exploration",
    metric: "distinct_models",
    kind: "distinct_count",
    unit: "count",
    icon: "globe",
    art: "/achievement-art/polyglot.png",
    copyKey: "achievements.polyglot.name",
    descriptionKey: "achievements.polyglot.description",
    thresholds: [5, 15, 30, 60, 100],
  },
  {
    id: "multitool",
    category: "exploration",
    metric: "distinct_sources",
    kind: "distinct_count",
    unit: "count",
    icon: "tools",
    art: "/achievement-art/multitool.png",
    copyKey: "achievements.multitool.name",
    descriptionKey: "achievements.multitool.description",
    // Counted through canonicalSource(): Pi's pi-* provider variants fold to
    // `pi`. The CLI source catalog has grown to 72 raw / 69 canonical entries,
    // so the 20 king threshold from calibration was too easy to touch.
    thresholds: [2, 4, 6, 12, 30],
  },
  {
    id: "project_hopper",
    category: "exploration",
    metric: "distinct_projects",
    kind: "distinct_count",
    unit: "count",
    icon: "compass",
    art: "/achievement-art/project_hopper.png",
    copyKey: "achievements.project_hopper.name",
    descriptionKey: "achievements.project_hopper.description",
    coverageKey: ACHIEVEMENT_COVERAGE.sessions,
    // UUID / draft-<uuid> scratch project keys are excluded from the count.
    thresholds: [3, 5, 12, 25, 100],
  },
  {
    id: "project_devotion",
    category: "exploration",
    metric: "top_project_tokens",
    kind: "historical_max",
    unit: "tokens",
    icon: "heart",
    art: "/achievement-art/project_devotion.png",
    copyKey: "achievements.project_devotion.name",
    descriptionKey: "achievements.project_devotion.description",
    coverageKey: ACHIEVEMENT_COVERAGE.sessions,
    // 2026-12-18 recalibration: Sessions history is only ~4.5 months old and
    // the top project already reached 6.61B, so the old 10B king was days away.
    thresholds: [
      1_000_000, 10_000_000, 100_000_000, 1_000_000_000, 25_000_000_000,
    ],
  },
  {
    id: "fleet",
    category: "exploration",
    metric: "distinct_devices",
    kind: "distinct_count",
    unit: "count",
    icon: "devices",
    art: "/achievement-art/fleet.png",
    copyKey: "achievements.fleet.name",
    descriptionKey: "achievements.fleet.description",
    thresholds: [2, 3, 4, 5, 7],
  },
  {
    id: "sync_diligence",
    category: "exploration",
    metric: "sync_streak",
    kind: "longest_streak",
    unit: "days",
    icon: "refresh",
    art: "/achievement-art/sync_diligence.png",
    copyKey: "achievements.sync_diligence.name",
    descriptionKey: "achievements.sync_diligence.description",
    coverageKey: ACHIEVEMENT_COVERAGE.sync,
    thresholds: [7, 30, 90, 180, 365],
  },
];

/** Every copy key the achievement surface must provide in zh and en. */
export const ACHIEVEMENT_COPY_KEYS: readonly string[] = Array.from(
  new Set([
    ...TIERS.map((tier) => tier.copyKey),
    ...ACHIEVEMENTS.flatMap((achievement) =>
      achievement.coverageKey
        ? [
            achievement.copyKey,
            achievement.descriptionKey,
            achievement.coverageKey,
          ]
        : [achievement.copyKey, achievement.descriptionKey],
    ),
  ]),
);

export function achievementById(id: string): Achievement | undefined {
  return ACHIEVEMENTS.find((achievement) => achievement.id === id);
}

export function achievementsByCategory(
  category: AchievementCategory,
): readonly Achievement[] {
  return ACHIEVEMENTS.filter(
    (achievement) => achievement.category === category,
  );
}

export function tierKeyForTier(tier: number): TierKey | null {
  const config = TIERS.find((entry) => entry.tier === tier);

  return config ? config.key : null;
}

export function thresholdForTier(
  thresholds: Thresholds,
  tier: number,
): number | null {
  if (tier < 1 || tier > thresholds.length) return null;

  return thresholds[tier - 1];
}

/** Highest tier whose threshold `value` reaches; 0 when below bronze. */
export function tierForValue(
  thresholds: Thresholds,
  value: number,
): AchievementTier {
  let tier: AchievementTier = 0;

  for (const config of TIERS) {
    if (value >= thresholds[config.tier - 1]) tier = config.tier;
    else break;
  }

  return tier;
}

/** Next threshold above `value`, or null once the king tier is reached. */
export function nextThreshold(
  thresholds: Thresholds,
  value: number,
): number | null {
  for (const threshold of thresholds) if (value < threshold) return threshold;

  return null;
}

/**
 * Progress toward the next tier as a 0–1 ratio: the current value against the
 * next threshold — the same measure the upstream TokenTracker badge uses
 * (`badgeProgress`). The ratio is clamped, so a metric that shrinks after a
 * tier was earned can never render a bar outside 0–100 %.
 */
export function progressRatioForNext(
  value: number,
  next: number | null,
): number {
  if (next == null) return 1;
  if (!Number.isFinite(next) || next <= 0) return 0;
  if (!Number.isFinite(value) || value <= 0) return 0;

  return Math.max(0, Math.min(1, value / next));
}
