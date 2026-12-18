// Guard tests for the achievement catalog (docs/achievements-plan.md §5):
// ids are unique, thresholds are five strictly increasing steps, every tier
// metric is on the monotone whitelist, and every card/icon/copy key resolves.
// These tests intentionally read the catalog instead of a copy of the tiers.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  ACHIEVEMENTS,
  ACHIEVEMENT_CATEGORIES,
  ACHIEVEMENT_COPY_KEYS,
  ACHIEVEMENT_ICONS,
  CACHE_ALCHEMY_MIN_DAY_TOKENS,
  MARATHON_SESSION_MIN_TOKENS_PER_DAY,
  METRIC_KINDS,
  TIERS,
  achievementById,
  achievementsByCategory,
  nextThreshold,
  progressRatioForNext,
  thresholdForTier,
  tierForValue,
  tierKeyForTier,
} from "@/lib/achievements/catalog";
import { PROTECTED_PAGES } from "@/proxy";

const THRESHOLD_COUNT = 5;

describe("catalog shape", () => {
  it("ships the planned 20 achievements with unique ids", () => {
    expect(ACHIEVEMENTS).toHaveLength(20);
    expect(new Set(ACHIEVEMENTS.map((entry) => entry.id)).size).toBe(
      ACHIEVEMENTS.length,
    );
    expect(achievementById("token_titan")).toBeDefined();
    expect(achievementById("not-an-achievement")).toBeUndefined();
  });

  it("covers every category with at least one achievement", () => {
    for (const category of ACHIEVEMENT_CATEGORIES) {
      expect(achievementsByCategory(category).length).toBeGreaterThan(0);
      expect(
        achievementsByCategory(category).every(
          (entry) => entry.category === category,
        ),
      ).toBe(true);
    }
  });

  it("defines five tiers in order with distinct copy keys", () => {
    expect(TIERS.map((tier) => tier.tier)).toEqual([1, 2, 3, 4, 5]);
    expect(TIERS.map((tier) => tier.key)).toEqual([
      "bronze",
      "silver",
      "gold",
      "diamond",
      "king",
    ]);
    expect(new Set(TIERS.map((tier) => tier.copyKey)).size).toBe(TIERS.length);
  });
});

