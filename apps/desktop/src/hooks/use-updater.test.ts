// @vitest-environment jsdom

import { StrictMode, createElement, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getVersion: vi.fn(),
  check: vi.fn(),
  relaunch: vi.fn(),
  downloadAndInstall: vi.fn(),
  toast: Object.assign(vi.fn(), { update: vi.fn(), danger: vi.fn() }),
}));

vi.mock("@tauri-apps/api/app", () => ({ getVersion: mocks.getVersion }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("@heroui/react", () => ({ toast: mocks.toast }));

import { useUpdater } from "./use-updater";

function strictModeWrapper({ children }: { children: ReactNode }) {
  return createElement(StrictMode, null, children);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.getVersion.mockResolvedValue("0.5.0");
  mocks.check.mockResolvedValue(null);
  mocks.relaunch.mockResolvedValue(undefined);
  mocks.downloadAndInstall.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useUpdater", () => {
  it("keeps the silent startup check alive after the version probe resolves", async () => {
    const { result } = renderHook(() => useUpdater(), {
      wrapper: strictModeWrapper,
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.currentVersion).toBe("0.5.0");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });

    expect(mocks.check).toHaveBeenCalledTimes(1);
    expect(mocks.downloadAndInstall).not.toHaveBeenCalled();
    expect(mocks.relaunch).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
  });

  it("installs and relaunches only for an explicit install request", async () => {
    mocks.check.mockResolvedValue({
      version: "0.6.0",
      downloadAndInstall: mocks.downloadAndInstall,
    });
    const { result } = renderHook(() => useUpdater());

    await act(async () => {
      await result.current.checkForUpdates(true);
    });

    expect(mocks.downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(mocks.relaunch).toHaveBeenCalledTimes(1);
    expect(result.current.availableVersion).toBe("0.6.0");
    expect(result.current.status).toBe("idle");
  });
});
