// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("../transport/transport-context", () => ({
  useTransport: () => ({ invoke: mocks.invoke }),
}));

import { buildMonitorSnapshot } from "../lib/monitor";
import { DEFAULT_PREFERENCES } from "../lib/preferences";

import { useDesktopNotifications } from "./use-notifications";

const NOW = Date.now();
const delivered: Array<{ title: string; body: string }> = [];

class MockNotification {
  static permission = "granted";
  static requestPermission = vi.fn().mockResolvedValue("granted");

  constructor(title: string, options?: NotificationOptions) {
    delivered.push({ title, body: options?.body ?? "" });
  }
}

function snapshot(updatedAt: number) {
  const queue = `${JSON.stringify({
    source: "codex",
    model: "gpt-5",
    hour_start: new Date(NOW).toISOString(),
    input_tokens: 150,
    output_tokens: 0,
    cached_input_tokens: 0,
    cache_creation_input_tokens: 0,
    reasoning_output_tokens: 0,
    total_tokens: 150,
    conversation_count: 2,
  })}\n`;

  return buildMonitorSnapshot(
    { queue, pause: null, queueState: null, syncLog: null, projectRepos: null },
    { available: true, version: "1.0.0" },
    null,
    updatedAt,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  delivered.length = 0;
  window.localStorage.clear();
  Object.defineProperty(window, "Notification", {
    configurable: true,
    value: MockNotification,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useDesktopNotifications", () => {
  it("pulls a fresh snapshot before notifying when the current one is stale", async () => {
    const refreshBeforeNotify = vi.fn().mockResolvedValue(snapshot(NOW));

    renderHook(() =>
      useDesktopNotifications({
        prefs: { ...DEFAULT_PREFERENCES, dailySummaryHour: 0 },
        snapshot: snapshot(NOW - 120_000),
        refreshBeforeNotify,
      }),
    );

    await waitFor(() => expect(delivered).toHaveLength(1));
    expect(refreshBeforeNotify).toHaveBeenCalledTimes(1);
    expect(delivered[0].body).toContain("150");
  });

  it("does not pull again when the snapshot is fresh", async () => {
    const refreshBeforeNotify = vi.fn().mockResolvedValue(snapshot(NOW));

    renderHook(() =>
      useDesktopNotifications({
        prefs: { ...DEFAULT_PREFERENCES, dailySummaryHour: 0 },
        snapshot: snapshot(NOW),
        refreshBeforeNotify,
      }),
    );

    await waitFor(() => expect(delivered).toHaveLength(1));
    expect(refreshBeforeNotify).not.toHaveBeenCalled();
  });
});
