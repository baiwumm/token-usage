import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DASHBOARD_REQUEST_TIMEOUT_MS,
  fetchDataVersion,
  fetchHourly,
  fetchSummary,
} from "@/lib/dashboard/api";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function requestSignal(fetchMock: ReturnType<typeof vi.fn>): AbortSignal {
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;

  if (!(init?.signal instanceof AbortSignal)) {
    throw new Error("expected an AbortSignal");
  }

  return init.signal;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("dashboard request cancellation", () => {
  it("forwards caller cancellation without leaking it into the query", async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ from: "2026-12-01", to: "2026-12-30" }),
      );

    vi.stubGlobal("fetch", fetchMock);

    await fetchSummary("test-token", {
      fromDay: "2026-12-01",
      toDay: "2026-12-30",
      signal: controller.signal,
    });

    const signal = requestSignal(fetchMock);

    expect(fetchMock.mock.calls[0]?.[0]).not.toContain("signal");
    expect(signal).not.toBe(controller.signal);
    expect(signal.aborted).toBe(false);
    controller.abort();
    expect(signal.aborted).toBe(true);
  });

  it("forwards caller cancellation to the data-version gate", async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ version: "2026-12-30T10:00:00.000Z" }));

    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchDataVersion(controller.signal)).resolves.toBe(
      "2026-12-30T10:00:00.000Z",
    );

    const signal = requestSignal(fetchMock);

    expect(signal.aborted).toBe(false);
    controller.abort();
    expect(signal.aborted).toBe(true);
  });

  it("rejects an already-aborted version request", async () => {
    const controller = new AbortController();
    const reason = new DOMException("superseded", "AbortError");

    controller.abort(reason);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(reason));

    await expect(fetchDataVersion(controller.signal)).rejects.toBe(reason);
  });

  it("forwards caller cancellation to hourly detail requests", async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ day: "2026-12-30", data: [] }));

    vi.stubGlobal("fetch", fetchMock);

    await fetchHourly("test-token", {
      day: "2026-12-30",
      signal: controller.signal,
    });

    const signal = requestSignal(fetchMock);

    expect(signal.aborted).toBe(false);
    controller.abort();
    expect(signal.aborted).toBe(true);
  });

  it("bounds GET requests with the default timeout", async () => {
    const timeout = new AbortController();
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(timeout.signal);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ from: "2026-12-01", to: "2026-12-30" }),
      );

    vi.stubGlobal("fetch", fetchMock);

    await fetchSummary("test-token", {
      fromDay: "2026-12-01",
      toDay: "2026-12-30",
    });

    expect(timeoutSpy).toHaveBeenCalledWith(DASHBOARD_REQUEST_TIMEOUT_MS);
    expect(requestSignal(fetchMock).aborted).toBe(false);
    timeout.abort(new DOMException("timed out", "TimeoutError"));
    expect(requestSignal(fetchMock).aborted).toBe(true);
  });

  it("lets caller abort win over the timeout signal", async () => {
    const timeout = new AbortController();
    const caller = new AbortController();
    const reason = new DOMException("superseded", "AbortError");

    vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => reject(init.signal?.reason),
            { once: true },
          );
        });
      }),
    );

    const pending = fetchSummary("test-token", {
      fromDay: "2026-12-01",
      toDay: "2026-12-30",
      signal: caller.signal,
    });

    caller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });
});
