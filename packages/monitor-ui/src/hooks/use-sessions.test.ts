// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("../transport/transport-context", () => ({
  useTransport: () => ({ invoke: mocks.invoke }),
}));

import { useSessions } from "./use-sessions";

function sessionRow(id: string, totalTokens: number, endedAt: string): string {
  return JSON.stringify({
    session_id: id,
    source: "codex",
    project_key: "alpha",
    started_at: new Date(Date.parse(endedAt) - 60_000).toISOString(),
    ended_at: endedAt,
    input_tokens: totalTokens,
    output_tokens: 0,
    cached_input_tokens: 0,
    cache_creation_input_tokens: 0,
    reasoning_output_tokens: 0,
    total_tokens: totalTokens,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.invoke.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useSessions", () => {
  it("publishes only the newest overlapping refresh", async () => {
    const { result } = renderHook(() => useSessions());
    let resolveOld!: (value: string) => void;
    let resolveNew!: (value: string) => void;
    const oldRead = new Promise<string>((resolve) => {
      resolveOld = resolve;
    });
    const newRead = new Promise<string>((resolve) => {
      resolveNew = resolve;
    });

    mocks.invoke.mockReturnValueOnce(oldRead).mockReturnValueOnce(newRead);

    let oldRefresh!: Promise<void>;
    let newRefresh!: Promise<void>;

    act(() => {
      oldRefresh = result.current.refresh();
      newRefresh = result.current.refresh();
    });

    await act(async () => {
      resolveNew(
        `${sessionRow("new", 200, new Date(Date.now() - 60_000).toISOString())}\n`,
      );
      await newRefresh;
    });
    expect(result.current.totals.totalTokens).toBe(200);

    await act(async () => {
      resolveOld(
        `${sessionRow("old", 100, new Date(Date.now() - 3_600_000).toISOString())}\n`,
      );
      await oldRefresh;
    });
    expect(result.current.rows.map((row) => row.id)).toEqual(["new"]);
    expect(result.current.totals.totalTokens).toBe(200);
  });

  it("resets pagination when the page size changes", () => {
    const { result } = renderHook(() => useSessions());

    act(() => result.current.setOffset(20));
    expect(result.current.offset).toBe(20);
    act(() => result.current.setPageSize(50));

    expect(result.current.pageSize).toBe(50);
    expect(result.current.offset).toBe(0);
  });

  it("recomputes the today window after midnight", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 2, 23, 59) });
    mocks.invoke.mockResolvedValue(
      `${sessionRow("today", 120, new Date(2026, 11, 2, 12).toISOString())}\n`,
    );
    const { result } = renderHook(() => useSessions());

    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.totals.sessions).toBe(1);

    vi.setSystemTime(new Date(2026, 11, 3, 0, 1));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.totals.sessions).toBe(0);
  });
});
