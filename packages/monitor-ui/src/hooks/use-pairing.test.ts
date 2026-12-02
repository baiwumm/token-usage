// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("../transport/transport-context", () => ({
  useTransport: () => ({ invoke: mocks.invoke }),
}));

import { usePairing } from "./use-pairing";

const PAIRED_KEY = "tokenusage.desktop.paired";

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  mocks.invoke.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePairing", () => {
  it("keeps a cached pairing when the CLI is unavailable", async () => {
    window.localStorage.setItem(PAIRED_KEY, "1");
    const { result } = renderHook(() =>
      usePairing({
        cliAvailable: false,
        cliResolved: true,
        onDataChanged: () => {},
      }),
    );

    await waitFor(() => expect(result.current.gate.kind).toBe("paired"));
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("lets an authoritative status probe revoke a stale paired cache", async () => {
    window.localStorage.setItem(PAIRED_KEY, "1");
    mocks.invoke.mockResolvedValue({
      resolved: true,
      exitCode: 0,
      stdout: JSON.stringify({ device_token_set: false }),
      stderr: "",
    });
    const { result } = renderHook(() =>
      usePairing({
        cliAvailable: true,
        cliResolved: true,
        onDataChanged: () => {},
      }),
    );

    await waitFor(() => expect(result.current.gate.kind).toBe("unpaired"));
    expect(window.localStorage.getItem(PAIRED_KEY)).toBeNull();
  });

  it("ignores an approval poll that resolves after cancellation", async () => {
    let resolvePoll!: (value: unknown) => void;
    const poll = new Promise((resolve) => {
      resolvePoll = resolve;
    });

    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "device_login_start") return undefined;
      if (command === "device_login_poll") return poll;
      if (command === "device_login_cancel") return undefined;

      return undefined;
    });
    const { result } = renderHook(() =>
      usePairing({
        cliAvailable: false,
        cliResolved: true,
        onDataChanged: () => {},
      }),
    );

    await act(async () => {
      await result.current.startLogin();
    });
    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.some(
          ([command]) => command === "device_login_poll",
        ),
      ).toBe(true),
    );

    await act(async () => {
      await result.current.cancelLogin();
      resolvePoll({ running: false, exitCode: 0, code: null, outputTail: "" });
      await poll;
    });

    expect(result.current.login).toEqual({ kind: "idle" });
    expect(
      mocks.invoke.mock.calls.some(([command]) => command === "run_cli"),
    ).toBe(false);
  });
});
