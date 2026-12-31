import { describe, expect, it } from "vitest";

import { isCompleteDashboardLoad } from "@/components/dashboard/dashboard-load-outcome";

describe("isCompleteDashboardLoad", () => {
  it("marks only a full seven-slot success as fresh", () => {
    expect(isCompleteDashboardLoad(7, 7)).toBe(true);
    expect(isCompleteDashboardLoad(6, 7)).toBe(false);
    expect(isCompleteDashboardLoad(0, 7)).toBe(false);
  });

  it("rejects an invalid empty slot set", () => {
    expect(isCompleteDashboardLoad(0, 0)).toBe(false);
  });
});
