export const MONITOR_VISIBLE_REFRESH_MS = 10_000;
export const MONITOR_HIDDEN_REFRESH_MS = 60_000;
export const NOTIFICATION_SNAPSHOT_MAX_AGE_MS = 60_000;

/** Hidden desktop windows keep a low-frequency heartbeat; hidden viewer tabs stop. */
export function nextMonitorRefreshMs(
  visibilityState: DocumentVisibilityState,
  trayEnabled: boolean,
): number | null {
  if (visibilityState === "visible") return MONITOR_VISIBLE_REFRESH_MS;

  return trayEnabled ? MONITOR_HIDDEN_REFRESH_MS : null;
}

export function shouldPullBeforeNotification(
  snapshotUpdatedAtMs: number,
  nowMs: number,
): boolean {
  return nowMs - snapshotUpdatedAtMs >= NOTIFICATION_SNAPSHOT_MAX_AGE_MS;
}
