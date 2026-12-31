"use client";

// Dashboard data cache behind the data-version gate (2026-11-01 operator
// plan). The seven heavy contract fetches are skipped whenever GET
// /api/app/data-version reports the same change signal as the cached load —
// the created_at of the latest non-empty sync run (server clock). Payloads
// are keyed by filter set (range/tz/device/source) and per signed-in user (JWT sub —
// never the token itself), stored in an in-memory map mirrored to
// sessionStorage so a reload (the exact case the gate exists for) still hits.
//
// Every failure fails open: an unavailable storage, a quota overflow or an
// unreadable entry simply means "no cache" and the caller fetches normally.

import type { Filters } from "./filters";
import type { AchievementsPayload } from "@/lib/achievements/types";
import type {
  AccountSummary,
  DashboardPayload,
  HeatmapPayload,
  ModelBreakdownSource,
  MonthlyPoint,
  SeriesPoint,
} from "@/lib/dashboard/api";

export interface DashboardPayloads {
  summary: AccountSummary;
  dashboard: DashboardPayload;
  daily: SeriesPoint[];
  monthly: MonthlyPoint[];
  heatmap: HeatmapPayload;
  breakdown: ModelBreakdownSource[];
  achievements: AchievementsPayload;
}

/** Bump whenever the persisted payload shape or interpretation changes. */
export const DASHBOARD_CACHE_SCHEMA = 2;
/** A reload may reuse a snapshot briefly, but never across a stale session. */
export const DASHBOARD_CACHE_MAX_AGE_MS = 15 * 60_000;
/** Tolerate small device-clock jumps without accepting far-future entries. */
const MAX_FUTURE_SKEW_MS = 5 * 60_000;

interface StoredEntry {
  schema: number;
  version: string;
  savedAt: number;
  payloads: DashboardPayloads;
  achievementGeneration?: number;
}

type CacheStore = Record<string, Record<string, StoredEntry>>;

const STORAGE_KEY = "token-usage.dashboard-cache";
/** Keep well under the ~5 MB per-origin sessionStorage quota. */
const MAX_PERSIST_BYTES = 3 * 1024 * 1024;
/** Filter sets kept per user; the oldest savedAt is evicted beyond this. */
const MAX_ENTRIES_PER_USER = 4;

const memory = new Map<string, Map<string, StoredEntry>>();

function safeSessionStorage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;

    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Cache key for one filter set; any part changing means a different cache.
 * Takes only the fields it reads (the resolved timezone comes separately), so
 * loadAll's hook dependencies can list exactly these.
 */
export function dashboardFilterCacheKey(
  filters: Pick<Filters, "range" | "from" | "to" | "deviceId"> &
    Partial<Pick<Filters, "sources">>,
  timezone: string,
): string {
  const parts = [
    filters.range,
    filters.from,
    filters.to,
    timezone,
    filters.deviceId,
  ];
  const sources = [...(filters.sources ?? [])].sort().join(",");

  if (sources) parts.push(sources);

  return parts.join("|");
}

/**
 * Per-user cache namespace from the session's access token: the JWT `sub`
 * claim (the auth user id). The raw token is never stored; when the token is
 * not a decodable JWT a cheap non-crypto hash stands in so two accounts in
 * one tab still get separate namespaces.
 */
export function dashboardUserCacheKey(token: string): string {
  try {
    const segment = token.split(".")[1];

    if (segment) {
      const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
      const json = JSON.parse(atob(base64)) as { sub?: unknown };

      if (typeof json.sub === "string" && json.sub) return json.sub;
    }
  } catch {
    // fall through to the hash
  }

  let hash = 5381;

  for (let index = 0; index < token.length; index += 1) {
    hash = ((hash << 5) + hash + token.charCodeAt(index)) | 0;
  }

  return `t${hash.toString(36)}`;
}

const ARRAY_PAYLOADS = ["daily", "monthly", "breakdown"] as const;
const OBJECT_PAYLOADS = [
  "summary",
  "dashboard",
  "heatmap",
  "achievements",
] as const;

/** Runtime shape check — a type assertion alone lets a corrupted entry
 *  hydrate seven broken payloads and white-screen the dashboard. */
function isStoredEntry(value: unknown): value is StoredEntry {
  if (value == null || typeof value !== "object") return false;
  const entry = value as Partial<StoredEntry>;

  if (
    entry.schema !== DASHBOARD_CACHE_SCHEMA ||
    typeof entry.version !== "string" ||
    typeof entry.savedAt !== "number" ||
    !Number.isFinite(entry.savedAt)
  ) {
    return false;
  }
  const payloads = entry.payloads;

  if (payloads == null || typeof payloads !== "object") return false;
  const record = payloads as unknown as Record<string, unknown>;

  return (
    ARRAY_PAYLOADS.every((key) => Array.isArray(record[key])) &&
    OBJECT_PAYLOADS.every(
      (key) =>
        record[key] != null &&
        typeof record[key] === "object" &&
        !Array.isArray(record[key]),
    )
  );
}

