// Dashboard data layer: typed fetchers for the contract endpoints consumed by
// the dashboard UI. Calls go to OUR route handlers (never Supabase directly)
// with the browser session's JWT — the dual-principal path of
// docs/cli-contract.md §1.4. Shapes mirror §2.10 / §2.7 wire payloads.

import type {
  ProjectProfile,
  ProjectProfilesPayload,
} from "@/lib/projects/profile";

export interface DashboardTotals {
  total_tokens: number;
  billable_total_tokens: number;
  total_cost_usd: number;
  conversations: number;
  buckets: number;
  active_days: number;
  credits: number;
  first_hour: string | null;
  last_hour: string | null;
}

export interface DashboardDay {
  date: string;
  total_tokens: number;
  billable_total_tokens: number;
  total_cost_usd: number;
  conversations: number;
  credits: number;
}

export interface DashboardModel {
  model: string;
  total_tokens: number;
  billable_total_tokens: number;
  total_cost_usd: number;
  buckets: number;
}

export interface DashboardSource {
  source: string;
  total_tokens: number;
  total_cost_usd: number;
  buckets: number;
  credits: number;
}

export interface DashboardDevice {
  device_id: string;
  device_name: string;
  platform: string;
  active: boolean;
  created_at: string;
  last_used_at: string | null;
  last_hour: string | null;
  total_tokens: number;
  billable_total_tokens: number;
  total_cost_usd: number;
  buckets: number;
}

export interface DashboardPayload {
  user: { id: string; email: string | null };
  generated_at: string;
  range: {
    key: string;
    from: string | null;
    to: string | null;
    timezone: string | null;
    offset_minutes: number | null;
  };
  totals: DashboardTotals;
  all_time: DashboardTotals;
  daily: DashboardDay[];
  models: DashboardModel[];
  sources: DashboardSource[];
  devices: DashboardDevice[];
  shared_account_sources: {
    sources: DashboardSource[];
    total_tokens: number;
    total_cost_usd: number;
  };
}

export interface AccountSummaryTotals {
  total_tokens: number;
  billable_total_tokens: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cache_creation_input_tokens: number;
  reasoning_output_tokens: number;
  conversation_count: number;
  total_cost_usd: string;
  credits: number;
}

export interface AccountSummaryRolling {
  from: string;
  to: string;
  active_days: number;
  totals: {
    billable_total_tokens: number;
    conversation_count: number;
  };
  avg_per_active_day?: number;
}

export interface AccountSummary {
  from: string;
  to: string;
  days: number;
  scope: string | null;
  excluded_sources: string[];
  totals: AccountSummaryTotals;
  rolling: {
    last_7d: AccountSummaryRolling;
    last_30d: AccountSummaryRolling;
  };
}

export interface SeriesPoint {
  day?: string;
  hour?: string;
  month?: string;
  total_tokens: number;
  billable_total_tokens: number;
  total_cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cache_creation_input_tokens: number;
  reasoning_output_tokens: number;
  conversation_count: number;
  /** Vendor credits (docs/cli-contract.md §2.4, 2026-10-31) — display-only. */
  credits: number;
  models: Record<string, number>;
}

export interface ModelBreakdownModel {
  model: string;
  model_id: string;
  pricing: {
    status: "priced" | "free" | "unpriced";
    source: string | null;
    input: number;
    output: number;
    cache_read: number;
    cache_write: number;
  };
  cost_source: string | null;
  totals: {
    total_tokens: number;
    billable_total_tokens: number;
    input_tokens: number;
    output_tokens: number;
    cached_input_tokens: number;
    cache_creation_input_tokens: number;
    reasoning_output_tokens: number;
    total_cost_usd: string;
    credits: number;
  };
}

export interface ModelBreakdownSource {
  source: string;
  totals: {
    total_tokens: number;
    billable_total_tokens: number;
    input_tokens: number;
    output_tokens: number;
    cached_input_tokens: number;
    cache_creation_input_tokens: number;
    reasoning_output_tokens: number;
    total_cost_usd: string;
    credits: number;
  };
  models: ModelBreakdownModel[];
}

