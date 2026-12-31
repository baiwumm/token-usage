import { loadAccountUsage } from "./account-data";
import { csvStreamResponse } from "./csv-stream";
import { jsonResponse } from "./http";

import {
  dailySeries,
  MAX_RANGE_DAYS,
  numberOr0,
  parseRowFilter,
  parseTzContext,
  rowCost,
  rowsForRequest,
  uuidOrNull,
  zonedDayKey,
  type UsageRow,
} from "@/lib/account/series";

export type UsageExportFormat = "csv" | "json";
export type UsageExportGranularity = "hourly" | "daily";

export interface UsageExportSelection {
  format: UsageExportFormat;
  granularity: UsageExportGranularity;
}

export interface UsageExportParams extends UsageExportSelection {
  fromIso: string;
  toIso: string;
  tz?: string;
  deviceId?: string | null;
  sources?: string[];
  models?: string[];
}

export interface UsageExportMetadata {
  from: string;
  to: string;
  granularity: UsageExportGranularity;
  generated_at: string;
  timezone: string | null;
  device_id: string | null;
  sources: string[];
  models: string[];
  range_clamped: boolean;
}

export interface UsageExportHourly {
  hour_start: string;
  device_id: string | null;
  device_name: string | null;
  source: string;
  model: string;
  project_key: string | null;
  input_tokens: number;
  cached_input_tokens: number;
  cache_creation_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
  total_tokens: number;
  billable_total_tokens: number | null;
  conversations: number;
  credits: number;
  total_cost_usd: number;
}

export interface UsageExportDaily {
  day: string;
  input_tokens: number;
  cached_input_tokens: number;
  cache_creation_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
  total_tokens: number;
  billable_total_tokens: number;
  conversation_count: number;
  credits: number;
  total_cost_usd: number;
  buckets: number;
  models: Record<string, number>;
  sources: Record<string, number>;
}

export const USAGE_EXPORT_MAX_ROWS = 50_000;
export const USAGE_EXPORT_MAX_BYTES = 8 * 1024 * 1024;
export const USAGE_EXPORT_BOM = "\uFEFF";

export const USAGE_HOURLY_HEADER = [
  "hour_start",
  "device_id",
  "device_name",
  "source",
  "model",
  "project_key",
  "input_tokens",
  "cached_input_tokens",
  "cache_creation_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
  "billable_total_tokens",
  "conversations",
  "credits",
  "total_cost_usd",
] as const;

export const USAGE_DAILY_HEADER = [
  "day",
  "input_tokens",
  "cached_input_tokens",
  "cache_creation_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
  "billable_total_tokens",
  "conversation_count",
  "credits",
  "total_cost_usd",
  "buckets",
  "models",
  "sources",
] as const;

const FORMULA_START = /^[=+\-@\t\r]/;
const encoder = new TextEncoder();

function csvCell(value: unknown): string {
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  const text =
    value == null
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  const safe = FORMULA_START.test(text) ? `'${text}` : text;

  if (/[",\r\n]/.test(safe)) return `"${safe.replaceAll('"', '""')}"`;

  return safe;
}

export function buildUsageCsv(
  rows: ReadonlyArray<Record<string, unknown>>,
  header: readonly string[],
  limits: { rows?: number; bytes?: number } = {},
): { csv: string; total: number; exported: number; truncated: boolean } {
  const result = buildUsageCsvChunks(rows, header, limits);

  return {
    csv: result.chunks.join(""),
    total: result.total,
    exported: result.exported,
    truncated: result.truncated,
  };
}

export function buildUsageCsvChunks(
  rows: ReadonlyArray<Record<string, unknown>>,
  header: readonly string[],
  limits: { rows?: number; bytes?: number } = {},
): { chunks: string[]; total: number; exported: number; truncated: boolean } {
  const maxRows = limits.rows ?? USAGE_EXPORT_MAX_ROWS;
  const maxBytes = limits.bytes ?? USAGE_EXPORT_MAX_BYTES;
  const heading = `${USAGE_EXPORT_BOM}${header.join(",")}\r\n`;
  const chunks = [heading];
  let bytes = encoder.encode(heading).byteLength;
  let exported = 0;

  for (const row of rows) {
    if (exported >= maxRows) break;
    const line = `${header.map((key) => csvCell(row[key])).join(",")}\r\n`;
    const lineBytes = encoder.encode(line).byteLength;

    if (bytes + lineBytes > maxBytes) break;
    chunks.push(line);
    bytes += lineBytes;
    exported += 1;
  }

  return {
    chunks,
    total: rows.length,
    exported,
    truncated: exported < rows.length,
  };
}

export function buildUsageJson<T>(
  rows: readonly T[],
  metadata: UsageExportMetadata,
  limits: { rows?: number; bytes?: number } = {},
): { json: string; total: number; exported: number; truncated: boolean } {
  const maxRows = limits.rows ?? USAGE_EXPORT_MAX_ROWS;
  const maxBytes = limits.bytes ?? USAGE_EXPORT_MAX_BYTES;
  const total = rows.length;
  const upper = Math.min(total, maxRows);
  const bodyFor = (count: number) =>
    JSON.stringify({
      ...metadata,
      total,
      exported: count,
      truncated: count < total,
      data: rows.slice(0, count),
    });
  let low = 0;
  let high = upper;

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);

    if (encoder.encode(bodyFor(middle)).byteLength <= maxBytes) low = middle;
    else high = middle - 1;
  }

  return {
    json: bodyFor(low),
    total,
    exported: low,
    truncated: low < total,
  };
}

