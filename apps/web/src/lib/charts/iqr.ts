export interface IqrBounds {
  q1: number;
  q3: number;
  iqr: number;
  lowerFence: number;
  upperFence: number;
  outlierCount: number;
}

export interface IqrClip {
  domain: [number, number];
  outlierCount: number;
  bounds: IqrBounds;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * q;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const weight = position - lowerIndex;

  return sorted[lowerIndex] * (1 - weight) + sorted[upperIndex] * weight;
}

export function computeIqrBounds(values: readonly number[]): IqrBounds | null {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);

  if (sorted.length < 4) return null;
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;
  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;
  const outlierCount = sorted.filter(
    (value) => value < lowerFence || value > upperFence,
  ).length;

  return { q1, q3, iqr, lowerFence, upperFence, outlierCount };
}

/** Return a non-negative Y domain only when IQR fencing removes real outliers. */
export function computeIqrClip(values: readonly number[]): IqrClip | null {
  const bounds = computeIqrBounds(values);

  if (!bounds || bounds.outlierCount === 0) return null;
  const lower = Math.max(0, bounds.lowerFence);
  const upper = bounds.upperFence;

  if (!Number.isFinite(lower) || !Number.isFinite(upper) || upper <= lower)
    return null;

  return {
    domain: [lower, upper],
    outlierCount: bounds.outlierCount,
    bounds,
  };
}