export interface ModelBreakdownPayload {
  from: string;
  to: string;
  days: number;
  sources: ModelBreakdownSource[];
  pricing: {
    model: string;
    pricing_mode: string;
    source: string;
    effective_from: string;
  };
}

export interface HourlyPoint {
  hour: string;
  total_tokens: number;
  billable_total_tokens: number;
  total_cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cache_creation_input_tokens: number;
  reasoning_output_tokens: number;
  conversation_count: number;
  credits: number;
  models: Record<string, number>;
}

export interface HeatmapCell {
  day: string;
  total_tokens: number;
  billable_total_tokens: number;
  level: number;
  models: Record<string, number> | null;
  sources: Record<string, number> | null;
}

export interface HeatmapPayload {
  from: string;
  to: string;
  week_starts_on: string;
  active_days: number;
  streak_days: number;
  weeks: HeatmapCell[][];
  total_cost_usd: number;
}

export class DashboardApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "DashboardApiError";
    this.status = status;
  }
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof DashboardApiError && error.status === 401;
}

export const DASHBOARD_REQUEST_TIMEOUT_MS = 30_000;

function dashboardRequestSignal(
  signal?: AbortSignal,
  timeoutMs: number = DASHBOARD_REQUEST_TIMEOUT_MS,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);

  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

async function callContract<T>(
  slug: string,
  query: string,
  token: string | null,
  init?: {
    method: "POST";
    body: unknown;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
  signal?: AbortSignal,
): Promise<T> {
  const timeoutMs = init?.timeoutMs ?? DASHBOARD_REQUEST_TIMEOUT_MS;
  const callerSignal = init?.signal ?? signal;
  const response = await fetch(`/api/functions/token-usage-${slug}${query}`, {
    method: init?.method ?? "GET",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init ? { "Content-Type": "application/json" } : {}),
    },
    body: init ? JSON.stringify(init.body) : undefined,
    signal: dashboardRequestSignal(callerSignal, timeoutMs),
  });

  if (response.status === 401) {
    throw new DashboardApiError("unauthorized", 401);
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };

    throw new DashboardApiError(
      payload.error || `HTTP ${response.status}`,
      response.status,
    );
  }

  return (await response.json()) as T;
}

type RowFilterParams = { sources?: string[]; models?: string[] };

function applyRowFilter(query: URLSearchParams, params: RowFilterParams): void {
  if (params.sources && params.sources.length > 0)
    query.set("source", params.sources.join(","));
  if (params.models && params.models.length > 0)
    query.set("model", params.models.join(","));
}

/** GET /api/functions/token-usage-public-config (public CLI bootstrap). */
export function fetchPublicConfig(): Promise<{
  supabase_url?: string;
  dashboard_url?: string | null;
}> {
  return callContract("public-config", "", null);
}

export function fetchDashboard(
  token: string,
  params: {
    fromIso: string;
    toIso: string;
    tz?: string;
    rangeKey?: string;
    signal?: AbortSignal;
  } & RowFilterParams,
): Promise<DashboardPayload> {
  const query = new URLSearchParams({
    from: params.fromIso,
    to: params.toIso,
    range: params.rangeKey ?? "custom",
  });

  if (params.tz) query.set("tz", params.tz);
  applyRowFilter(query, params);

  return callContract<DashboardPayload>(
    "dashboard",
    `?${query}`,
    token,
    undefined,
    params.signal,
  );
}

export function fetchHourly(
  token: string,
  params: {
    day: string;
    tz?: string;
    deviceId?: string | null;
    signal?: AbortSignal;
  } & RowFilterParams,
): Promise<{ day: string; data: HourlyPoint[] }> {
  const query = new URLSearchParams({ day: params.day });

  if (params.tz) query.set("tz", params.tz);
  if (params.deviceId) query.set("device_id", params.deviceId);
  applyRowFilter(query, params);

  return callContract<{ day: string; data: HourlyPoint[] }>(
    "account-hourly",
    `?${query}`,
    token,
    undefined,
    params.signal,
  );
}

