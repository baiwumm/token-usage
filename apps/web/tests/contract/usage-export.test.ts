import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { FakeSupabase } from "../helpers/fake-supabase";
import { readResponseBytes } from "../helpers/response-stream";

import { DEVICE_A, initContractEnv, seedScenario, USER_ID } from "./helpers";

import { usageExportResponseForUser } from "@/lib/api/usage-export";

const fake = new FakeSupabase();
const FROM = "2026-10-21T00:00:00.000Z";
const TO = "2026-10-22T00:00:00.000Z";

beforeAll(async () => {
  initContractEnv(await fake.listen());
  vi.useFakeTimers({
    now: new Date("2026-10-21T12:00:00.000Z"),
    toFake: ["Date"],
  });
});

afterAll(async () => {
  vi.useRealTimers();
  await fake.close();
});

beforeEach(() => {
  fake.reset();
  seedScenario(fake);
});

function params(overrides: Record<string, string> = {}): URLSearchParams {
  return new URLSearchParams({
    from: FROM,
    to: TO,
    format: "json",
    granularity: "hourly",
    ...overrides,
  });
}

describe("usage export payload", () => {
  it("exports canonical hourly rows with device names and read-time costs", async () => {
    const response = await usageExportResponseForUser(USER_ID, params());
    const body = (await response.json()) as {
      total: number;
      exported: number;
      truncated: boolean;
      data: Array<{
        source: string;
        total_tokens: number;
        device_name: string | null;
      }>;
    };

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-export-total")).toBe("5");
    expect(response.headers.get("x-export-rows")).toBe("5");
    expect(response.headers.get("x-export-truncated")).toBe("false");
    expect(body).toMatchObject({ total: 5, exported: 5, truncated: false });
    expect(body.data.reduce((sum, row) => sum + row.total_tokens, 0)).toBe(
      5700,
    );
    expect(body.data.find((row) => row.source === "cursor")?.device_name).toBe(
      "PC Two #bbbb2222",
    );
    expect(
      body.data.find((row) => row.source === "trae-cn")?.device_name,
    ).toBeNull();
  });

  it("honors device, source and model filters", async () => {
    const device = await usageExportResponseForUser(
      USER_ID,
      params({ device_id: DEVICE_A }),
    );
    const deviceBody = (await device.json()) as {
      data: Array<{ source: string; total_tokens: number }>;
    };

    expect(deviceBody.data).toHaveLength(3);
    expect(
      deviceBody.data.reduce((sum, row) => sum + row.total_tokens, 0),
    ).toBe(4200);
    expect(
      deviceBody.data.some(
        (row) => row.source === "cursor" || row.source === "trae-cn",
      ),
    ).toBe(false);

    const filtered = await usageExportResponseForUser(
      USER_ID,
      params({ source: "codex", model: "test-unpriced-model" }),
    );
    const filteredBody = (await filtered.json()) as {
      data: Array<{ source: string; total_tokens: number }>;
    };

    expect(filteredBody.data).toEqual([
      expect.objectContaining({ source: "codex", total_tokens: 1500 }),
    ]);
  });

  it("aggregates daily rows with model and source breakdowns", async () => {
    const response = await usageExportResponseForUser(
      USER_ID,
      params({ granularity: "daily" }),
    );
    const body = (await response.json()) as {
      data: Array<{
        day: string;
        total_tokens: number;
        buckets: number;
        models: Record<string, number>;
        sources: Record<string, number>;
      }>;
    };

    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      day: "2026-10-21",
      total_tokens: 5700,
      buckets: 5,
      models: {
        "test-unpriced-model": 2800,
        "grok-code-fast-1": 2000,
        "composer-1": 900,
      },
      sources: {
        codex: 1500,
        "claude-code": 700,
        grok: 2000,
        cursor: 900,
        "trae-cn": 600,
      },
    });
  });

  it("serves CSV with a BOM, attachment filename and export headers", async () => {
    const response = await usageExportResponseForUser(
      USER_ID,
      params({ format: "csv", granularity: "daily" }),
    );
    const { bytes, chunks } = await readResponseBytes(response);
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toContain(
      "token-usage-daily-20261021-20261021.csv",
    );
    expect(response.headers.get("x-export-total")).toBe("1");
    expect(chunks.length).toBeGreaterThan(1);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(text.startsWith("\uFEFFday,")).toBe(true);
    expect(text).toContain('"{""test-unpriced-model""');
  });

  it("rejects invalid parameters", async () => {
    for (const query of [
      params({ format: "xml" }),
      params({ granularity: "weekly" }),
      params({ device_id: "not-a-uuid" }),
      params({ from: "bad" }),
      params({ from: TO, to: FROM }),
    ]) {
      const response = await usageExportResponseForUser(USER_ID, query);

      expect(response.status).toBe(400);
    }
  });

  it("clamps ranges beyond three years and exposes the clamp", async () => {
    const response = await usageExportResponseForUser(
      USER_ID,
      params({ from: "2000-01-01T00:00:00.000Z" }),
    );
    const body = (await response.json()) as {
      range_clamped: boolean;
      from: string;
    };

    expect(response.headers.get("x-export-range-clamped")).toBe("true");
    expect(body.range_clamped).toBe(true);
    expect(body.from).toBe(
      new Date(Date.parse(TO) - 1095 * 86_400_000).toISOString(),
    );
  });
});
