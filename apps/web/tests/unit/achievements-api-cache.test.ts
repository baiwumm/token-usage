import type { AchievementsPayload } from "@/lib/achievements/types";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function payload(
  generatedAt: string,
  seenThrough: string | null,
): AchievementsPayload {
  return {
    generated_at: generatedAt,
    achievements: [],
    seen_through: seenThrough,
  };
}

function response(body: AchievementsPayload): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

async function loadApi() {
  return import("@/lib/achievements/api");
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("achievement shared request cache", () => {
  it("does not let a pre-invalidation GET satisfy or populate the next read", async () => {
    const oldResponse = deferred<Response>();
    const oldPayload = payload("2026-12-30T10:00:00.000Z", null);
    const freshPayload = payload("2026-12-30T10:00:01.000Z", "2026-12-30");
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => oldResponse.promise)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ seen_through: "2026-12-30" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(response(freshPayload));

    vi.stubGlobal("fetch", fetchMock);
    const api = await loadApi();

    const oldRead = api.fetchAchievementsShared({ tz: "UTC" });
    const concurrentRead = api.fetchAchievementsShared({ tz: "UTC" });

    expect(concurrentRead).toBe(oldRead);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(api.markAchievementsSeen("2026-12-30")).resolves.toBe(
      "2026-12-30",
    );
    oldResponse.resolve(response(oldPayload));
    // The original caller is retried too; it must never render the stale
    // seen-water mark that existed before the POST completed.
    await expect(oldRead).resolves.toEqual(freshPayload);

    await expect(api.fetchAchievementsShared({ tz: "UTC" })).resolves.toEqual(
      freshPayload,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // The post-invalidation response is cached normally.
    await expect(api.fetchAchievementsShared({ tz: "UTC" })).resolves.toEqual(
      freshPayload,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("dedupes concurrent reads and caches a completed unchanged-generation read", async () => {
    const firstResponse = deferred<Response>();
    const firstPayload = payload("2026-12-30T10:00:00.000Z", "2026-12-29");
    const fetchMock = vi.fn(() => firstResponse.promise);

    vi.stubGlobal("fetch", fetchMock);
    const api = await loadApi();

    const firstRead = api.fetchAchievementsShared({ tz: "UTC" });
    const concurrentRead = api.fetchAchievementsShared({ tz: "UTC" });

    expect(concurrentRead).toBe(firstRead);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    firstResponse.resolve(response(firstPayload));
    await expect(firstRead).resolves.toEqual(firstPayload);
    await expect(concurrentRead).resolves.toEqual(firstPayload);
    await expect(api.fetchAchievementsShared({ tz: "UTC" })).resolves.toEqual(
      firstPayload,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not let an older failed read evict a newer cached payload", async () => {
    const oldResponse = deferred<Response>();
    const freshPayload = payload("2026-12-30T10:00:01.000Z", "2026-12-30");
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => oldResponse.promise)
      .mockResolvedValueOnce(response(freshPayload));

    vi.stubGlobal("fetch", fetchMock);
    const api = await loadApi();

    const oldRead = api.fetchAchievementsShared({ tz: "UTC" });
    const oldFailure = expect(oldRead).rejects.toThrow("old request failed");

    api.invalidateAchievementsShared();

    await expect(api.fetchAchievementsShared({ tz: "UTC" })).resolves.toEqual(
      freshPayload,
    );
    oldResponse.reject(new Error("old request failed"));
    await oldFailure;

    await expect(api.fetchAchievementsShared({ tz: "UTC" })).resolves.toEqual(
      freshPayload,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
