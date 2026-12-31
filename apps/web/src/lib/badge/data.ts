// Aggregation for the public badge and the /u page (docs/badge.md §4).
//
// The badge shows what the dashboard shows. Account badges aggregate the
// account snapshot's canonicalRows (active devices only, Cursor deduped,
// Trae CN from session states) and cost each row with rowCost — the
// dashboard's read-time pricing, which only trusts stored costs for
// grok/cline (2026-11-02 operator call: stored costs are 0 for collector
// rows). Repo badges read the sessions the Sessions page would list and price
// their per-model entries through the same engine. Both loads reuse the
// dashboard's single-flighted snapshot loaders — no second full-pull path.
//
// A small single-flight sits on top keyed by (user, scope, project, range)
// per §8; style/theme only affect rendering. Config mutations from
// /api/app/badge call invalidateBadgeData. Tests opt out via the shared
// TOKEN_USAGE_USAGE_CACHE=off convention.

import type { RestRow } from "@/lib/api/supabase-rest";
import type {
  BadgeData,
  BadgeModel,
  BadgeRange,
  BadgeSource,
  BadgeStyle,
  BadgeTheme,
} from "./types";

import { loadAccountUsage, loadSessionRows } from "@/lib/api/account-data";
import { loadDatasetGeneration } from "@/lib/api/dataset-generation";
import { secretKey, select, supabaseUrl } from "@/lib/api/supabase-rest";
import { rowCost, zonedDayKey } from "@/lib/account/series";
import { normalizeProjectKey } from "@/lib/ingest/normalize";
import { ModelDisplayName, modelGroupKey } from "@/lib/model-names";
import { computeRowCost } from "@/lib/pricing";
import { invalidatePublicPageData } from "@/lib/public-page/cache";
import { sourceDisplayLabel } from "@/lib/sources";

const DAY_MS = 86_400_000;
const SERIES_DAYS = 30;
const TOP_MODELS = 5;
const TOP_SOURCES = 5;
const ALL_RANGE_FLOOR = "2000-01-01T00:00:00.000Z";
const TTL_MS = 10_000;
// §5.2: avatars are inlined into the SVG, so they are cached far longer than
// the aggregates — a new upload shows up within this window.
const AVATAR_TTL_MS = 5 * 60_000;
const MAX_AVATAR_BYTES = 512 * 1024;
const AVATAR_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const AVATAR_BUCKET_PATH = "/storage/v1/object/public/avatars/";

export type BadgeOwnerConfig = {
  displayName: string;
  timezone: string;
};

function n0(value: unknown): number {
  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : 0;
}

// §3.4: the owner timezone buckets active days; an invalid stored zone falls
// back to UTC inside zonedDayKey, so the badge never depends on server tz.
function dayKeyAt(instant: unknown, timeZone: string): string | null {
  const ms = Date.parse(String(instant ?? ""));

  return Number.isFinite(ms) ? zonedDayKey(new Date(ms), { timeZone }) : null;
}

function shiftDayKey(dayKey: string, days: number): string {
  const shifted = Date.parse(`${dayKey}T00:00:00Z`) + days * DAY_MS;

  return new Date(shifted).toISOString().slice(0, 10);
}

type Aggregation = {
  tokens: number;
  costUsd: number;
  sourceTokens: Map<string, number>;
  models: Map<string, { names: ModelDisplayName; tokens: number }>;
  days: Map<string, number>;
};

function emptyAggregation(): Aggregation {
  return {
    tokens: 0,
    costUsd: 0,
    sourceTokens: new Map(),
    models: new Map(),
    days: new Map(),
  };
}

function addModelEntry(
  agg: Aggregation,
  rawModel: string,
  tokens: number,
): void {
  const key = modelGroupKey(rawModel);
  let entry = agg.models.get(key);

  if (!entry) {
    entry = { names: new ModelDisplayName(), tokens: 0 };
    agg.models.set(key, entry);
  }
  entry.names.add(rawModel, tokens);
  entry.tokens += tokens;
}

function dayBucket(agg: Aggregation, day: string | null, tokens: number): void {
  if (!day) return;
  agg.days.set(day, (agg.days.get(day) ?? 0) + tokens);
}

/**
 * Shared day bucketing (§4.7): the badge's 30-day sparkline series and the
 * public page's full-history heatmap both derive from this one function, so
 * the two can never disagree on what "a day" or "a token" is.
 */
