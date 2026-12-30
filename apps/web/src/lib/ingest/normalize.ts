// Ingest payload normalization — ports the pure validators from the old
// system's api/functions/tokentracker-ingest.js (historical source, kept as a
// migration fact per AGENTS.md rule 10; the path alias was retired 2026-11-03),
// quirks included (null coerces to 0 through Number(), numeric strings are
// accepted, boolean true counts as 1). docs/cli-contract.md §2.4 freezes the
// accepted shapes.

export const TOKEN_KEYS = [
  "input_tokens",
  "output_tokens",
  "cached_input_tokens",
  "cache_creation_input_tokens",
  "reasoning_output_tokens",
  "total_tokens",
] as const;

export type TokenKey = (typeof TOKEN_KEYS)[number];

export type RawRecord = Record<string, unknown>;

export type NormalizedBucket = {
  hour_start: string;
  source: string;
  model: string;
} & Record<TokenKey, number> & {
    billable_total_tokens: number | null;
    conversations: number;
    total_cost_usd: number;
    credits: number;
    // Contract v2 (2026-11-03): null = unattributed (stored as '' in
    // token_usage_hourly, whose PK column cannot be NULL).
    project_key: string | null;
  };

export type NormalizedSessionState = {
  source: string;
  session_id: string;
  model: string;
  bucket_start: string;
  snapshot_verified_at: string;
} & Record<TokenKey, number>;

export function nonNegativeInteger(value: unknown): number | null {
  const number = Number(value);

  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

// Per-row cost clamp (docs/cli-contract.md §2.4, 2026-10-27): grok/cline
// report provider costs from the device, so a leaked device token could
// otherwise forge arbitrary dashboard totals. Clamped, not rejected — a
// whole-batch 400 would stall deployed collectors on one stray row.
export const MAX_BUCKET_COST_USD = 10;

// Per-row credits clamp (docs/cli-contract.md §2.4, 2026-10-31): vendor
// credits (e.g. Qoder Credits) are a display-only dimension that is never
// merged into any token column. Clamped like cost, not rejected — a stray row
// must never stall a deployed collector's queue. Floats round to 6 decimals.
export const MAX_BUCKET_CREDITS = 1_000_000;

export function normalizeCredits(value: unknown): number {
  const number = Number(value);

  return Number.isFinite(number) && number > 0
    ? Math.min(Math.round(number * 1e6) / 1e6, MAX_BUCKET_CREDITS)
    : 0;
}

export function normalizeBucket(raw: unknown): NormalizedBucket | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as RawRecord;
  const hour = new Date(String(record.hour_start || ""));

  if (!Number.isFinite(hour.getTime())) return null;
  const source =
    String(record.source || "")
      .trim()
      .toLowerCase()
      .slice(0, 100) || "unknown";
  const model =
    String(record.model || "")
      .trim()
      .slice(0, 200) || "unknown";
  const values = {} as Record<TokenKey, number>;

  for (const key of TOKEN_KEYS) {
    const value = nonNegativeInteger(record[key]);

    if (value === null) return null;
    values[key] = value;
  }
  const conversations = nonNegativeInteger(
    record.conversation_count ?? record.conversations ?? 0,
  );

  if (conversations === null) return null;
  const billable =
    record.billable_total_tokens == null
      ? null
      : nonNegativeInteger(record.billable_total_tokens);

  if (billable === null && record.billable_total_tokens != null) return null;
  // Contract v2: project_key must be a string when present (null/absent =
  // unattributed); anything else invalidates the whole batch, like any other
  // malformed bucket field. The cleanup itself is the session rules verbatim
  // (normalizeProjectKey, hoisted function declaration below).
  if (record.project_key != null && typeof record.project_key !== "string") {
    return null;
  }
  const cost = Number(record.total_cost_usd);

  return {
    hour_start: hour.toISOString(),
    source,
    model,
    ...values,
    billable_total_tokens: billable,
    conversations,
    total_cost_usd:
      Number.isFinite(cost) && cost >= 0
        ? Math.min(cost, MAX_BUCKET_COST_USD)
        : 0,
    credits: normalizeCredits(record.credits),
    project_key: normalizeProjectKey(record.project_key),
  };
}

