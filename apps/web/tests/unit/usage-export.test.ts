import { describe, expect, it } from "vitest";

import {
  buildUsageCsv,
  buildUsageJson,
  USAGE_EXPORT_BOM,
  type UsageExportMetadata,
} from "@/lib/api/usage-export";

const metadata: UsageExportMetadata = {
  from: "2026-10-21T00:00:00.000Z",
  to: "2026-10-22T00:00:00.000Z",
  granularity: "hourly",
  generated_at: "2026-10-21T12:00:00.000Z",
  timezone: "UTC",
  device_id: null,
  sources: [],
  models: [],
  range_clamped: false,
};

describe("buildUsageCsv", () => {
  it("escapes formula-leading strings and RFC4180-sensitive characters", () => {
    const result = buildUsageCsv(
      [
        {
          source: "=SUM(A1:A2)",
          model: "+cmd",
          device_name: "@name",
          project_key: "-1",
          note: "\tleading-tab",
          quoted: 'say "hello"',
          multiline: "line 1\nline 2",
        },
      ],
      [
        "source",
        "model",
        "device_name",
        "project_key",
        "note",
        "quoted",
        "multiline",
      ],
    );

    expect(result.csv.startsWith(USAGE_EXPORT_BOM)).toBe(true);
    expect(result.csv).toContain("'=SUM(A1:A2)");
    expect(result.csv).toContain("'+cmd");
    expect(result.csv).toContain("'@name");
    expect(result.csv).toContain("'-1");
    expect(result.csv).toContain("'\tleading-tab");
    expect(result.csv).toContain('"say ""hello"""');
    expect(result.csv).toContain('"line 1\nline 2"');
    expect(result).toMatchObject({ total: 1, exported: 1, truncated: false });
  });

  it("enforces row and byte caps and reports truncation", () => {
    const rows = Array.from({ length: 3 }, (_, index) => ({
      source: `source-${index}`,
      model: "x".repeat(40),
    }));
    const byRows = buildUsageCsv(rows, ["source", "model"], { rows: 2 });
    const byBytes = buildUsageCsv(rows, ["source", "model"], { bytes: 80 });

    expect(byRows).toMatchObject({ total: 3, exported: 2, truncated: true });
    expect(byBytes.exported).toBeLessThan(3);
    expect(byBytes.truncated).toBe(true);
  });
});

describe("buildUsageJson", () => {
  it("includes metadata, counts and the full row set when below the cap", () => {
    const result = buildUsageJson(
      [{ total_tokens: 10 }, { total_tokens: 20 }],
      metadata,
    );
    const body = JSON.parse(result.json) as Record<string, unknown>;

    expect(body).toMatchObject({
      ...metadata,
      total: 2,
      exported: 2,
      truncated: false,
      data: [{ total_tokens: 10 }, { total_tokens: 20 }],
    });
  });

  it("binary-searches the byte cap without silently exceeding it", () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      total_tokens: index,
      model: "x".repeat(50),
    }));
    const result = buildUsageJson(rows, metadata, { rows: 20, bytes: 700 });
    const body = JSON.parse(result.json) as {
      data: unknown[];
      exported: number;
      truncated: boolean;
    };

    expect(result.exported).toBeGreaterThan(0);
    expect(result.exported).toBeLessThan(rows.length);
    expect(body.data).toHaveLength(result.exported);
    expect(body.truncated).toBe(true);
    expect(
      new TextEncoder().encode(result.json).byteLength,
    ).toBeLessThanOrEqual(700);
  });
});