export function dayTotalsFromHourly(
  rows: Record<string, unknown>[],
  timeZone: string,
): Map<string, number> {
  const days = new Map<string, number>();

  for (const row of rows) {
    const day = dayKeyAt(row.hour_start, timeZone);

    if (!day) continue;
    days.set(day, (days.get(day) ?? 0) + n0(row.total_tokens));
  }

  return days;
}

function aggregateHourly(
  rows: Record<string, unknown>[],
  timeZone: string,
): Aggregation {
  const agg = emptyAggregation();

  for (const row of rows) {
    const tokens = n0(row.total_tokens);

    agg.tokens += tokens;
    // Dashboard parity: the same per-row read-time cost summarizeRows uses.
    agg.costUsd += rowCost(row);
    const source = String(row.source ?? "").trim() || "unknown";

    agg.sourceTokens.set(source, (agg.sourceTokens.get(source) ?? 0) + tokens);
    addModelEntry(agg, String(row.model ?? ""), tokens);
  }
  agg.days = dayTotalsFromHourly(rows, timeZone);

  return agg;
}

// The sessions the Sessions page would list (docs/cli-contract.md §2.7 read
// face): active devices only, account-level sources never.
function visibleSessions(sessions: RestRow[], devices: RestRow[]): RestRow[] {
  const active = new Set(
    devices
      .filter((device) => !device.revoked_at)
      .map((device) => String(device.id)),
  );

  return sessions.filter((row) => {
    const source = String(row.source ?? "");

    return (
      active.has(String(row.device_id ?? "")) &&
      source !== "cursor" &&
      source !== "trae-cn" &&
      source !== "freebuff"
    );
  });
}

// §4.2: repo cost is priced per model entry through the shared engine — the
// same treatment as the dashboard's session detail. Sessions carry no stored
// cost column, and per the contract's pricing note (docs/cli-contract.md §2.7,
// 2026-10-27 decision b) the per-model entries carry no pricing-time context:
// DeepSeek always prices at peak here, exactly as the Sessions view shows. An
// unparseable hour_start makes isDeepSeekOffPeak return false, so omitting the
// key (not passing ended_at, which used to halve Beijing weekends) keeps the
// two surfaces identical.
function sessionCostUsd(session: Record<string, unknown>): number {
  const entries = Array.isArray(session.models) ? session.models : [];

  if (entries.length === 0) return 0;
  let sum = 0;

  for (const entry of entries) {
    const model = (entry ?? {}) as Record<string, unknown>;

    sum += computeRowCost({
      source: session.source,
      model: model.model,
      input_tokens: model.input_tokens,
      cached_input_tokens: model.cached_input_tokens,
      cache_creation_input_tokens: model.cache_creation_input_tokens,
      output_tokens: model.output_tokens,
      reasoning_output_tokens: model.reasoning_output_tokens,
      total_tokens: model.total_tokens,
      total_cost_usd: 0,
    });
  }

  return sum;
}

function aggregateSessions(
  rows: Record<string, unknown>[],
  timeZone: string,
): Aggregation {
  const agg = emptyAggregation();

  for (const session of rows) {
    const tokens = n0(session.total_tokens);

    agg.tokens += tokens;
    agg.costUsd += sessionCostUsd(session);
    const source = String(session.source ?? "").trim() || "unknown";

    agg.sourceTokens.set(source, (agg.sourceTokens.get(source) ?? 0) + tokens);
    const entries = Array.isArray(session.models) ? session.models : [];

    for (const entry of entries) {
      const model = (entry ?? {}) as Record<string, unknown>;

      addModelEntry(agg, String(model.model ?? ""), n0(model.total_tokens));
    }
    dayBucket(agg, dayKeyAt(session.ended_at, timeZone), tokens);
  }

  return agg;
}

function buildSources(agg: Aggregation): BadgeSource[] {
  return [...agg.sourceTokens.entries()]
    .map(([key, tokens]) => ({
      key,
      label: sourceDisplayLabel(key),
      tokens,
      share: agg.tokens > 0 ? tokens / agg.tokens : 0,
    }))
    .filter((source) => source.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens || (a.key < b.key ? -1 : 1))
    .slice(0, TOP_SOURCES);
}

