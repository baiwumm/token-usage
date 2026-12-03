import { describe, expect, it } from "vitest";

import {
  MONITOR_HIDDEN_REFRESH_MS,
  MONITOR_VISIBLE_REFRESH_MS,
  nextMonitorRefreshMs,
  shouldPullBeforeNotification,
} from "./monitor-polling";

describe("nextMonitorRefreshMs", () => {
  it("keeps the visible monitor at its 10-second cadence", () => {
    expect(nextMonitorRefreshMs("visible", true)).toBe(
      MONITOR_VISIBLE_REFRESH_MS,
    );
    expect(nextMonitorRefreshMs("visible", false)).toBe(
      MONITOR_VISIBLE_REFRESH_MS,
    );
  });

  it("keeps a hidden desktop window on a 60-second heartbeat", () => {
    expect(nextMonitorRefreshMs("hidden", true)).toBe(
      MONITOR_HIDDEN_REFRESH_MS,
    );
  });

  it("stops polling a hidden viewer tab", () => {
    expect(nextMonitorRefreshMs("hidden", false)).toBeNull();
  });
});

describe("shouldPullBeforeNotification", () => {
  it("pulls only after the snapshot reaches the low-frequency cadence", () => {
    expect(shouldPullBeforeNotification(1_000_000, 1_059_999)).toBe(false);
    expect(shouldPullBeforeNotification(1_000_000, 1_060_000)).toBe(true);
  });
});
