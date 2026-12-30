/** Source multi-select order is not meaningful; avoid redundant URL writes. */
export function sourceSelectionsEqual(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((source) => right.includes(source))
  );
}

/**
 * Commit a draft only when it differs from the applied selection. The caller
 * accumulates checkbox changes locally and invokes this once when the popover
 * closes, so one interaction cannot spawn one dashboard load per checkbox.
 */
export function sourceFilterCommit(
  draft: readonly string[],
  selected: readonly string[],
): string[] | null {
  return sourceSelectionsEqual(draft, selected) ? null : [...draft];
}
