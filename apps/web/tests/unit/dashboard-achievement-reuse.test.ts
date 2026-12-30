import { describe, expect, it } from "vitest";

import {
  canReuseDashboardAchievements,
  shouldInvalidateDashboardAchievements,
} from "@/components/dashboard/dashboard-achievement-reuse";

const loaded = { timezone: "Asia/Shanghai", version: "v1", generation: 2 };
const current = {
  force: false,
  hasPayload: true,
  generation: 2,
  timezone: "Asia/Shanghai",
  version: "v1",
};

describe("canReuseDashboardAchievements", () => {
  it("reuses an all-time payload across range/device/source changes", () => {
    expect(canReuseDashboardAchievements(loaded, current)).toBe(true);
  });

  it.each([
    { force: true },
    { hasPayload: false },
    { generation: 3 },
    { timezone: "UTC" },
    { version: "v2" },
    { version: null },
  ])("refetches when the reuse key changes: %j", (change) => {
    expect(
      canReuseDashboardAchievements(loaded, { ...current, ...change }),
    ).toBe(false);
  });

  it("refetches when no payload has loaded yet", () => {
    expect(canReuseDashboardAchievements(null, current)).toBe(false);
  });
});

describe("shouldInvalidateDashboardAchievements", () => {
  it("keeps the shared snapshot when neither version nor force changed", () => {
    expect(
      shouldInvalidateDashboardAchievements(loaded, {
        force: false,
        version: "v1",
      }),
    ).toBe(false);
  });

  it("invalidates on a new data version, unknown version, or manual refresh", () => {
    expect(
      shouldInvalidateDashboardAchievements(loaded, {
        force: false,
        version: "v2",
      }),
    ).toBe(true);
    expect(
      shouldInvalidateDashboardAchievements(loaded, {
        force: false,
        version: null,
      }),
    ).toBe(true);
    expect(
      shouldInvalidateDashboardAchievements(loaded, {
        force: true,
        version: "v1",
      }),
    ).toBe(true);
  });
});