export function normalizeSessionState(
  raw: unknown,
): NormalizedSessionState | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as RawRecord;
  const source = String(record.source || "")
    .trim()
    .toLowerCase();
  const sessionId = String(record.session_id || "").trim();
  const model = String(record.model || "")
    .trim()
    .slice(0, 200);
  const bucketStart = new Date(String(record.bucket_start || ""));
  const verifiedAt = new Date(String(record.snapshot_verified_at || ""));

  if (
    source !== "trae-cn" ||
    !sessionId ||
    sessionId.length > 256 ||
    !model ||
    !Number.isFinite(bucketStart.getTime()) ||
    !Number.isFinite(verifiedAt.getTime())
  ) {
    return null;
  }
  const values = {} as Record<TokenKey, number>;

  for (const key of TOKEN_KEYS) {
    const value = nonNegativeInteger(record[key]);

    if (value === null) return null;
    values[key] = value;
  }
  if (
    values.total_tokens !==
    values.input_tokens +
      values.cached_input_tokens +
      values.cache_creation_input_tokens +
      values.output_tokens
  ) {
    return null;
  }

  return {
    source,
    session_id: sessionId,
    model,
    bucket_start: bucketStart.toISOString(),
    snapshot_verified_at: verifiedAt.toISOString(),
    ...values,
  };
}

export type NormalizedSessionModel = {
  model: string;
} & Record<TokenKey, number>;

export type NormalizedSession = {
  session_id: string;
  source: string;
  started_at: string;
  ended_at: string;
  project_key: string | null;
  billable_total_tokens: number | null;
  credits: number;
  models: NormalizedSessionModel[];
} & Record<TokenKey, number>;

// Account-level sources never reach Sessions (docs/cli-contract.md §2.4): the
// ingest route drops the whole entry before validating the remaining fields.
export function normalizeSessionSource(value: unknown): string {
  return (
    String(value ?? "")
      .trim()
      .toLowerCase()
      .slice(0, 100) || "unknown"
  );
}

export function isAccountLevelSessionSource(source: string): boolean {
  return source === "cursor" || source === "trae-cn" || source === "freebuff";
}

// Privacy: only the basename survives. Both separators count so a Windows
// path never leaks a drive or directory; control characters are stripped.
export function normalizeProjectKey(value: unknown): string | null {
  if (value == null) return null;
  const withoutControls = String(value).replace(/\p{Cc}/gu, "");
  const trimmed = withoutControls.replace(/[/\\]+$/, "");
  const basename = trimmed.split(/[/\\]/).pop()?.trim() ?? "";

  if (!basename || basename === "." || basename === "..") return null;

  return basename.slice(0, 120);
}

function sessionTokens(record: RawRecord): Record<TokenKey, number> | null {
  const values = {} as Record<TokenKey, number>;

  for (const key of TOKEN_KEYS) {
    const value = nonNegativeInteger(record[key]);

    if (value === null) return null;
    values[key] = value;
  }
  if (
    values.total_tokens !==
    values.input_tokens +
      values.cached_input_tokens +
      values.cache_creation_input_tokens +
      values.output_tokens
  ) {
    return null;
  }

  return values;
}

function normalizeSessionModels(
  raw: unknown,
  totalTokens: number,
): NormalizedSessionModel[] | null {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > 32) return null;

  const byModel = new Map<string, NormalizedSessionModel>();

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const record = entry as RawRecord;
    const model =
      String(record.model ?? "")
        .trim()
        .slice(0, 200) || "unknown";
    const values = sessionTokens(record);

    if (!values) return null;
    const previous = byModel.get(model);

    if (previous) {
      for (const key of TOKEN_KEYS) previous[key] += values[key];
    } else {
      byModel.set(model, { model, ...values });
    }
  }

  const models = Array.from(byModel.values());

  if (models.length > 0) {
    const sum = models.reduce((total, model) => total + model.total_tokens, 0);

    if (sum !== totalTokens) return null;
  }

  return models;
}

export function normalizeSession(raw: unknown): NormalizedSession | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as RawRecord;
  const sessionId = String(record.session_id ?? "").trim();
  const source = normalizeSessionSource(record.source);
  const startedAt = new Date(String(record.started_at ?? ""));
  const endedAt = new Date(String(record.ended_at ?? ""));

  if (
    !sessionId ||
    sessionId.length > 256 ||
    /[/\\]/.test(sessionId) ||
    /\p{Cc}/u.test(sessionId) ||
    isAccountLevelSessionSource(source) ||
    !Number.isFinite(startedAt.getTime()) ||
    !Number.isFinite(endedAt.getTime()) ||
    endedAt.getTime() < startedAt.getTime()
  ) {
    return null;
  }
  const values = sessionTokens(record);

  if (!values) return null;
  const billable =
    record.billable_total_tokens == null
      ? null
      : nonNegativeInteger(record.billable_total_tokens);

  if (billable === null && record.billable_total_tokens != null) return null;
  const models = normalizeSessionModels(record.models, values.total_tokens);

  if (!models) return null;

  return {
    session_id: sessionId,
    source,
    started_at: startedAt.toISOString(),
    ended_at: endedAt.toISOString(),
    project_key: normalizeProjectKey(record.project_key),
    ...values,
    billable_total_tokens: billable,
    // Session-level credits (§2.4, 2026-10-31): optional display-only
    // telemetry, clamped like the bucket field; old CLIs omit it → 0.
    credits: normalizeCredits(record.credits),
    models,
  };
}

