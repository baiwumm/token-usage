// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCliLatest } from "./use-cli-latest";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useCliLatest", () => {
  it("reports an outdated CLI and resets when the installed version changes", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ version: "1.2.0" }),
    });
    const { result, rerender } = renderHook(
      ({ installed }: { installed: string | null }) => useCliLatest(installed),
      { initialProps: { installed: "1.0.0" as string | null } },
    );

    await act(async () => {
      await result.current.check();
    });
    expect(result.current.state).toEqual({
      kind: "outdated",
      version: "1.2.0",
    });

    rerender({ installed: "1.2.0" });
    expect(result.current.state).toEqual({ kind: "idle" });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ version: "1.2.0" }),
    });
    await act(async () => {
      await result.current.check();
    });
    expect(result.current.state).toEqual({ kind: "latest" });
  });

  it("degrades malformed registry responses to an error and skips uninstalled CLIs", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ version: "" }),
    });
    const { result, rerender } = renderHook(
      ({ installed }: { installed: string | null }) => useCliLatest(installed),
      { initialProps: { installed: "1.0.0" as string | null } },
    );

    await act(async () => {
      await result.current.check();
    });
    expect(result.current.state).toEqual({ kind: "error" });

    rerender({ installed: null });
    await act(async () => {
      await result.current.check();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