function buildModels(agg: Aggregation): BadgeModel[] {
  return [...agg.models.entries()]
    .map(([key, entry]) => ({
      key,
      label: entry.names.resolve(),
      tokens: entry.tokens,
    }))
    .sort((a, b) => b.tokens - a.tokens || (a.key < b.key ? -1 : 1))
    .slice(0, TOP_MODELS);
}

// §4.6: the series is always the last 30 owner-tz calendar days, ascending,
// zero-filled.
function buildSeries(agg: Aggregation, timeZone: string, now: Date): number[] {
  const toDay =
    zonedDayKey(now, { timeZone }) ?? now.toISOString().slice(0, 10);
  const series: number[] = [];

  for (let offset = SERIES_DAYS - 1; offset >= 0; offset -= 1) {
    series.push(agg.days.get(shiftDayKey(toDay, -offset)) ?? 0);
  }

  return series;
}

async function buildBadgeData(
  userId: string,
  config: BadgeOwnerConfig,
  scope: "user" | "repo",
  project: string | null,
  range: BadgeRange,
): Promise<BadgeData> {
  const now = new Date();
  const timeZone = config.timezone || "UTC";
  // Loaded once per build: both scopes render the same owner avatar, and the
  // renderer stays a pure function of the returned data.
  const avatarDataUri = await loadBadgeAvatar(userId);

  if (scope === "repo") {
    const { fromIso, toIso } = repoBadgeWindow(now, range);
    const { sessions, devices } = await loadSessionRows(userId, fromIso, toIso);
    // §4.2: exact match on the normalized project_key; empty-keyed historical
    // sessions can never equal a requested name, so they drop out here.
    const rows = visibleSessions(sessions, devices).filter(
      (row) => row.project_key === project,
    );
    const agg = aggregateSessions(rows, timeZone);

    return {
      scope,
      project,
      displayName: config.displayName,
      range,
      totals: {
        tokens: agg.tokens,
        costUsd: agg.costUsd,
        activeDays: agg.days.size,
      },
      sources: buildSources(agg),
      models: buildModels(agg),
      avatarDataUri,
      series: buildSeries(agg, timeZone, now),
    };
  }

  const usage = await loadAccountUsage(userId);
  // §4.1 dashboard parity: the snapshot's canonical rows. §4.4's 30d window
  // is a rolling cutoff from the request instant (cache-TTL drift is an
  // implementation detail).
  const cutoffMs = now.getTime() - SERIES_DAYS * DAY_MS;
  const rows =
    range === "30d"
      ? usage.canonicalRows.filter(
          (row) => Date.parse(String(row.hour_start ?? "")) >= cutoffMs,
        )
      : usage.canonicalRows;
  const agg = aggregateHourly(rows, timeZone);

  return {
    scope,
    project: null,
    displayName: config.displayName,
    range,
    totals: {
      tokens: agg.tokens,
      costUsd: agg.costUsd,
      activeDays: agg.days.size,
    },
    sources: buildSources(agg),
    models: buildModels(agg),
    // Both scopes render the same owner avatar (§5.2). The account branch used
    // to drop it, so only repo badges showed the picture (operator report
    // 2026-11-03).
    avatarDataUri,
    series: buildSeries(agg, timeZone, now),
  };
}

/**
 * Session window for repo badges (pure, unit-tested). Day-bucketed to UTC
 * day boundaries (T3.2, audit 2026-12-01): the previous millisecond-precision
 * window minted a fresh `loadSessionRows` cache key per request, so the 10s
 * read-face cache never hit and every cold public badge re-scanned the
 * session table. Same keying as `knownProjectsWindowEnd` — the end rides two
 * UTC days ahead so sessions finishing "tomorrow" stay inside, and a 30d
 * floor parks on a UTC midnight. One key per (range, UTC day).
 */
export function repoBadgeWindow(now: Date, range: BadgeRange) {
  const dayStartUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const toIso = new Date(dayStartUtc + 2 * DAY_MS).toISOString();
  const fromIso =
    range === "30d"
      ? new Date(dayStartUtc - SERIES_DAYS * DAY_MS).toISOString()
      : ALL_RANGE_FLOOR;

  return { fromIso, toIso };
}

type CacheEntry = {
  expiresAt: number;
  promise: Promise<BadgeData>;
};

const cache = new Map<string, CacheEntry>();

