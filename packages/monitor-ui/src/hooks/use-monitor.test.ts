// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  ensurePricingOverlay: vi.fn(),
  tray: false,
}));

vi.mock("../transport/transport-context", () => ({
  useTransport: () => ({
    invoke: mocks.invoke,
    capabilities: { tray: mocks.tray },
  }),
}));
vi.mock("../lib/pricing", () => ({
  ensurePricingOverlay: mocks.ensurePricingOverlay,
  getPricingRevision: () => 0,
  computeRowCost: () => 0,
}));

import { useMonitor } from "./use-monitor";

function queueRow(totalTokens: number): string {
  return `${JSON.stringify({
    source: "codex",
    model: "gpt-5",
    hour_start: new Date().toISOString(),
    input_tokens: totalTokens,
    output_tokens: 0,
    cached_input_tokens: 0,
    cache_creation_input_tokens: 0,
    reasoning_output_tokens: 0,
    total_tokens: totalTokens,
    conversation_count: 1,
  })}\n`;
}

function defaultInvoke(
  command: string,
  args?: Record<string, unknown>,
): unknown {
  if (command === "cli_info") return { available: true, version: "1.0.0" };
  if (command === "tracker_paths") return { hostname: "test-host" };
  if (command === "read_instance_config") {
    return { baseUrl: null, dashboardUrl: null, machineId: null };
  }
  if (command === "run_cli") {
    return { resolved: true, exitCode: 0, stdout: "", stderr: "" };
  }
  if (command === "read_tracker_file") {
    return args?.relPath === "queue.jsonl" ? queueRow(100) : null;
  }

  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tray = false;
  mocks.ensurePricingOverlay.mockResolvedValue(undefined);
  mocks.invoke.mockImplementation(async (command, args) =>
    defaultInvoke(command, args),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useMonitor", () => {
  it("does not restart reads or polling when the display period changes", async () => {
    const { result, rerender } = renderHook(
      ({ period }: { period: "7d" | "30d" }) => useMonitor(period),
      { initialProps: { period: "7d" as "7d" | "30d" } },
    );

    await waitFor(() => expect(result.current.phase.kind).toBe("ready"));
    const reads = () =>
      mocks.invoke.mock.calls.filter(
        ([command]) => command === "read_tracker_file",
      ).length;
    const before = reads();

    rerender({ period: "30d" });
    await act(async () => {
      await Promise.resolve();
    });

    expect(reads()).toBe(before);
  });

  it("publishes only the newest overlapping refresh", async () => {
    const { result } = renderHook(() => useMonitor("7d"));

    await waitFor(() => expect(result.current.phase.kind).toBe("ready"));

    let resolveOld!: (value: string) => void;
    let resolveNew!: (value: string) => void;
    const oldRead = new Promise<string>((resolve) => {
      resolveOld = resolve;
    });
    const newRead = new Promise<string>((resolve) => {
      resolveNew = resolve;
    });
    let queueReads = 0;

    mocks.invoke.mockImplementation(async (command, args) => {
      if (command === "read_tracker_file" && args?.relPath === "queue.jsonl") {
        queueReads += 1;

        return queueReads === 1 ? oldRead : newRead;
      }

      return defaultInvoke(command, args);
    });

    let oldRefresh!: Promise<unknown>;
    let newRefresh!: Promise<unknown>;

    act(() => {
      oldRefresh = result.current.refresh();
      newRefresh = result.current.refresh();
    });

    await act(async () => {
      resolveNew(queueRow(200));
      await newRefresh;
    });
    expect(result.current.phase).toMatchObject({
      kind: "ready",
      snapshot: { week: { totalTokens: 200 } },
    });

    await act(async () => {
      resolveOld(queueRow(100));
      await oldRefresh;
    });
    expect(result.current.phase).toMatchObject({
      kind: "ready",
      snapshot: { week: { totalTokens: 200 } },
    });
  });

  it("uses a 60-second heartbeat for a hidden tray window", async () => {
    vi.useFakeTimers();
    mocks.tray = true;
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    const { result } = renderHook(() => useMonitor("7d"));

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.phase.kind).toBe("ready");
    const before = mocks.invoke.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_000);
    });
    expect(mocks.invoke.mock.calls.length).toBe(before);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(mocks.invoke.mock.calls.length).toBeGreaterThan(before);
    visibility.mockRestore();
  });

  it("stops polling in a hidden viewer tab", async () => {
    vi.useFakeTimers();
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    const { result } = renderHook(() => useMonitor("7d"));

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.phase.kind).toBe("ready");
    const before = mocks.invoke.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(mocks.invoke.mock.calls.length).toBe(before);
    visibility.mockRestore();
  });
});
