// Regression test for the clipped rightmost heatmap column on /u/<token>
// (2026-11-05). The fit calculation must never produce a grid wider than the
// measured container, at any breakpoint, with or without a 53rd week column.

import { describe, expect, it } from "vitest";

import {
  fitHeatmapWidth,
  heatmapGridWidth,
} from "../../src/components/dashboard/use-responsive-weeks";

describe("heatmap width fit", () => {
  it("never overflows the container", () => {
    for (const width of [320, 360, 375, 640, 768, 944, 1024, 1280]) {
      for (const maxWeeks of [52, 53]) {
        for (const minCellSize of [15, 12]) {
          const fit = fitHeatmapWidth(width, maxWeeks, minCellSize);

          expect(fit.weeks).toBeGreaterThan(0);
          expect(heatmapGridWidth(fit.weeks, fit.cellSize)).toBeLessThanOrEqual(
            width,
          );
        }
      }
    }
  });

  it("uses every available column when there is room", () => {
    // 53 columns need at least LABEL_WIDTH + 53 * (MIN_CELL + CELL_GAP).
    const fit = fitHeatmapWidth(1200, 53);

    expect(fit.weeks).toBe(53);
    expect(fit.cellSize).toBeGreaterThan(0);
  });

  it("keeps the public page's whole year with a lower cell floor", () => {
    // /u/<token> main is max-w-5xl with md:px-10 → 944px of grid room. At
    // the dashboard's 15px floor only 48 of 53 week columns fit, which
    // silently dropped the first five weeks (grid began 2026-01-05 instead
    // of the window's 2025-12-04).
    const fit = fitHeatmapWidth(944, 53, 12);

    expect(fit.weeks).toBe(53);
    expect(fit.cellSize).toBe(13);
    expect(heatmapGridWidth(fit.weeks, fit.cellSize)).toBeLessThanOrEqual(944);
  });

  it("degrades to a valid empty measurement", () => {
    expect(fitHeatmapWidth(0, 53).weeks).toBe(0);
    expect(fitHeatmapWidth(1200, 0).weeks).toBe(0);
  });
});