// Cache eviction (T3.1, audit 2026-12-01): expired entries used to linger
// until the same key was re-hit, and avatar entries can pin a ~512 KB data
// URI each. Sweep expired keys and bound the entry count on access (same
// shape as account-data.ts's pruneCache). Under a flood the size cap may
// evict a fresh in-flight entry — the fail-safe direction is a refetch.
function pruneBadgeCache<T extends { expiresAt: number }>(
  cacheMap: Map<string, T>,
  now: number,
  maxEntries: number,
): void {
  for (const [key, entry] of cacheMap) {
    if (entry.expiresAt <= now) cacheMap.delete(key);
  }
  while (cacheMap.size > maxEntries) {
    const oldest = cacheMap.keys().next().value;

    if (oldest === undefined) break;
    cacheMap.delete(oldest);
  }
}

function badgeCacheDisabled(): boolean {
  return process.env.TOKEN_USAGE_USAGE_CACHE === "off";
}

export function invalidateBadgeData(userId?: string): void {
  // §3.5: a config change also drops the public page's section cache, so a
  // freshly enabled heatmap/achievement wall is visible on the next request.
  invalidatePublicPageData(userId);
  if (userId == null) {
    cache.clear();
    avatarCache.clear();
    knownProjectsCache.clear();

    return;
  }
  for (const key of [...cache.keys()]) {
    if (key.startsWith(`badge|${userId}|`)) cache.delete(key);
  }
  for (const key of [...avatarCache.keys()]) {
    if (key.startsWith(`${userId}|`)) avatarCache.delete(key);
  }
  for (const key of [...knownProjectsCache.keys()]) {
    if (key.startsWith(`${userId}|`)) knownProjectsCache.delete(key);
  }
}

export async function loadBadgeData(
  userId: string,
  config: BadgeOwnerConfig,
  scope: "user" | "repo",
  project: string | null,
  range: BadgeRange,
): Promise<BadgeData> {
  if (badgeCacheDisabled()) {
    return buildBadgeData(userId, config, scope, project, range);
  }

  const generation = await loadDatasetGeneration();
  const key = `badge|${userId}|g${generation}|${scope}|${project ?? ""}|${range}`;
  const now = Date.now();

  pruneBadgeCache(cache, now, 256);
  const hit = cache.get(key);

  if (hit && hit.expiresAt > now) return hit.promise;

  const promise = buildBadgeData(userId, config, scope, project, range);

  // A failed load must not pin its rejection for the TTL window.
  promise.catch(() => {
    const entry = cache.get(key);

    if (entry?.promise === promise) cache.delete(key);
  });
  cache.set(key, { expiresAt: now + TTL_MS, promise });

  return promise;
}

// §4.2: whitelist comparison happens on normalized keys (basename, both
// separators, control chars stripped) — the same normalizer ingest applies.
export function normalizeBadgeProject(value: unknown): string | null {
  return normalizeProjectKey(value);
}

export function normalizeBadgeAllowlist(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const items: string[] = [];

  for (const entry of value) {
    const key = normalizeBadgeProject(entry);

    if (key && !items.includes(key)) items.push(key);
  }

  return items;
}

// §3.4: valid IANA name as-is, anything else (including empty) back to UTC.
export function normalizeBadgeTimezone(value: unknown): string {
  const raw = String(value ?? "").trim();

  if (!raw) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: raw });

    return raw;
  } catch {
    return "UTC";
  }
}

const MAX_KNOWN_PROJECTS = 200;

const STYLES: readonly BadgeStyle[] = ["panel", "compact", "sparkline"];
const THEMES: readonly BadgeTheme[] = ["dark", "light", "auto"];
const RANGES: readonly BadgeRange[] = ["all", "30d"];