function isFreshEntry(entry: StoredEntry, now = Date.now()): boolean {
  const age = now - entry.savedAt;

  return age >= -MAX_FUTURE_SKEW_MS && age <= DASHBOARD_CACHE_MAX_AGE_MS;
}

function readStore(store: Storage | null): CacheStore {
  if (store == null) return {};

  try {
    const raw = store.getItem(STORAGE_KEY);

    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);

    if (parsed == null || typeof parsed !== "object") return {};
    const clean: CacheStore = {};

    for (const [userKey, entries] of Object.entries(parsed)) {
      if (entries == null || typeof entries !== "object") continue;
      const valid: Record<string, StoredEntry> = {};
      const now = Date.now();

      for (const [filterKey, entry] of Object.entries(entries)) {
        if (isStoredEntry(entry) && isFreshEntry(entry, now)) {
          valid[filterKey] = entry;
        }
      }
      if (Object.keys(valid).length > 0) clean[userKey] = valid;
    }

    return clean;
  } catch {
    return {};
  }
}

function writeStore(store: Storage, value: CacheStore): void {
  try {
    const raw = JSON.stringify(value);

    // Too big to persist (heavy accounts): keep the memory copy only and
    // remove the old snapshot so an older payload cannot resurface on reload.
    if (raw.length > MAX_PERSIST_BYTES) {
      store.removeItem(STORAGE_KEY);

      return;
    }
    store.setItem(STORAGE_KEY, raw);
  } catch {
    // Quota or privacy-mode failures just mean no persistence.
  }
}

function userMap(userKey: string): Map<string, StoredEntry> {
  let map = memory.get(userKey);

  if (!map) {
    map = new Map();
    memory.set(userKey, map);
  }

  return map;
}

/**
 * Cached payloads for (user, filter set) — but only when the stored load saw
 * exactly `version` as its change signal; anything else reads as a miss.
 */
export function readDashboardCache(
  userKey: string,
  filterKey: string,
  version: string,
  store: Storage | null = safeSessionStorage(),
  achievementGeneration?: number,
): DashboardPayloads | null {
  const memoryHit = userMap(userKey).get(filterKey);

  if (memoryHit) {
    if (!isStoredEntry(memoryHit) || !isFreshEntry(memoryHit)) {
      userMap(userKey).delete(filterKey);

      return null;
    }

    return memoryHit.version === version &&
      (achievementGeneration === undefined ||
        memoryHit.achievementGeneration === achievementGeneration)
      ? memoryHit.payloads
      : null;
  }

  const persisted = readStore(store)[userKey]?.[filterKey];

  if (!isStoredEntry(persisted) || !isFreshEntry(persisted)) return null;

  userMap(userKey).set(filterKey, persisted);

  return persisted.version === version &&
    (achievementGeneration === undefined ||
      persisted.achievementGeneration === achievementGeneration)
    ? persisted.payloads
    : null;
}

/** Store a finished load; memory always, sessionStorage best-effort. */
export function writeDashboardCache(
  userKey: string,
  filterKey: string,
  version: string,
  payloads: DashboardPayloads,
  store: Storage | null = safeSessionStorage(),
  achievementGeneration?: number,
): void {
  const entry: StoredEntry = {
    schema: DASHBOARD_CACHE_SCHEMA,
    version,
    savedAt: Date.now(),
    payloads,
    ...(achievementGeneration === undefined ? {} : { achievementGeneration }),
  };

  const map = userMap(userKey);
  const now = Date.now();

  for (const [key, candidate] of map) {
    if (!isFreshEntry(candidate, now)) map.delete(key);
  }

  map.delete(filterKey); // re-insert below so Map order tracks recency
  map.set(filterKey, entry);

  while (map.size > MAX_ENTRIES_PER_USER) {
    const oldest = map.keys().next().value;

    if (oldest == null) break;
    map.delete(oldest);
  }

  if (store == null) return;

  const persisted = readStore(store);

  // The in-memory map is the source of truth (evictions included); the
  // persisted copy is rebuilt from it so evicted entries cannot resurface
  // from an older snapshot.
  writeStore(store, {
    ...persisted,
    [userKey]: Object.fromEntries(map),
  });
}
