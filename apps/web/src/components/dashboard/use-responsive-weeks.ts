"use client";

// Width-driven cell sizing for the heatmap grid: at most `maxWeeks` columns,
// shrinking down to the caller's floor (15px by default) when the card is
// narrow, then dropping leading weeks once even that floor cannot fit.

import { useEffect, useRef, useState } from "react";

import { CELL_GAP, LABEL_WIDTH, MIN_CELL } from "./heatmap-geometry";

/**
 * Pure fit calculation, exported so the right-edge clipping regression can
 * be asserted without a DOM. The rendered template is
 * `LABEL_WIDTHpx repeat(weeks, cellSizepx)` with `CELL_GAP` between every
 * adjacent column — i.e. `weeks` gaps, including the label→first-week one.
 *
 * `minCellSize` lets a caller keep the whole window by shrinking cells below
 * the dashboard's 15px floor. /u/<token> does this: its 944px column cannot
 * fit 53 columns at 15px, so the default floor would silently drop the first
 * five weeks and start the year in January instead of early December.
 */
export function fitHeatmapWidth(
  width: number,
  maxWeeks: number,
  minCellSize: number = MIN_CELL,
): { weeks: number; cellSize: number } {
  if (maxWeeks <= 0 || width <= 0) return { weeks: 0, cellSize: minCellSize };

  const fitted = Math.floor((width - LABEL_WIDTH) / (minCellSize + CELL_GAP));
  const weeks = Math.max(1, Math.min(maxWeeks, fitted || 1));

  if (weeks >= maxWeeks) {
    const gaps = maxWeeks * CELL_GAP;

    return {
      weeks: maxWeeks,
      cellSize: Math.max(
        1,
        Math.floor((width - LABEL_WIDTH - gaps) / maxWeeks),
      ),
    };
  }

  return { weeks, cellSize: minCellSize };
}

/** Total px width the grid will actually occupy. */
export function heatmapGridWidth(weeks: number, cellSize: number): number {
  return LABEL_WIDTH + weeks * cellSize + weeks * CELL_GAP;
}

export function useResponsiveWeeks(
  maxWeeks: number,
  minCellSize: number = MIN_CELL,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [cellSize, setCellSize] = useState(minCellSize);
  const [visibleWeeks, setVisibleWeeks] = useState(maxWeeks);

  useEffect(() => {
    const element = containerRef.current;

    if (!element || maxWeeks <= 0) return;

    // One measurement per animation frame (the sidebar collapse transition
    // fires the observer continuously), and bail out when the values did not
    // actually change so the 364 heatmap cells are not re-rendered for every
    // intermediate width.
    let frame = 0;
    const update = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const { weeks, cellSize: nextCellSize } = fitHeatmapWidth(
          element.clientWidth,
          maxWeeks,
          minCellSize,
        );

        setVisibleWeeks((previous) => (previous === weeks ? previous : weeks));
        setCellSize((previous) =>
          previous === nextCellSize ? previous : nextCellSize,
        );
      });
    };

    update();
    // The ResizeObserver alone covers it: any window resize that changes the
    // card width re-fires the observer, so a second window listener would
    // just run the same measurement twice per resize.
    const observer = new ResizeObserver(update);

    observer.observe(element);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [maxWeeks, minCellSize]);

  return { containerRef, cellSize, visibleWeeks };
}