function pickOne<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  const raw = String(value ?? "");

  return (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/** Display defaults stored on the badge row (docs/badge.md §3.1). */
export type BadgeDefaults = {
  style: BadgeStyle;
  theme: BadgeTheme;
  range: BadgeRange;
  project: string | null;
};

export type BadgeOwner = {
  userId: string;
  enabled: boolean;
  displayName: string;
  timezone: string;
  allowedProjects: string[];
  /** Column defaults the URL may override (§2.1). */
  badge: BadgeDefaults;
};

// Public page token → account owner (docs/badge.md §3.2, 2026-11-14): the
// /u/<token> page is ONE account-level page per user, keyed by the settings
// row's page_token — badge tokens never open it. A disabled page answers null
// exactly like an unknown token; the result never echoes the token.

/** The narrow owner slice the public page actually consumes (§4.7). */
export type PublicPageOwner = {
  userId: string;
  displayName: string;
  timezone: string;
};

export async function findPublicPageOwner(
  token: string,
): Promise<PublicPageOwner | null> {
  const rows = await select("token_public_badge_settings", {
    select: "user_id,page_enabled,display_name,timezone",
    filters: [["page_token", "eq", token]],
    limit: 1,
  });
  const settings = rows[0];

  // §3.2: the page has its own switch (2026-11-14) — off answers null (404)
  // exactly like an unknown token. The badge master switch never gates it.
  if (!settings || settings.page_enabled !== true) return null;

  return {
    userId: String(settings.user_id),
    displayName: String(settings.display_name ?? ""),
    timezone: normalizeBadgeTimezone(settings.timezone),
  };
}

// Public token → owner (docs/badge.md §3.2, 2026-11-13): the token is stored
// in plaintext, so this is one equality lookup plus the account settings.
// Revoked rows answer null exactly like an unknown token — a revoked link must
// not reveal that it once existed. The result never echoes the token.
export async function findBadgeOwner(
  token: string,
): Promise<BadgeOwner | null> {
  const rows = await select("token_public_badges", {
    select: "user_id,style,theme,range,project,revoked_at",
    filters: [["token", "eq", token]],
    limit: 1,
  });
  const badge = rows[0];

  if (!badge || badge.revoked_at != null) return null;

  const settingsRows = await select("token_public_badge_settings", {
    select: "enabled,display_name,timezone,allowed_projects",
    filters: [["user_id", "eq", String(badge.user_id)]],
    limit: 1,
  });
  const settings = settingsRows[0];

  return {
    userId: String(badge.user_id),
    enabled: settings?.enabled === true,
    displayName: String(settings?.display_name ?? ""),
    timezone: normalizeBadgeTimezone(settings?.timezone),
    allowedProjects: normalizeBadgeAllowlist(settings?.allowed_projects),
    badge: {
      style: pickOne(badge.style, STYLES, "sparkline"),
      theme: pickOne(badge.theme, THEMES, "auto"),
      range: pickOne(badge.range, RANGES, "all"),
      project:
        typeof badge.project === "string" && badge.project
          ? badge.project
          : null,
    },
  };
}

// Settings allowlist source (§7.2): the distinct non-empty project_keys of the
// owner's sessions, busiest first — a projection of data the Sessions page
// already shows, through the same single-flighted loader.
//
// The window end is bucketed to the current UTC day plus a 2-day margin
// (≥ the previous now+1d bound, so the included set only ever widens) and the
// result carries a short single-flight of its own: GET /api/app/badge fires
// once per protected-page mount through the top-bar public-page button, and a
// per-millisecond window end allocated a fresh loadSessionRows key on every
// request — the read-face window cache never hit, so each mount paid a full
// token_sessions scan and left a full-row cache entry behind. Sessions change
// slowly; 60s freshness matches the public-page payload (§4.7) and the badge
// avatar precedents (§5.2).
const KNOWN_PROJECTS_TTL_MS = 60_000;

const knownProjectsCache = new Map<
  string,
  { expiresAt: number; value: Promise<string[]> }
>();

function knownProjectsWindowEnd(now: Date): string {
  const dayStartUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );

  return new Date(dayStartUtc + 2 * DAY_MS).toISOString();
}

function buildKnownProjects(userId: string, toIso: string): Promise<string[]> {
  return (async () => {
    const { sessions, devices } = await loadSessionRows(
      userId,
      ALL_RANGE_FLOOR,
      toIso,
    );
    const totals = new Map<string, number>();

    for (const row of visibleSessions(sessions, devices)) {
      const key = typeof row.project_key === "string" ? row.project_key : "";

      if (key) totals.set(key, (totals.get(key) ?? 0) + n0(row.total_tokens));
    }

    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, MAX_KNOWN_PROJECTS)
      .map(([key]) => key);
  })();
}

