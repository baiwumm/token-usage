import { describe, expect, it } from "vitest";

import { computeIqrBounds, computeIqrClip } from "@/lib/charts/iqr";

describe("computeIqrBounds / computeIqrClip", () => {
  it("fences a single large outlier with the 1.5×IQR rule", () => {
    const clip = computeIqrClip([10, 11, 12, 13, 100]);

    expect(clip).toMatchObject({
      domain: [8, 16],
      outlierCount: 1,
      bounds: { q1: 11, q3: 13, iqr: 2, lowerFence: 8, upperFence: 16 },
    });
  });

  it("returns no clip when the series has no outliers", () => {
    expect(computeIqrClip([10, 11, 12, 13, 14])).toBeNull();
    expect(computeIqrBounds([10, 11, 12, 13, 14])?.outlierCount).toBe(0);
  });

  it("requires at least four finite samples", () => {
    expect(computeIqrClip([1, 2, 100])).toBeNull();
    expect(computeIqrBounds([1, 2, Number.NaN, 100])).toBeNull();
  });

  it("clamps the lower domain to zero for usage values", () => {
    const clip = computeIqrClip([0, 0, 0, 0, 100]);

    expect(clip).toBeNull();
  });
});