describe("thresholds", () => {
  it("holds five strictly increasing steps per achievement", () => {
    for (const achievement of ACHIEVEMENTS) {
      expect(achievement.thresholds).toHaveLength(THRESHOLD_COUNT);
      for (let index = 1; index < achievement.thresholds.length; index += 1) {
        expect(achievement.thresholds[index]).toBeGreaterThan(
          achievement.thresholds[index - 1],
        );
      }
      if (achievement.unit === "ratio") {
        expect(achievement.thresholds.at(-1)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("keeps ratio thresholds inside 0–1 and the volume gates positive", () => {
    for (const achievement of ACHIEVEMENTS.filter(
      (entry) => entry.unit === "ratio",
    )) {
      for (const threshold of achievement.thresholds) {
        expect(threshold).toBeGreaterThan(0);
        expect(threshold).toBeLessThanOrEqual(1);
      }
    }
    expect(CACHE_ALCHEMY_MIN_DAY_TOKENS).toBeGreaterThan(0);
    expect(MARATHON_SESSION_MIN_TOKENS_PER_DAY).toBeGreaterThan(0);
  });
});

describe("monotone metric whitelist", () => {
  it("only uses whitelisted kinds", () => {
    for (const achievement of ACHIEVEMENTS) {
      expect(METRIC_KINDS).toContain(achievement.kind);
    }
  });

  it("never derives a tier from an average, ratio or cost", () => {
    for (const achievement of ACHIEVEMENTS) {
      expect(METRIC_KINDS).toContain(achievement.kind);
      expect(achievement.metric).not.toMatch(
        /(^|_)(average|mean|median|cost|percent)(_|$)/,
      );
      expect(achievement.kind).not.toMatch(
        /(average|mean|median|cost|percent)/,
      );
    }

    // A ratio may only feed a tier through the single-day + volume-gate
    // pattern, which is still a historical max.
    for (const achievement of ACHIEVEMENTS.filter(
      (entry) => entry.unit === "ratio",
    )) {
      expect(achievement.kind).toBe("historical_max");
      expect(achievement.metric).toBe("best_day_cache_hit_rate");
    }
  });
});

describe("copy and icons", () => {
  it("gives every achievement zh/en-capable copy keys present in the key set", () => {
    for (const achievement of ACHIEVEMENTS) {
      expect(achievement.copyKey).toMatch(/^achievements\.[a-z_]+\.[a-z]+$/);
      expect(achievement.descriptionKey).toMatch(
        /^achievements\.[a-z_]+\.[a-z]+$/,
      );
      expect(achievement.copyKey).not.toBe(achievement.descriptionKey);
      expect(ACHIEVEMENT_COPY_KEYS).toContain(achievement.copyKey);
      expect(ACHIEVEMENT_COPY_KEYS).toContain(achievement.descriptionKey);
    }
    expect(ACHIEVEMENT_COPY_KEYS).toContain("achievements.tier.king");
  });

  it("keeps the coverage note on the sessions- and sync-sourced achievements", () => {
    const covered = ACHIEVEMENTS.filter((entry) => Boolean(entry.coverageKey));

    expect(covered.map((entry) => entry.id).sort()).toEqual([
      "biggest_session",
      "marathon_session",
      "project_devotion",
      "project_hopper",
      "sync_diligence",
    ]);
    for (const achievement of covered) {
      const key = achievement.coverageKey;

      expect(key).toBeDefined();
      expect(ACHIEVEMENT_COPY_KEYS).toContain(key as string);
    }
  });

  it("resolves every icon key from the shared vocabulary", () => {
    for (const achievement of ACHIEVEMENTS) {
      expect(ACHIEVEMENT_ICONS).toContain(achievement.icon);
    }
  });
});

describe("artwork", () => {
  const publicDir = join(import.meta.dirname, "..", "..", "public");
  const artworkDir = join(publicDir, "achievement-art");

  it("points every achievement at its own bitmap under /achievement-art", () => {
    for (const achievement of ACHIEVEMENTS) {
      expect(achievement.art).toBe(`/achievement-art/${achievement.id}.png`);
    }
  });

  it("ships exactly one PNG per achievement id", () => {
    expect(
      readdirSync(artworkDir)
        .filter((file) => file.endsWith(".png"))
        .sort(),
    ).toEqual(ACHIEVEMENTS.map((entry) => `${entry.id}.png`).sort());

    for (const achievement of ACHIEVEMENTS) {
      expect(existsSync(join(artworkDir, `${achievement.id}.png`))).toBe(true);
    }
  });

  it("keeps artwork out of every login-guarded page prefix", () => {
    // /u/<token> is anonymous: an asset under a guarded prefix gets 307'd to
    // /login and silently degrades to the parametric SVG fallback badge.
    for (const achievement of ACHIEVEMENTS) {
      for (const page of PROTECTED_PAGES) {
        expect(
          achievement.art === page || achievement.art.startsWith(`${page}/`),
          `${achievement.id}: ${achievement.art} collides with ${page}`,
        ).toBe(false);
      }
    }
  });

  it("leaves no legacy public/achievements directory behind", () => {
    expect(existsSync(join(publicDir, "achievements"))).toBe(false);
  });
});

describe("tier helpers", () => {
  const thresholds = [10, 20, 30, 40, 50] as const;

  it("maps values to the highest reached tier", () => {
    expect(tierForValue(thresholds, 0)).toBe(0);
    expect(tierForValue(thresholds, 9)).toBe(0);
    expect(tierForValue(thresholds, 10)).toBe(1);
    expect(tierForValue(thresholds, 39)).toBe(3);
    expect(tierForValue(thresholds, 50)).toBe(5);
    expect(tierForValue(thresholds, 5000)).toBe(5);
  });

  it("returns the next threshold and the tier threshold", () => {
    expect(nextThreshold(thresholds, 0)).toBe(10);
    expect(nextThreshold(thresholds, 10)).toBe(20);
    expect(nextThreshold(thresholds, 50)).toBeNull();
    expect(thresholdForTier(thresholds, 1)).toBe(10);
    expect(thresholdForTier(thresholds, 5)).toBe(50);
    expect(thresholdForTier(thresholds, 0)).toBeNull();
    expect(thresholdForTier(thresholds, 6)).toBeNull();
  });

  it("maps tier numbers to wire keys", () => {
    expect(tierKeyForTier(1)).toBe("bronze");
    expect(tierKeyForTier(5)).toBe("king");
    expect(tierKeyForTier(0)).toBeNull();
  });
});

describe("progress ratio", () => {
  it("measures the value against the next threshold", () => {
    expect(progressRatioForNext(300_000_000, 1_000_000_000)).toBeCloseTo(0.3);
    expect(progressRatioForNext(50, 100)).toBe(0.5);
  });

  it("clamps a metric that grew past the next threshold", () => {
    expect(progressRatioForNext(120, 100)).toBe(1);
    expect(progressRatioForNext(-5, 100)).toBe(0);
  });

  it("reports a maxed achievement as complete and a broken target as empty", () => {
    expect(progressRatioForNext(42, null)).toBe(1);
    expect(progressRatioForNext(42, 0)).toBe(0);
  });
});