export function fetchHeatmap(
  token: string,
  params: {
    weeks?: number;
    toDay?: string;
    tz?: string;
    deviceId?: string | null;
    signal?: AbortSignal;
  } & RowFilterParams,
): Promise<HeatmapPayload> {
  const query = new URLSearchParams();

  if (params.weeks != null) query.set("weeks", String(params.weeks));
  if (params.toDay) query.set("to", params.toDay);
  if (params.tz) query.set("tz", params.tz);
  if (params.deviceId) query.set("device_id", params.deviceId);
  applyRowFilter(query, params);
  query.set("week_starts_on", "mon");

  return callContract<HeatmapPayload>(
    "account-heatmap",
    `?${query}`,
    token,
    undefined,
    params.signal,
  );
}

export interface MonthlyPoint {
  month: string;
  total_tokens: number;
  billable_total_tokens: number;
  total_cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cache_creation_input_tokens: number;
  reasoning_output_tokens: number;
  conversation_count: number;
  credits: number;
  models: Record<string, number>;
}

// account-monthly buckets are UTC-fixed (docs/cli-contract.md §2.7); from/to
// are day keys.
export function fetchMonthly(
  token: string,
  params: {
    fromDay: string;
    toDay: string;
    deviceId?: string | null;
    signal?: AbortSignal;
  } & RowFilterParams,
): Promise<{ from: string; to: string; data: MonthlyPoint[] }> {
  const query = new URLSearchParams({
    from: params.fromDay,
    to: params.toDay,
  });

  if (params.deviceId) query.set("device_id", params.deviceId);
  applyRowFilter(query, params);

  return callContract<{ from: string; to: string; data: MonthlyPoint[] }>(
    "account-monthly",
    `?${query}`,
    token,
    undefined,
    params.signal,
  );
}

export function fetchSummary(
  token: string,
  params: {
    fromDay: string;
    toDay: string;
    tz?: string;
    deviceId?: string | null;
    signal?: AbortSignal;
  } & RowFilterParams,
): Promise<AccountSummary> {
  const query = new URLSearchParams({
    from: params.fromDay,
    to: params.toDay,
  });

  if (params.tz) query.set("tz", params.tz);
  if (params.deviceId) query.set("device_id", params.deviceId);
  applyRowFilter(query, params);

  return callContract<AccountSummary>(
    "account-summary",
    `?${query}`,
    token,
    undefined,
    params.signal,
  );
}

export function fetchDaily(
  token: string,
  params: {
    fromDay: string;
    toDay: string;
    tz?: string;
    deviceId?: string | null;
    signal?: AbortSignal;
  } & RowFilterParams,
): Promise<{ from: string; to: string; data: SeriesPoint[] }> {
  const query = new URLSearchParams({
    from: params.fromDay,
    to: params.toDay,
  });

  if (params.tz) query.set("tz", params.tz);
  if (params.deviceId) query.set("device_id", params.deviceId);
  applyRowFilter(query, params);

  return callContract<{ from: string; to: string; data: SeriesPoint[] }>(
    "account-daily",
    `?${query}`,
    token,
    undefined,
    params.signal,
  );
}

export function fetchModelBreakdown(
  token: string,
  params: {
    fromDay: string;
    toDay: string;
    tz?: string;
    deviceId?: string | null;
    signal?: AbortSignal;
  } & RowFilterParams,
): Promise<ModelBreakdownPayload> {
  const query = new URLSearchParams({
    from: params.fromDay,
    to: params.toDay,
  });

  if (params.tz) query.set("tz", params.tz);
  if (params.deviceId) query.set("device_id", params.deviceId);
  applyRowFilter(query, params);

  return callContract<ModelBreakdownPayload>(
    "account-model-breakdown",
    `?${query}`,
    token,
    undefined,
    params.signal,
  );
}