function text(value: unknown): string {
  return String(value ?? "");
}

function hourlyExportRows(
  rows: UsageRow[],
  deviceNames: Map<string, string>,
): UsageExportHourly[] {
  return rows
    .map((row) => {
      const deviceId = text(row.device_id) || null;

      return {
        hour_start: text(row.hour_start),
        device_id: deviceId,
        device_name: deviceId ? (deviceNames.get(deviceId) ?? null) : null,
        source: text(row.source),
        model: text(row.model),
        project_key: row.project_key == null ? null : text(row.project_key),
        input_tokens: numberOr0(row.input_tokens),
        cached_input_tokens: numberOr0(row.cached_input_tokens),
        cache_creation_input_tokens: numberOr0(row.cache_creation_input_tokens),
        output_tokens: numberOr0(row.output_tokens),
        reasoning_output_tokens: numberOr0(row.reasoning_output_tokens),
        total_tokens: numberOr0(row.total_tokens),
        billable_total_tokens:
          row.billable_total_tokens == null
            ? null
            : numberOr0(row.billable_total_tokens),
        conversations: numberOr0(row.conversations ?? row.conversation_count),
        credits: numberOr0(row.credits),
        total_cost_usd: rowCost(row),
      };
    })
    .sort((a, b) =>
      [a.hour_start, a.device_id ?? "", a.source, a.model, a.project_key ?? ""]
        .join("|")
        .localeCompare(
          [
            b.hour_start,
            b.device_id ?? "",
            b.source,
            b.model,
            b.project_key ?? "",
          ].join("|"),
        ),
    );
}

function dailyExportRows(
  rows: UsageRow[],
  tzContext: ReturnType<typeof parseTzContext>,
): UsageExportDaily[] {
  const extras = new Map<
    string,
    { buckets: number; sources: Record<string, number> }
  >();

  for (const row of rows) {
    const day = zonedDayKey(text(row.hour_start), tzContext);

    if (!day) continue;
    const entry = extras.get(day) ?? { buckets: 0, sources: {} };
    const source = text(row.source) || "unknown";

    entry.buckets += 1;
    entry.sources[source] =
      (entry.sources[source] ?? 0) + numberOr0(row.total_tokens);
    extras.set(day, entry);
  }

  return dailySeries(rows, tzContext).map((bucket) => {
    const day = bucket.day ?? "";
    const extra = extras.get(day);

    return {
      day,
      input_tokens: bucket.input_tokens,
      cached_input_tokens: bucket.cached_input_tokens,
      cache_creation_input_tokens: bucket.cache_creation_input_tokens,
      output_tokens: bucket.output_tokens,
      reasoning_output_tokens: bucket.reasoning_output_tokens,
      total_tokens: bucket.total_tokens,
      billable_total_tokens: bucket.billable_total_tokens,
      conversation_count: bucket.conversation_count,
      credits: bucket.credits,
      total_cost_usd: bucket.total_cost_usd,
      buckets: extra?.buckets ?? 0,
      models: bucket.models,
      sources: extra?.sources ?? {},
    };
  });
}