export async function loadKnownProjects(
  userId: string,
  now: Date = new Date(),
): Promise<string[]> {
  if (badgeCacheDisabled()) {
    return buildKnownProjects(userId, knownProjectsWindowEnd(now));
  }

  const generation = await loadDatasetGeneration();
  const key = `${userId}|g${generation}`;

  pruneBadgeCache(knownProjectsCache, Date.now(), 256);
  const hit = knownProjectsCache.get(key);

  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const value = buildKnownProjects(userId, knownProjectsWindowEnd(now));

  // A failed load must not pin its rejection for the TTL window — same
  // convention as every other cache in this module.
  value.catch(() => {
    const entry = knownProjectsCache.get(key);

    if (entry?.value === value) knownProjectsCache.delete(key);
  });
  knownProjectsCache.set(key, {
    expiresAt: Date.now() + KNOWN_PROJECTS_TTL_MS,
    value,
  });

  return value;
}

// ---------------------------------------------------------------------------
// Owner avatar (§5.2, 2026-11-02).
//
// The badge is served inside <img>, where an SVG may not load external
// resources, so the picture must travel in the bytes as a data: URI. The URL
// comes from the owner's auth metadata, but the fetch is constrained to the
// deployment's own public avatars bucket (never a user-chosen host, so this
// cannot be turned into an SSRF probe) and the bytes are validated by type and
// size before inlining. Any failure degrades to the initials circle.
// ---------------------------------------------------------------------------

const avatarCache = new Map<
  string,
  { expiresAt: number; value: Promise<string | null> }
>();

async function readAvatarUrl(userId: string): Promise<string | null> {
  const response = await fetch(
    `${supabaseUrl()}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
    {
      headers: { apikey: secretKey(), Authorization: `Bearer ${secretKey()}` },
      cache: "no-store",
    },
  );

  if (!response.ok) return null;
  // custom_avatar_url is the upload-written reference (avatar_url is a
  // provider-owned key that GitHub/Google OAuth logins keep overwriting with
  // their own picture URL — that value then fails the own-bucket allowlist
  // below, so a stale provider URL can never be fetched). Legacy accounts
  // that only ever wrote avatar_url keep working through the fallback.
  const body = (await response.json()) as {
    user_metadata?: { avatar_url?: unknown; custom_avatar_url?: unknown };
  };
  const custom = body.user_metadata?.custom_avatar_url;

  if (typeof custom === "string" && custom) return custom;
  const url = body.user_metadata?.avatar_url;

  return typeof url === "string" && url ? url : null;
}

function avatarUrlAllowed(value: string): boolean {
  try {
    const target = new URL(value);
    const base = new URL(supabaseUrl());

    return (
      target.host === base.host &&
      target.pathname.startsWith(AVATAR_BUCKET_PATH)
    );
  } catch {
    return false;
  }
}

async function fetchAvatarDataUri(userId: string): Promise<string | null> {
  try {
    const url = await readAvatarUrl(userId);

    if (!url || !avatarUrlAllowed(url)) return null;

    const response = await fetch(url, { cache: "no-store" });

    if (!response.ok) return null;

    const type = (response.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();

    if (!AVATAR_TYPES.has(type)) return null;

    const bytes = Buffer.from(await response.arrayBuffer());

    if (bytes.byteLength === 0 || bytes.byteLength > MAX_AVATAR_BYTES) {
      return null;
    }

    return `data:${type};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

// Single-flight per owner: a badge storm on a cold cache fetches the avatar
// once, and a failed load is not pinned for the whole TTL window. Tests turn
// the cache off with the same switch the aggregates use, so a reseeded fixture
// never inherits the previous avatar.
export async function loadBadgeAvatar(userId: string): Promise<string | null> {
  if (badgeCacheDisabled()) return fetchAvatarDataUri(userId);

  const generation = await loadDatasetGeneration();
  const key = `${userId}|g${generation}`;
  const now = Date.now();

  pruneBadgeCache(avatarCache, now, 32);
  const hit = avatarCache.get(key);

  if (hit && hit.expiresAt > now) return hit.value;

  const value = fetchAvatarDataUri(userId);

  // A failed load must not pin its (null) result for the whole TTL window —
  // a user who just uploaded an avatar would otherwise wait out the cache
  // before any badge picks the picture up. Same convention as the loaders
  // above.
  value.catch(() => {
    const entry = avatarCache.get(key);

    if (entry?.value === value) avatarCache.delete(key);
  });
  avatarCache.set(key, { expiresAt: now + AVATAR_TTL_MS, value });

  return value;
}