/**
 * GET /api/app/data-version (browser-session cookie auth): the created_at of
 * the latest non-empty sync run — the dashboard cache gate's change signal.
 * Any non-OK answer throws; the gate treats every failure as "version
 * unknown" and fetches normally (fail-open).
 */
export async function fetchDataVersion(
  signal?: AbortSignal,
): Promise<string | null> {
  const response = await fetch("/api/app/data-version", {
    signal: dashboardRequestSignal(signal),
  });

  if (!response.ok) {
    throw new DashboardApiError(`HTTP ${response.status}`, response.status);
  }

  const payload = (await response.json()) as { version: string | null };

  return typeof payload.version === "string" ? payload.version : null;
}

export interface SessionModel {
  model: string;
  total_tokens: number;
  total_cost_usd: string;
  share: number;
}

export interface SessionItem {
  device_id: string;
  device_name: string;
  session_id: string;
  source: string;
  project_key: string | null;
  started_at: string;
  ended_at: string;
  duration_ms: number;
  input_tokens: number;
  cached_input_tokens: number;
  cache_creation_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
  total_tokens: number;
  billable_total_tokens: number | null;
  credits: number;
  total_cost_usd: string;
  models: SessionModel[];
}

export interface SessionsPayload {
  from: string;
  to: string;
  total: number;
  limit: number;
  offset: number;
  totals: {
    sessions: number;
    total_tokens: number;
    billable_total_tokens: number;
    total_cost_usd: string;
    credits: number;
    duration_ms: number;
  };
  facets: {
    sources: Array<{ source: string; sessions: number }>;
    devices: Array<{
      device_id: string;
      device_name: string;
      sessions: number;
    }>;
  };
  sessions: SessionItem[];
}

export function fetchSessions(
  token: string,
  params: {
    fromIso: string;
    toIso: string;
    deviceId?: string | null;
    source?: string | null;
    q?: string | null;
    limit?: number;
    offset?: number;
  },
): Promise<SessionsPayload> {
  const query = new URLSearchParams({
    from: params.fromIso,
    to: params.toIso,
  });

  if (params.deviceId) query.set("device_id", params.deviceId);
  if (params.source) query.set("source", params.source);
  if (params.q) query.set("q", params.q);
  if (params.limit != null) query.set("limit", String(params.limit));
  if (params.offset != null) query.set("offset", String(params.offset));

  return callContract<SessionsPayload>("account-sessions", `?${query}`, token);
}

export interface SessionsCsvExport {
  blob: Blob;
  filename: string;
  total: number;
  exported: number;
  truncated: boolean;
}

export interface UsageExportResult {
  blob: Blob;
  filename: string;
  total: number;
  exported: number;
  truncated: boolean;
  rangeClamped: boolean;
}

export type UsageExportFormat = "csv" | "json";
export type UsageExportGranularity = "hourly" | "daily";

/**
 * Downloads the full filtered sessions set (docs/cli-contract.md §2.7
 * `format=csv`). `limit`/`offset` are intentionally omitted: the server caps
 * the export at 10,000 rows / 4 MiB and reports the cut through headers.
 */
export async function exportSessionsCsv(
  token: string,
  params: {
    fromIso: string;
    toIso: string;
    deviceId?: string | null;
    source?: string | null;
    q?: string | null;
  },
): Promise<SessionsCsvExport> {
  const query = new URLSearchParams({
    from: params.fromIso,
    to: params.toIso,
    format: "csv",
  });

  if (params.deviceId) query.set("device_id", params.deviceId);
  if (params.source) query.set("source", params.source);
  if (params.q) query.set("q", params.q);

  const response = await fetch(
    `/api/functions/token-usage-account-sessions?${query}`,
    {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    },
  );

  if (response.status === 401) {
    throw new DashboardApiError("unauthorized", 401);
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };

    throw new DashboardApiError(
      payload.error || `HTTP ${response.status}`,
      response.status,
    );
  }

  const disposition = response.headers.get("content-disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1];
  const count = (name: string) => {
    const value = Number(response.headers.get(name));

    return Number.isFinite(value) && value > 0 ? value : 0;
  };

  return {
    blob: await response.blob(),
    filename: filename || "token-usage-sessions.csv",
    total: count("x-export-total"),
    exported: count("x-export-rows"),
    truncated: response.headers.get("x-export-truncated") === "true",
  };
}