function filename(
  format: UsageExportFormat,
  granularity: UsageExportGranularity,
  from: string,
  to: string,
): string {
  const day = (iso: string) => iso.slice(0, 10).replaceAll("-", "");
  const end = new Date(Date.parse(to) - 1).toISOString().slice(0, 10);

  return `token-usage-${granularity}-${day(from)}-${end.replaceAll("-", "")}.${format}`;
}

export async function usageExportResponseForUser(
  userId: string,
  searchParams: URLSearchParams,
): Promise<Response> {
  const format = searchParams.get("format") || "csv";
  const granularity = searchParams.get("granularity") || "hourly";

  if (format !== "csv" && format !== "json") {
    return jsonResponse(400, { error: "Invalid format" });
  }
  if (granularity !== "hourly" && granularity !== "daily") {
    return jsonResponse(400, { error: "Invalid granularity" });
  }

  const fromParam = searchParams.get("from") || "";
  const toParam = searchParams.get("to") || "";
  const fromMs = Date.parse(fromParam);
  const toMs = Date.parse(toParam);

  if (
    !fromParam ||
    !toParam ||
    !Number.isFinite(fromMs) ||
    !Number.isFinite(toMs)
  ) {
    return jsonResponse(400, { error: "Missing from/to" });
  }
  if (fromMs >= toMs) return jsonResponse(400, { error: "Invalid from/to" });

  const rangeClamped = fromMs < toMs - MAX_RANGE_DAYS * 86_400_000;
  const clampedFromMs = Math.max(fromMs, toMs - MAX_RANGE_DAYS * 86_400_000);
  const rawDeviceId = (searchParams.get("device_id") || "").trim();
  let deviceId: string | null = null;

  if (rawDeviceId) {
    deviceId = uuidOrNull(rawDeviceId);
    if (!deviceId) return jsonResponse(400, { error: "Invalid device_id" });
  }

  const usage = await loadAccountUsage(userId);
  const filter = parseRowFilter(searchParams);
  const rows = rowsForRequest(usage, deviceId, filter).filter((row) => {
    const timestamp = Date.parse(text(row.hour_start));

    return (
      Number.isFinite(timestamp) &&
      timestamp >= clampedFromMs &&
      timestamp < toMs
    );
  });
  const tzContext = parseTzContext(searchParams);
  const deviceNames = new Map(
    usage.deviceRows.map((device) => [
      text(device.id),
      text(device.device_name),
    ]),
  );
  const metadata: UsageExportMetadata = {
    from: new Date(clampedFromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    granularity,
    generated_at: new Date().toISOString(),
    timezone: tzContext.timeZone,
    device_id: deviceId,
    sources: [...filter.sources].sort(),
    models: [...filter.models].sort(),
    range_clamped: rangeClamped,
  };
  const data =
    granularity === "hourly"
      ? hourlyExportRows(rows, deviceNames)
      : dailyExportRows(rows, tzContext);
  const header =
    granularity === "hourly" ? USAGE_HOURLY_HEADER : USAGE_DAILY_HEADER;
  const result =
    format === "csv"
      ? buildUsageCsvChunks(
          data as unknown as Record<string, unknown>[],
          header,
        )
      : buildUsageJson<UsageExportHourly | UsageExportDaily>(data, metadata);
  const headers = {
    "Content-Type":
      format === "csv"
        ? "text/csv; charset=utf-8"
        : "application/json; charset=utf-8",
    "Cache-Control": "private, no-store",
    "Content-Disposition": `attachment; filename="${filename(format, granularity, metadata.from, metadata.to)}"`,
    "Access-Control-Expose-Headers":
      "Content-Disposition, X-Export-Total, X-Export-Rows, X-Export-Truncated, X-Export-Range-Clamped",
    "X-Export-Total": String(result.total),
    "X-Export-Rows": String(result.exported),
    "X-Export-Truncated": String(result.truncated),
    "X-Export-Range-Clamped": String(rangeClamped),
  };

  if ("chunks" in result) {
    return csvStreamResponse(result.chunks, { status: 200, headers });
  }

  return new Response(result.json, {
    status: 200,
    headers,
  });
}
