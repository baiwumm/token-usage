import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FakeSupabase } from "../helpers/fake-supabase";

import {
  loadAchievementSessionRows,
  loadAchievementSyncRunRows,
} from "@/lib/api/account-data";
import { __resetClientsForTests } from "@/lib/api/supabase-rest";

const fake = new FakeSupabase();
const USER = "77777777-7777-4777-8777-777777777777";
const FROM = "2000-01-01T00:00:00.000Z";
const TO = "2026-12-31T00:00:00.000Z";

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = await fake.listen();
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "fake-publishable-key";
  process.env.SUPABASE_SECRET_KEY = "fake-secret-key";
});

afterAll(async () => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  delete process.env.SUPABASE_SECRET_KEY;
  __resetClientsForTests();
  await fake.close();
});

describe("achievement history loaders", () => {
  it("selects only the columns consumed by achievement compute", async () => {
    expect(await loadAchievementSessionRows(USER, FROM, TO)).toEqual([]);
    expect(await loadAchievementSyncRunRows(USER, FROM, TO)).toEqual([]);

    const [sessions, syncRuns] = fake.requests.filter((entry) =>
      ["token_sessions", "token_sync_runs"].includes(entry.table ?? ""),
    );
    const sessionQuery = new URLSearchParams(sessions.query);
    const syncQuery = new URLSearchParams(syncRuns.query);

    expect(sessionQuery.get("select")).toBe(
      "started_at,ended_at,project_key,total_tokens",
    );
    expect(sessionQuery.get("user_id")).toBe(`eq.${USER}`);
    expect(sessionQuery.get("ended_at")).toBe(`gte.${FROM}`);
    expect(sessionQuery.get("order")).toBe(
      "ended_at.asc,source.asc,session_id.asc,device_id.asc",
    );
    expect(syncQuery.get("select")).toBe("started_at,result");
    expect(syncQuery.get("user_id")).toBe(`eq.${USER}`);
    expect(syncQuery.get("started_at")).toBe(`gte.${FROM}`);
    expect(syncQuery.get("order")).toBe(
      "started_at.asc,run_id.asc,device_id.asc",
    );
  });
});