/** Request-internal dedup: keep the latest ended_at per (source, session_id). */
export function dedupeSessions(
  sessions: NormalizedSession[],
): NormalizedSession[] {
  const sessionMap = new Map<string, NormalizedSession>();

  for (const session of sessions) {
    const key = `${session.source}|${session.session_id}`;
    const previous = sessionMap.get(key);

    if (!previous) {
      sessionMap.set(key, session);
      continue;
    }
    const previousEnd = Date.parse(previous.ended_at);
    const nextEnd = Date.parse(session.ended_at);

    if (
      nextEnd > previousEnd ||
      (nextEnd === previousEnd && session.total_tokens >= previous.total_tokens)
    ) {
      sessionMap.set(key, session);
    }
  }

  return Array.from(sessionMap.values());
}

/** Request-internal dedup: keep the row with the largest total_tokens per key. */
export function dedupeBuckets(buckets: NormalizedBucket[]): NormalizedBucket[] {
  const bucketMap = new Map<string, NormalizedBucket>();

  for (const bucket of buckets) {
    // contract v2: project_key is part of the identity ('' = unattributed).
    const key = `${bucket.hour_start}|${bucket.source}|${bucket.model}|${bucket.project_key ?? ""}`;
    const previous = bucketMap.get(key);

    if (!previous || bucket.total_tokens > previous.total_tokens) {
      bucketMap.set(key, bucket);
    }
  }

  return Array.from(bucketMap.values());
}

export function dedupeStates(
  states: NormalizedSessionState[],
): NormalizedSessionState[] {
  const stateMap = new Map<string, NormalizedSessionState>();

  for (const state of states) {
    const key = `${state.source}|${state.session_id}`;
    const current = stateMap.get(key);

    if (
      !current ||
      new Date(state.snapshot_verified_at).getTime() >=
        new Date(current.snapshot_verified_at).getTime()
    ) {
      stateMap.set(key, state);
    }
  }

  return Array.from(stateMap.values());
}

// contract v3 (docs/cli-contract.md §2.4): the repo each project directory
// points at. Only the canonical GitHub / Gitee form is accepted, verbatim —
// the CLI canonicalizes, the server only validates. The route drops invalid
// entries one by one; they never fail the batch.
export const MAX_PROJECT_ENTRIES = 200;
const MAX_REPO_URL_LENGTH = 200;
const REPO_URL_PATTERN =
  /^https:\/\/(?:github\.com|gitee\.com)\/([A-Za-z0-9._-]{1,100})\/([A-Za-z0-9._-]{1,100})$/;

export interface NormalizedProjectRepo {
  project_key: string;
  /** null = this device no longer detects a GitHub / Gitee remote. */
  repo_url: string | null;
}

export function isCanonicalRepoUrl(value: string): boolean {
  if (value.length > MAX_REPO_URL_LENGTH) return false;
  const match = REPO_URL_PATTERN.exec(value);

  if (!match) return false;
  const [, owner, repo] = match;

  if (owner === "." || owner === ".." || repo === "." || repo === "..") {
    return false;
  }

  return !repo.toLowerCase().endsWith(".git");
}

export function normalizeProjectRepo(
  raw: unknown,
): NormalizedProjectRepo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as RawRecord;

  if (typeof record.project_key !== "string") return null;
  const projectKey = normalizeProjectKey(record.project_key);

  // repo_url is required: an explicit null clears, a missing field is invalid.
  if (!projectKey || !("repo_url" in record)) return null;
  const repoUrl = record.repo_url;

  if (repoUrl === null) return { project_key: projectKey, repo_url: null };
  if (typeof repoUrl !== "string" || !isCanonicalRepoUrl(repoUrl)) return null;

  return { project_key: projectKey, repo_url: repoUrl };
}

/** Request-internal dedup after validation: the later entry wins per key. */
export function dedupeProjectRepos(
  entries: NormalizedProjectRepo[],
): NormalizedProjectRepo[] {
  const repoMap = new Map<string, NormalizedProjectRepo>();

  for (const entry of entries) repoMap.set(entry.project_key, entry);

  return Array.from(repoMap.values());
}
