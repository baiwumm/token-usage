// A demo reset rewrites rows without guaranteeing a newer updated_at. The
// dataset generation is the explicit cache fence: every read-side cache must
// observe it before reusing an entry built from the previous dataset.

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { FakeSupabase } from "../helpers/fake-supabase";

import { DEVICE_A, USER_ID, initContractEnv, seedScenario } from "./helpers";

import {
  __resetLiveSnapshotsForTests,
  loadAccountUsage,
  loadSessionRows,
  loadSyncRunRows,
} from "@/lib/api/account-data";
import { dataVersionForUser } from "@/lib/api/account-series-handlers";

const fake = new FakeSupabase();

beforeAll(async () => {
  initContractEnv(await fake.listen());
});

afterAll(async () => {
  await fake.close();
});

beforeEach(() => {
  fake.reset();
  seedScenario(fake);
  delete process.env.TOKEN_USAGE_USAGE_CACHE;
  delete process.env.TOKEN_USAGE_SESSION_CACHE;
  __resetLiveSnapshotsForTests();
});

afterEach(() => {
  process.env.TOKEN_USAGE_USAGE_CACHE = "off";
  process.env.TOKEN_USAGE_SESSION_CACHE = "off";
  __resetLiveSnapshotsForTests();
});

async function bumpGeneration(): Promise<number> {
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/bump_token_dataset_generation`,
    {
      method: "POST",
      headers: {
        apikey: "fake-secret-key",
        Authorization: "Bearer fake-secret-key",
        "Content-Type": "application/json",
      },
      body: "{}",
    },
  );

  expect(response.status).toBe(200);

  return (await response.json()) as number;
}

function totalOf(usage: {
  canonicalRows: Array<Record<string, unknown>>;
}): number {
  return usage.canonicalRows.reduce(
    (sum, row) => sum + (Number(row.total_tokens) || 0),
    0,
  );
}

describe("demo dataset generation cache fence", () => {
  it("replaces the live account snapshot after a reset even inside the TTL", async () => {
    const before = await loadAccountUsage(USER_ID);

    expect(totalOf(before)).toBeGreaterThan(0);

    fake.table("token_usage_hourly").length = 0;
    fake.table("token_account_session_states").length = 0;
    fake.table("token_usage_hourly").push({
      user_id: USER_ID,
      device_id: DEVICE_A,
      hour_start: "2026-10-21T00:00:00.000Z",
      source: "codex",
      model: "test-unpriced-model",
      project_key: "",
      input_tokens: 200,
      cached_input_tokens: 0,
      cache_creation_input_tokens: 0,
      output_tokens: 121,
      reasoning_output_tokens: 0,
      total_tokens: 321,
      billable_total_tokens: 321,
      conversations: 1,
      total_cost_usd: 0,
      created_at: "2026-10-21T00:00:00.000Z",
      updated_at: "2026-10-21T00:00:00.000Z",
    });

    expect(await bumpGeneration()).toBe(2);

    const after = await loadAccountUsage(USER_ID);

    expect(after).not.toBe(before);
    expect(totalOf(after)).toBe(321);
  });

  it("changes the session cache key when the generation advances", async () => {
    const from = "2026-10-01T00:00:00.000Z";
    const to = "2026-11-01T00:00:00.000Z";

    fake.table("token_sessions").push({
      user_id: USER_ID,
      device_id: DEVICE_A,
      source: "codex",
      session_id: "before-reset",
      started_at: "2026-10-10T00:00:00.000Z",
      ended_at: "2026-10-10T01:00:00.000Z",
    });
    const before = await loadSessionRows(USER_ID, from, to);

    expect(before.sessions.map((row) => row.session_id)).toEqual([
      "before-reset",
    ]);

    fake.table("token_sessions").length = 0;
    fake.table("token_sessions").push({
      user_id: USER_ID,
      device_id: DEVICE_A,
      source: "codex",
      session_id: "after-reset",
      started_at: "2026-10-10T00:00:00.000Z",
      ended_at: "2026-10-10T01:00:00.000Z",
    });
    await bumpGeneration();

    const after = await loadSessionRows(USER_ID, from, to);

    expect(after.sessions.map((row) => row.session_id)).toEqual([
      "after-reset",
    ]);
  });

  it("changes the sync-run cache key when the generation advances", async () => {
    const from = "2026-10-01T00:00:00.000Z";
    const to = "2026-11-01T00:00:00.000Z";

    fake.table("token_sync_runs").push({
      user_id: USER_ID,
      device_id: DEVICE_A,
      run_id: "before-reset",
      started_at: "2026-10-10T00:00:00.000Z",
      ended_at: "2026-10-10T00:00:01.000Z",
    });
    const before = await loadSyncRunRows(USER_ID, from, to);

    expect(before.runs.map((row) => row.run_id)).toEqual(["before-reset"]);

    fake.table("token_sync_runs").length = 0;
    fake.table("token_sync_runs").push({
      user_id: USER_ID,
      device_id: DEVICE_A,
      run_id: "after-reset",
      started_at: "2026-10-10T00:00:00.000Z",
      ended_at: "2026-10-10T00:00:01.000Z",
    });
    await bumpGeneration();

    const after = await loadSyncRunRows(USER_ID, from, to);

    expect(after.runs.map((row) => row.run_id)).toEqual(["after-reset"]);
  });

  it("changes data-version even when no row timestamp changed", async () => {
    fake.table("token_sync_runs").push({
      user_id: USER_ID,
      device_id: DEVICE_A,
      run_id: "run-1",
      empty: false,
      created_at: "2026-10-30T08:00:00.000Z",
    });
    const before = await dataVersionForUser(USER_ID);

    expect(await before.json()).toEqual({
      version: "2026-10-30T08:00:00.000Z",
    });

    expect(await bumpGeneration()).toBe(2);

    const after = await dataVersionForUser(USER_ID);

    expect(after.status).toBe(200);
    expect(await after.json()).toEqual({
      version: "g2|2026-10-30T08:00:00.000Z",
    });
  });
});
