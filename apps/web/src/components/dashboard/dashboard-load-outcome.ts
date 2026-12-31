/** A dashboard refresh is fresh only when every one of its slots succeeded. */
export function isCompleteDashboardLoad(
  succeeded: number,
  total: number,
): boolean {
  return total > 0 && succeeded === total;
}
