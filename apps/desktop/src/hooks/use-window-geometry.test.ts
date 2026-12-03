// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  availableMonitors: vi.fn(),
  win: {
    scaleFactor: vi.fn(),
    innerSize: vi.fn(),
    outerPosition: vi.fn(),
    isMaximized: vi.fn(),
    setSize: vi.fn(),
    setPosition: vi.fn(),
    maximize: vi.fn(),
    show: vi.fn(),
    onMoved: vi.fn(),
    onResized: vi.fn(),
    onCloseRequested: vi.fn(),
  },
}));

vi.mock("@tauri-apps/api/window", () => ({
  availableMonitors: mocks.availableMonitors,
  getCurrentWindow: () => mocks.win,
  LogicalSize: class {
    constructor(
      public width: number,
      public height: number,
    ) {}
  },
  PhysicalPosition: class {
    constructor(
      public x: number,
      public y: number,
    ) {}
  },
}));

import { useWindowGeometry } from "./use-window-geometry";

const KEY = "tokenusage.desktop.window";
let closeRequested: (() => void) | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  closeRequested = undefined;
  window.localStorage.clear();
  mocks.availableMonitors.mockResolvedValue([
    { position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } },
  ]);
  mocks.win.scaleFactor.mockResolvedValue(1);
  mocks.win.innerSize.mockResolvedValue({
    toLogical: () => ({ width: 1920, height: 1080 }),
  });
  mocks.win.outerPosition.mockResolvedValue({ x: 0, y: 0 });
  mocks.win.isMaximized.mockResolvedValue(false);
  mocks.win.setSize.mockResolvedValue(undefined);
  mocks.win.setPosition.mockResolvedValue(undefined);
  mocks.win.maximize.mockResolvedValue(undefined);
  mocks.win.show.mockResolvedValue(undefined);
  mocks.win.onMoved.mockResolvedValue(() => undefined);
  mocks.win.onResized.mockResolvedValue(() => undefined);
  mocks.win.onCloseRequested.mockImplementation((callback: () => void) => {
    closeRequested = callback;

    return Promise.resolve(() => undefined);
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useWindowGeometry", () => {
  it("restores size even when the saved position is off-screen", async () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        width: 400,
        height: 600,
        x: 9999,
        y: 9999,
        maximized: false,
      }),
    );
    renderHook(() => useWindowGeometry());

    await waitFor(() => expect(mocks.win.show).toHaveBeenCalled());
    expect(mocks.win.setSize).toHaveBeenCalledWith({ width: 400, height: 600 });
    expect(mocks.win.setPosition).not.toHaveBeenCalled();
  });

  it("saves on close while hidden and preserves normal size when maximized", async () => {
    vi.useFakeTimers();
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        width: 400,
        height: 600,
        x: 10,
        y: 20,
        maximized: false,
      }),
    );
    mocks.win.isMaximized.mockResolvedValue(true);
    renderHook(() => useWindowGeometry());
    await act(async () => {
      await Promise.resolve();
    });

    act(() => closeRequested?.());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(JSON.parse(window.localStorage.getItem(KEY) || "{}")).toMatchObject({
      width: 400,
      height: 600,
      maximized: true,
    });
  });
});