/** Download the dashboard's filtered hourly or daily usage export. */
export async function exportUsage(params: {
  fromIso: string;
  toIso: string;
  tz?: string;
  deviceId?: string | null;
  sources?: string[];
  models?: string[];
  format: UsageExportFormat;
  granularity: UsageExportGranularity;
}): Promise<UsageExportResult> {
  const query = new URLSearchParams({
    from: params.fromIso,
    to: params.toIso,
    format: params.format,
    granularity: params.granularity,
  });

  if (params.tz) query.set("tz", params.tz);
  if (params.deviceId) query.set("device_id", params.deviceId);
  applyRowFilter(query, params);

  const response = await fetch(`/api/app/usage-export?${query}`);

  if (response.status === 401) {
    throw new DashboardApiError("unauthorized", 401);
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };

    throw new DashboardApiError(
      payload.error || `HTTP ${response.status}`,
      response.status,
    );
  }

  const disposition = response.headers.get("content-disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1];
  const count = (name: string) => {
    const value = Number(response.headers.get(name));

    return Number.isFinite(value) && value > 0 ? value : 0;
  };

  return {
    blob: await response.blob(),
    filename: filename || `token-usage-${params.granularity}.${params.format}`,
    total: count("x-export-total"),
    exported: count("x-export-rows"),
    truncated: response.headers.get("x-export-truncated") === "true",
    rangeClamped: response.headers.get("x-export-range-clamped") === "true",
  };
}

// Device management (settings page, docs/cli-contract.md §2.7–2.9) and the
// pairing approval (device page, §2.3) — same contract path, browser JWT.

export interface AccountDeviceRow {
  id: string;
  device_name: string;
  platform: string;
  created_at: string;
  total_tokens: number;
  default_device_name: string | null;
}

export function fetchAccountDevices(
  token: string,
  params: { from: string; to: string },
): Promise<{ devices?: AccountDeviceRow[] }> {
  const query = new URLSearchParams({ from: params.from, to: params.to });

  return callContract("account-devices", `?${query}`, token);
}

export function renameDevice(
  token: string,
  params: { deviceId: string; name: string },
): Promise<unknown> {
  return callContract("device-rename", "", token, {
    method: "POST",
    body: { device_id: params.deviceId, device_name: params.name },
  });
}

export function revokeDevice(
  token: string,
  params: { deviceId: string },
): Promise<{ revoked_tokens?: number }> {
  return callContract("device-revoke", "", token, {
    method: "POST",
    body: { device_id: params.deviceId },
  });
}

export function grantDeviceFlow(
  token: string,
  params: { userCode: string; timeoutMs?: number },
): Promise<unknown> {
  return callContract("device-flow-grant", "", token, {
    method: "POST",
    body: { user_code: params.userCode },
    timeoutMs: params.timeoutMs,
  });
}

// Sync runs (docs/cli-contract.md §2.12) — the dashboard's own data path:
// /api/app/sync-runs authenticates via the browser session cookies and calls
// the same service-role payload builder as the contract series. No
// Authorization header — the cookies ride along on same-origin requests.

export interface SyncRunItem {
  device_id: string;
  device_name: string;
  run_id: string;
  started_at: string;
  ended_at: string;
  duration_ms: number;
  trigger: string;
  result: string;
  error_code: string | null;
  empty: boolean;
  parsed_files: number;
  buckets_uploaded: number;
  tokens_ingested: number;
  credits_ingested: number;
  sessions_uploaded: number;
  sessions_skipped: number;
  queue_bytes: number | null;
  cli_version: string;
  os: string | null;
}

