import type { AchievementsPayload } from "@/lib/achievements/types";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  fetchAchievementsShared,
  invalidateAchievementsShared,
} from "@/lib/achievements/api";

function payload(marker: string): AchievementsPayload {
  return {
    generated_at: "2026-12-30T00:00:00.000Z",
    achievements: [],
    seen_through: marker,
  };
}

function response(body: AchievementsPayload): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

describe("fetchAchievementsShared", () => {
  beforeEach(() => {
    invalidateAchievementsShared();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    invalidateAchievementsShared();
    vi.unstubAllGlobals();
  });

  it("shares in-flight and settled requests for the same timezone", async () => {
    const fetchMock = vi.mocked(fetch);

    fetchMock.mockResolvedValue(response(payload("2026-12-30")));

    const first = fetchAchievementsShared({ tz: "UTC" });
    const second = fetchAchievementsShared({ tz: "UTC" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(first).resolves.toMatchObject({ seen_through: "2026-12-30" });
    await expect(second).resolves.toMatchObject({ seen_through: "2026-12-30" });
    await expect(fetchAchievementsShared({ tz: "UTC" })).resolves.toMatchObject(
      { seen_through: "2026-12-30" },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("drops settled payloads when the auth session changes", async () => {
    const fetchMock = vi.mocked(fetch);

    fetchMock
      .mockResolvedValueOnce(response(payload("account-a")))
      .mockResolvedValueOnce(response(payload("account-b")));
    await fetchAchievementsShared({ tz: "UTC" });
    invalidateAchievementsShared();

    await expect(fetchAchievementsShared({ tz: "UTC" })).resolves.toMatchObject(
      { seen_through: "account-b" },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not let an invalidated in-flight response populate the new session", async () => {
    const oldResponse = deferred<Response>();
    const fetchMock = vi.mocked(fetch);

    fetchMock
      .mockReturnValueOnce(oldResponse.promise)
      .mockResolvedValueOnce(response(payload("account-b")));

    const oldRequest = fetchAchievementsShared({ tz: "UTC" });

    invalidateAchievementsShared();
    oldResponse.resolve(response(payload("account-a")));
    await oldRequest;

    await expect(fetchAchievementsShared({ tz: "UTC" })).resolves.toMatchObject(
      { seen_through: "account-b" },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not cache failed requests", async () => {
    const fetchMock = vi.mocked(fetch);

    fetchMock
      .mockResolvedValueOnce(new Response("no", { status: 500 }))
      .mockResolvedValueOnce(response(payload("recovered")));

    await expect(fetchAchievementsShared({ tz: "UTC" })).rejects.toThrow(
      "HTTP 500",
    );
    await expect(fetchAchievementsShared({ tz: "UTC" })).resolves.toMatchObject(
      { seen_through: "recovered" },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
