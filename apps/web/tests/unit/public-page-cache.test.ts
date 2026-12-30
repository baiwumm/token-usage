import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("public page cache", () => {
  it("expires entries after the short public TTL", async () => {
    const cache = await import("@/lib/public-page/cache");
    const promise = Promise.resolve("payload");

    cache.setPublicPageCache("owner", promise);
    expect(cache.getPublicPageCache("owner")).toBe(promise);

    vi.advanceTimersByTime(cache.PUBLIC_PAGE_CACHE_TTL_MS + 1);
    expect(cache.getPublicPageCache("owner")).toBeNull();
  });

  it("bounds entries and evicts the least recently used owner", async () => {
    const cache = await import("@/lib/public-page/cache");
    const first = Promise.resolve("first");

    for (
      let index = 0;
      index < cache.PUBLIC_PAGE_CACHE_MAX_ENTRIES;
      index += 1
    ) {
      cache.setPublicPageCache(
        `owner-${index}`,
        index === 0 ? first : Promise.resolve(String(index)),
      );
    }
    expect(cache.getPublicPageCache("owner-0")).toBe(first);
    cache.setPublicPageCache("new-owner", Promise.resolve("new"));

    expect(cache.getPublicPageCache("owner-1")).toBeNull();
    expect(cache.getPublicPageCache("owner-0")).toBe(first);
    expect(cache.getPublicPageCache("new-owner")).not.toBeNull();
  });

  it("does not pin rejected loads", async () => {
    const cache = await import("@/lib/public-page/cache");
    const rejected = Promise.reject(new Error("load failed"));

    cache.setPublicPageCache("owner", rejected);
    await Promise.resolve();

    expect(cache.getPublicPageCache("owner")).toBeNull();
  });
});