export interface SyncRunsPayload {
  from: string;
  to: string;
  total: number;
  limit: number;
  offset: number;
  totals: {
    runs: number;
    empty_runs: number;
    tokens_ingested: number;
    credits_ingested: number;
    sessions_uploaded: number;
    duration_ms: number;
  };
  runs: SyncRunItem[];
}

async function callApp<T>(path: string, query: string): Promise<T> {
  const response = await fetch(`/api/app/${path}${query}`);

  if (response.status === 401) {
    throw new DashboardApiError("unauthorized", 401);
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };

    throw new DashboardApiError(
      payload.error || `HTTP ${response.status}`,
      response.status,
    );
  }

  return (await response.json()) as T;
}

export function fetchSyncRuns(params: {
  fromIso: string;
  toIso: string;
  deviceId?: string | null;
  trigger?: string | null;
  result?: string | null;
  limit?: number;
  offset?: number;
}): Promise<SyncRunsPayload> {
  const query = new URLSearchParams({
    from: params.fromIso,
    to: params.toIso,
  });

  if (params.deviceId) query.set("device_id", params.deviceId);
  if (params.trigger) query.set("trigger", params.trigger);
  if (params.result) query.set("result", params.result);
  if (params.limit != null) query.set("limit", String(params.limit));
  if (params.offset != null) query.set("offset", String(params.offset));

  return callApp<SyncRunsPayload>("sync-runs", `?${query}`);
}

// Projects (/projects, docs/ui-spec.md「项目（`/projects`）」节) — the dashboard's
// own aggregation over token_sessions, cookie-auth like sync-runs.

export interface ProjectItem {
  project_key: string | null;
  name: string | null;
  total_tokens: number;
  total_cost_usd: string;
  session_count: number;
  day_peak: { date: string; total_tokens: number } | null;
  last_active: string | null;
  /** Source ids by token share (desc). Optional so an older payload still
   *  renders: the row then falls back to its window-share caption. */
  sources?: string[];
}

export type ProjectsCaliber = "sessions" | "hourly";

/** Which projects payload the page reads (docs/ui-spec.md「项目（`/projects`）」节). */
export function projectsCaliber(): ProjectsCaliber {
  return process.env.NEXT_PUBLIC_PROJECTS_CALIBER === "hourly"
    ? "hourly"
    : "sessions";
}

export interface ProjectsPayload {
  from: string;
  to: string;
  days: number;
  /** Row count including the pinned unattributed group. */
  total: number;
  /** Real project rows only — the unattributed group is not a project, so the
   *  summary and list-header counts use this instead of `total`. */
  attributed_projects: number;
  limit: number;
  offset: number;
  caliber: ProjectsCaliber;
  totals: {
    attributed_tokens: number;
    unattributed_tokens: number;
    unattributed_sessions: number;
    /** Attributed-only cost: pairs with attributed_tokens on the summary card. */
    attributed_cost_usd: string;
    /** Whole-window cost, unattributed included. */
    total_cost_usd: string;
    credits: number;
  };
  // Project rows dropped from the list because they carry no usage at all
  // (zero tokens / cost / credits) — see splitProjectGroups. Their values are
  // zero, so `totals` stays the whole-window sum.
  filtered_zero_usage_projects: number;
  projects: ProjectItem[];
}

export function fetchProjects(params: {
  fromDay: string;
  toDay: string;
  tz?: string;
  sort?: "tokens" | "cost";
  limit?: number;
  offset?: number;
}): Promise<ProjectsPayload> {
  const query = new URLSearchParams({
    from: params.fromDay,
    to: params.toDay,
  });

  if (params.tz) query.set("tz", params.tz);
  if (params.sort) query.set("sort", params.sort);
  if (params.limit != null) query.set("limit", String(params.limit));
  if (params.offset != null) query.set("offset", String(params.offset));

  // docs/ui-spec.md「项目（`/projects`）」节: the exact bucket caliber lives beside the
  // session caliber. Flip NEXT_PUBLIC_PROJECTS_CALIBER=hourly to read
  // token_usage_hourly instead; unset (or any other value) keeps the session
  // caliber. Revert = remove the env var, no code change.
  const path = projectsCaliber() === "hourly" ? "projects-hourly" : "projects";

  return callApp<ProjectsPayload>(path, `?${query}`);
}

