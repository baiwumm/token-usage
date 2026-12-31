// Short-lived single-flight for /u/<token> (docs/badge.md §4.7). Shared with
// the badge loader through an explicit invalidation call — this module has no
// imports of its own, so the two data layers cannot form a cycle.

export const PUBLIC_PAGE_CACHE_TTL_MS = 60_000;
/** Bound cold public traffic so unauthenticated requests cannot grow RAM. */
export const PUBLIC_PAGE_CACHE_MAX_ENTRIES = 64;

type Entry = { expiresAt: number; promise: Promise<unknown> };
const cache = new Map<string, Entry>();

function pruneExpired(now: number): void {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
}

/** One payload per owner now that both sections are always on. */
export function publicPageCacheKey(userId: string, generation: number): string {
  return `${userId}|public-page|g${generation}`;
}

export function getPublicPageCache<T>(key: string): Promise<T> | null {
  pruneExpired(Date.now());
  const hit = cache.get(key);

  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);

    return null;
  }

  // Map order is recency order; refresh it so hot public pages survive the cap.
  cache.delete(key);
  cache.set(key, hit);

  return hit.promise as Promise<T>;
}

export function setPublicPageCache<T>(key: string, promise: Promise<T>): void {
  const now = Date.now();

  pruneExpired(now);
  cache.delete(key);
  while (cache.size >= PUBLIC_PAGE_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;

    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  cache.set(key, { expiresAt: now + PUBLIC_PAGE_CACHE_TTL_MS, promise });
  // A failed load must not pin its rejection for the whole TTL.
  promise.catch(() => {
    const entry = cache.get(key);

    if (entry?.promise === promise) cache.delete(key);
  });
}

export function invalidatePublicPageData(userId?: string): void {
  if (userId == null) {
    cache.clear();

    return;
  }
  for (const key of [...cache.keys()]) {
    if (key.startsWith(`${userId}|public-page`)) cache.delete(key);
  }
}