// Project detail (/projects, list → modal). Dashboard's own face, cookie
// session auth like the list; never part of the CLI contract. The caliber is
// passed explicitly so the detail always matches the list payload in the
// same build (NEXT_PUBLIC_PROJECTS_CALIBER is inlined at build time).

export interface ProjectDetailTotals {
  total_tokens: number;
  input_tokens: number;
  cached_input_tokens: number;
  cache_creation_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
  conversation_count: number;
  total_cost_usd: string;
  credits: number;
}

export interface ProjectDetailDay {
  date: string;
  total_tokens: number;
  conversation_count: number;
  total_cost_usd: string;
  sources: Record<string, number>;
}

export interface ProjectDetailSource {
  source: string;
  total_tokens: number;
  conversation_count: number;
  days_active: number;
  total_cost_usd: string;
}

export interface ProjectDetailPayload {
  from: string;
  to: string;
  days: number;
  caliber: ProjectsCaliber;
  project_key: string | null;
  totals: ProjectDetailTotals;
  /** Whole-window token denominator for the "share of total" stat. */
  range_total_tokens: number;
  days_active: number;
  daily: ProjectDetailDay[];
  sources: ProjectDetailSource[];
}

export const UNATTRIBUTED_PROJECT_KEY = "__unattributed";

export function fetchProjectDetail(params: {
  projectKey: string | null;
  fromDay: string;
  toDay: string;
  tz?: string;
}): Promise<ProjectDetailPayload> {
  const query = new URLSearchParams({
    project: params.projectKey ?? UNATTRIBUTED_PROJECT_KEY,
    from: params.fromDay,
    to: params.toDay,
    caliber: projectsCaliber(),
  });

  if (params.tz) query.set("tz", params.tz);

  return callApp<ProjectDetailPayload>("projects-detail", `?${query}`);
}

// Project profiles (/projects edit dialog): manual display name, repo link and
// logo merged with the CLI-detected repo (contract v3). Cookie session auth.

async function sendApp<T>(
  path: string,
  init: { method: "PUT" | "POST" | "DELETE"; body?: BodyInit; json?: unknown },
): Promise<T> {
  const response = await fetch(`/api/app/${path}`, {
    method: init.method,
    headers:
      init.json !== undefined ? { "Content-Type": "application/json" } : {},
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  });

  if (response.status === 401) {
    throw new DashboardApiError("unauthorized", 401);
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };

    throw new DashboardApiError(
      payload.error || `HTTP ${response.status}`,
      response.status,
    );
  }

  return (await response.json()) as T;
}

export function fetchProjectProfiles(): Promise<ProjectProfilesPayload> {
  return callApp<ProjectProfilesPayload>("project-profiles", "");
}

export interface ProjectProfileInput {
  project_key: string;
  display_name: string | null;
  repo_url: string | null;
  repo_hidden: boolean;
  logo_url: string | null;
  clear_logo_upload?: boolean;
}

export async function saveProjectProfile(
  input: ProjectProfileInput,
): Promise<ProjectProfile> {
  const result = await sendApp<{ profile: ProjectProfile }>(
    "project-profiles",
    { method: "PUT", json: input },
  );

  return result.profile;
}

export async function uploadProjectLogo(
  projectKey: string,
  file: Blob,
): Promise<ProjectProfile> {
  const query = new URLSearchParams({ project_key: projectKey });
  const result = await sendApp<{ profile: ProjectProfile }>(
    `project-profiles?${query}`,
    { method: "POST", body: file },
  );

  return result.profile;
}

export async function resetProjectProfile(
  projectKey: string,
): Promise<ProjectProfile> {
  const query = new URLSearchParams({ project_key: projectKey });
  const result = await sendApp<{ profile: ProjectProfile }>(
    `project-profiles?${query}`,
    { method: "DELETE" },
  );

  return result.profile;
}
