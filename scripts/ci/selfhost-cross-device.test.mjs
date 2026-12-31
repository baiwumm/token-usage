import assert from "node:assert/strict";
import { test } from "node:test";

import crossDevice from "../selfhost/verify-cross-device.cjs";

const {
  SYNTHETIC_MACHINE_ID,
  SYNTHETIC_TOTAL,
  buildAdditiveBucket,
  cleanupSynthetic,
  loadEnv,
  parseEnvFile,
  readCliToken,
  reconcileDeviceSplit,
  runCrossDevice,
  toIngestRow,
} = crossDevice;

const SUPA_URL = "https://project-ref.supabase.co";
const SERVICE_KEY = "sb_secret_FAKE_service_key_for_tests";

function makeResponse({ status = 200, json, text }) {
  const bodyText = text !== undefined ? text : json !== undefined ? JSON.stringify(json) : "";
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() {
      return bodyText;
    },
    async json() {
      if (!bodyText) return null;
      return JSON.parse(bodyText);
    },
  };
}

function makeRouter(handlers) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || "GET").toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    const call = { url: String(url), method, headers: init.headers || {}, body };
    calls.push(call);
    for (const handler of handlers) {
      if (handler.method && handler.method !== method) continue;
      if (call.url.includes(handler.match)) {
        return handler.reply(call, calls);
      }
    }
    throw new Error(`unexpected request: ${method} ${call.url}`);
  };
  return { fetchImpl, calls };
}

function createHappyWorld(overrides = {}) {
  const state = {
    summaryCalls: 0,
    totalBefore: 1_000_000,
    cursorExtraTotal: 500_000, // amount of cursor rows mirrored (would double if dedupe broken)
    totalAfterDelta: SYNTHETIC_TOTAL,
    pollData: {
      status: "approved",
      device_token: "synthetic-device-token",
      device_id: "syn-device-id",
    },
    staleDevices: [],
    realDevices: [{ id: "real-device-id", device_name: "real-pc" }],
    ...overrides,
  };

  const router = makeRouter([
    {
      method: "GET",
      match: "/rest/v1/token_devices?select=id,device_name,user_id,machine_id",
      reply: () => makeResponse({ json: [{ id: "real-device-id", device_name: "real-pc", user_id: "owner-user-id", machine_id: "real-m1" }] }),
    },
    {
      method: "GET",
      match: `/rest/v1/token_devices?select=id,device_name,machine_id&machine_id=eq.${SYNTHETIC_MACHINE_ID}`,
      reply: () => makeResponse({ json: state.staleDevices }),
    },
    {
      method: "GET",
      match: "/rest/v1/token_devices?select=id,device_name&user_id=",
      reply: () => makeResponse({ json: state.realDevices }),
    },
    {
      match: "/functions/token-usage-account-summary",
      reply: () => {
        state.summaryCalls += 1;
        const total = state.summaryCalls === 1 ? state.totalBefore : state.totalBefore + state.totalAfterDelta;
        return makeResponse({ json: { totals: { total_tokens: total } } });
      },
    },
    {
      method: "POST",
      match: "/functions/token-usage-device-flow-authorize",
      reply: (call) => {
        assert.equal(call.body.machine_id, SYNTHETIC_MACHINE_ID);
        return makeResponse({ json: { device_code: "dc-123", user_code: "ABCD-EFGH" } });
      },
    },
    {
      method: "PATCH",
      match: "/rest/v1/token_device_codes?user_code=eq.ABCD-EFGH&status=eq.pending",
      reply: (call) => {
        assert.equal(call.body.status, "approved");
        assert.equal(call.body.user_id, "owner-user-id");
        assert.equal(call.headers.apikey, SERVICE_KEY);
        return makeResponse({ json: [{ user_code: "ABCD-EFGH", status: "approved" }] });
      },
    },
    {
      method: "POST",
      match: "/functions/token-usage-device-flow-poll",
      reply: (call) => {
        assert.equal(call.body.device_code, "dc-123");
        return makeResponse({ json: state.pollData });
      },
    },
    {
      method: "GET",
      match: "/rest/v1/token_usage_hourly?select=*&source=eq.cursor",
      reply: () =>
        makeResponse({
          json: [
            {
              user_id: "owner-user-id",
              device_id: "real-device-id",
              hour_start: "2026-12-30T08:00:00.000Z",
              source: "cursor",
              model: "cursor-small",
              project_key: "",
              input_tokens: "300000",
              cached_input_tokens: 0,
              cache_creation_input_tokens: 0,
              output_tokens: 200000,
              reasoning_output_tokens: 0,
              total_tokens: 500000,
              conversations: 4,
              billable_total_tokens: null,
              total_cost_usd: 0,
              credits: 0,
            },
          ],
        }),
    },
    {
      method: "POST",
      match: "/functions/token-usage-ingest",
      reply: (call) => {
        assert.equal(call.headers.Authorization, "Bearer synthetic-device-token");
        return makeResponse({ json: { inserted: (call.body.hourly || []).length, skipped: 0 } });
      },
    },
    {
      match: "/functions/token-usage-account-devices",
      reply: () =>
        makeResponse({
          json: {
            devices: [
              { id: "real-device-id", device_name: "real-pc", total_tokens: 400000 },
              { id: "syn-device-id", device_name: "selftest", total_tokens: SYNTHETIC_TOTAL },
            ],
            account_sources: [{ source: "cursor", total_tokens: state.cursorExtraTotal }],
          },
        }),
    },
    {
      method: "DELETE",
      match: "/rest/v1/token_usage_hourly?device_id=eq.",
      reply: (call) => {
        assert.ok(call.url.endsWith("device_id=eq.syn-device-id"), `unexpected cleanup target: ${call.url}`);
        return makeResponse({ status: 204, text: "" });
      },
    },
    {
      method: "DELETE",
      match: "/rest/v1/token_device_tokens?device_id=eq.",
      reply: (call) => {
        assert.ok(call.url.endsWith("device_id=eq.syn-device-id"), `unexpected cleanup target: ${call.url}`);
        return makeResponse({ status: 204, text: "" });
      },
    },
    {
      method: "PATCH",
      match: "/rest/v1/token_devices?id=eq.syn-device-id",
      reply: (call) => {
        assert.ok(!Number.isNaN(Date.parse(call.body.revoked_at)), "revoked_at must be ISO date");
        return makeResponse({ status: 204, text: "" });
      },
    },
  ]);

  return { state, router };
}

function baseCrossArgs(extra = []) {
  return ["node", "verify-cross-device.cjs", "--base-url", "https://dash.example.test/api/", ...extra];
}

function baseCrossOpts(world, extra = {}) {
  return {
    argv: baseCrossArgs(),
    env: { NEXT_PUBLIC_SUPABASE_URL: SUPA_URL, SUPABASE_SECRET_KEY: SERVICE_KEY },
    fetchImpl: world.router.fetchImpl,
    existsSync: () => false,
    readFileSync: () => JSON.stringify({ deviceToken: "real-cli-device-token" }),
    homedir: "E:\\fake-home",
    log: () => {},
    error: () => {},
    now: () => 1_800_000_000_000,
    ...extra,
  };
}

test("parseEnvFile handles quotes, comments, empty values, CRLF and '=' in values", () => {
  const parsed = parseEnvFile(
    '# c\nA=1\n B = "two words"\r\nC=\'single\'\nD=a=b=c\nEMPTY=\n=skip\nNOEQ\n',
  );
  assert.deepEqual(parsed, { A: "1", B: "two words", C: "single", D: "a=b=c", EMPTY: "" });
});

test("loadEnv prefers new key names, accepts legacy names, strips quotes/slashes, never mutates env", () => {
  const env = {
    SUPABASE_URL: "https://legacy.supabase.co/",
    SUPABASE_SERVICE_ROLE_KEY: '"legacy-secret"',
  };
  const snapshot = { ...env };
  const legacy = loadEnv({ argv: baseCrossArgs(), env, existsSync: () => false, readFileSync: () => "" });
  assert.deepEqual(legacy, { supabaseUrl: "https://legacy.supabase.co", serviceKey: "legacy-secret" });
  assert.deepEqual(env, snapshot);

  const modern = loadEnv({
    argv: baseCrossArgs(),
    env: {
      NEXT_PUBLIC_SUPABASE_URL: `${SUPA_URL}/`,
      SUPABASE_URL: "https://wrong.supabase.co",
      SUPABASE_SECRET_KEY: SERVICE_KEY,
      SUPABASE_SERVICE_ROLE_KEY: "wrong",
    },
    existsSync: () => false,
    readFileSync: () => "",
  });
  assert.deepEqual(modern, { supabaseUrl: SUPA_URL, serviceKey: SERVICE_KEY });

  assert.throws(
    () => loadEnv({ argv: baseCrossArgs(), env: {}, existsSync: () => false, readFileSync: () => "" }),
    /Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY/,
  );
});

test("toIngestRow converts DB row to contract bucket without leaking server columns", () => {
  const row = {
    id: "row-id",
    user_id: "user-1",
    device_id: "dev-1",
    hour_start: "2026-12-30T08:00:00.000Z",
    source: "cursor",
    model: "gpt-5.2",
    project_key: "my-project",
    input_tokens: "1000",
    cached_input_tokens: "200",
    cache_creation_input_tokens: "0",
    output_tokens: "500",
    reasoning_output_tokens: "50",
    total_tokens: "1700",
    conversations: 3,
    billable_total_tokens: "1500",
    total_cost_usd: "0.42",
    credits: "12.5",
    updated_at: "2026-12-30T09:00:00.000Z",
  };
  const out = toIngestRow(row);
  assert.deepEqual(out, {
    hour_start: "2026-12-30T08:00:00.000Z",
    source: "cursor",
    model: "gpt-5.2",
    project_key: "my-project",
    conversation_count: 3,
    input_tokens: 1000,
    cached_input_tokens: 200,
    cache_creation_input_tokens: 0,
    output_tokens: 500,
    reasoning_output_tokens: 50,
    total_tokens: 1700,
    billable_total_tokens: 1500,
    total_cost_usd: 0.42,
    credits: 12.5,
  });
  for (const forbidden of ["id", "user_id", "device_id", "updated_at"]) {
    assert.ok(!(forbidden in out), `${forbidden} must not be sent in ingest body`);
  }

  const unattributed = toIngestRow({ hour_start: "2026-01-01T00:00:00Z", source: "cursor", model: "m", total_tokens: 10 });
  assert.equal(unattributed.billable_total_tokens, null);
  assert.equal(unattributed.project_key, null);
  assert.equal(unattributed.conversation_count, 0);
  assert.equal(unattributed.input_tokens, 0);
});

test("buildAdditiveBucket satisfies contract token identity and nonnegative integer fields", () => {
  const bucket = buildAdditiveBucket();
  assert.equal(bucket.source, "selftest");
  assert.equal(bucket.model, "selftest-synthetic");
  assert.equal(bucket.input_tokens, SYNTHETIC_TOTAL);
  assert.equal(bucket.total_tokens, SYNTHETIC_TOTAL);
  assert.equal(
    bucket.input_tokens + bucket.cached_input_tokens + bucket.cache_creation_input_tokens + bucket.output_tokens,
    bucket.total_tokens,
  );
  // Must return a fresh object each time.
  assert.notEqual(buildAdditiveBucket(), bucket);
});

test("reconcileDeviceSplit sums machine and account lists safely", () => {
  const split = reconcileDeviceSplit(
    {
      devices: [
        { id: "a", total_tokens: 100 },
        { id: "b", total_tokens: "250" },
      ],
      account_sources: [{ source: "cursor", total_tokens: 500 }],
    },
    "b",
  );
  assert.deepEqual(split, {
    machineSum: 350,
    accountSum: 500,
    combinedSum: 850,
    syntheticPresent: true,
    deviceCount: 2,
  });

  assert.deepEqual(reconcileDeviceSplit({}, "b"), {
    machineSum: 0,
    accountSum: 0,
    combinedSum: 0,
    syntheticPresent: false,
    deviceCount: 0,
  });
});

test("readCliToken prioritizes --token, supports snake_case config, handles bad config", () => {
  assert.equal(
    readCliToken({ argv: baseCrossArgs(["--token", "arg-token"]), readFileSync: () => "{}" }),
    "arg-token",
  );
  assert.equal(
    readCliToken({ argv: baseCrossArgs(), readFileSync: () => '{"device_token":"snake-tok"}', homedir: "C:\\home" }),
    "snake-tok",
  );
  assert.equal(
    readCliToken({ argv: baseCrossArgs(), readFileSync: () => "not json", homedir: "C:\\home" }),
    null,
  );
});

test("cleanupSynthetic deletes rows and tokens then revokes device via PostgREST", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    return makeResponse({ status: 204, text: "" });
  };
  await cleanupSynthetic(SUPA_URL, SERVICE_KEY, "dev-42", fetchImpl);
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    [
      `DELETE ${SUPA_URL}/rest/v1/token_usage_hourly?device_id=eq.dev-42`,
      `DELETE ${SUPA_URL}/rest/v1/token_device_tokens?device_id=eq.dev-42`,
      `PATCH ${SUPA_URL}/rest/v1/token_devices?id=eq.dev-42`,
    ],
  );
  assert.equal(calls[0].headers.Authorization, `Bearer ${SERVICE_KEY}`);
  assert.equal(calls[2].headers.Prefer, "return=minimal");
  assert.ok(!Number.isNaN(Date.parse(calls[2].body.revoked_at)));
});

test("cleanupSynthetic refuses empty deviceId before any network call and throws on HTTP failure", async () => {
  let count = 0;
  const fetchImpl = async () => {
    count += 1;
    return makeResponse({ status: 500, text: "db down" });
  };
  await assert.rejects(() => cleanupSynthetic(SUPA_URL, SERVICE_KEY, undefined, fetchImpl), /deviceId/);
  await assert.rejects(() => cleanupSynthetic(SUPA_URL, SERVICE_KEY, "", fetchImpl), /deviceId/);
  assert.equal(count, 0);

  await assert.rejects(() => cleanupSynthetic(SUPA_URL, SERVICE_KEY, "dev-1", fetchImpl), /select|token_usage_hourly|HTTP 500/);
});

test("runCrossDevice refuses implicit target before any business network call", async () => {
  const calls = [];
  const result = await runCrossDevice({
    argv: ["node", "verify-cross-device.cjs"],
    env: { NEXT_PUBLIC_SUPABASE_URL: SUPA_URL, SUPABASE_SECRET_KEY: SERVICE_KEY, TOKEN_USAGE_BASE_URL: "" },
    fetchImpl: async (url) => {
      calls.push(String(url));
      return makeResponse({ json: [] });
    },
    existsSync: () => false,
    log: () => {},
    error: () => {},
  });
  assert.equal(result.exitCode, 1);
  assert.equal(
    calls.filter((u) => u.includes("/functions/")).length,
    0,
    "must not call any deployment endpoint without explicit target",
  );
});

test("runCrossDevice --cleanup-only removes stale synthetic device without ingesting", async () => {
  const world = createHappyWorld({ staleDevices: [{ id: "syn-device-id", device_name: "old-selftest", machine_id: SYNTHETIC_MACHINE_ID }] });
  // Stale cleanup in cleanup-only targets syn-device-id via cleanupSynthetic — allowed above.
  const result = await runCrossDevice(baseCrossOpts(world, { argv: baseCrossArgs(["--cleanup-only"]) }));
  assert.equal(result.exitCode, 0, `failures: ${JSON.stringify(result.failures)}`);
  assert.ok(!world.router.calls.some((c) => c.url.includes("/functions/token-usage-ingest")));
  assert.ok(world.router.calls.some((c) => c.method === "PATCH" && c.url.includes("token_devices?id=eq.syn-device-id")));
});

test("runCrossDevice full mocked happy path: cursor dedupe + additive machine row + cleanup, pure of process globals", async () => {
  const prevExitCode = process.exitCode;
  const env = { NEXT_PUBLIC_SUPABASE_URL: SUPA_URL, SUPABASE_SECRET_KEY: SERVICE_KEY };
  const envSnapshot = { ...env };
  const logs = [];
  const world = createHappyWorld();

  const result = await runCrossDevice(
    baseCrossOpts(world, {
      env,
      log: (m) => logs.push(String(m)),
    }),
  );

  assert.deepEqual(result.failures, []);
  assert.equal(result.exitCode, 0);
  assert.equal(process.exitCode, prevExitCode);
  assert.deepEqual(env, envSnapshot);

  // Cursor ingest mirrored the real device cursor rows, without server columns.
  const ingestCalls = world.router.calls.filter((c) => c.method === "POST" && c.url.includes("token-usage-ingest"));
  assert.equal(ingestCalls.length, 2);
  const mirrored = ingestCalls[0].body.hourly;
  assert.equal(mirrored.length, 1);
  assert.equal(mirrored[0].source, "cursor");
  assert.equal(mirrored[0].total_tokens, 500000);
  assert.ok(!("user_id" in mirrored[0]) && !("device_id" in mirrored[0]));

  // Non-keep default cleans up exactly once at end (no stale device at start).
  const revokeCalls = world.router.calls.filter(
    (c) => c.method === "PATCH" && c.url.includes("/rest/v1/token_devices?id=eq.syn-device-id"),
  );
  assert.equal(revokeCalls.length, 1);
  assert.ok(logs.some((l) => l.includes("PASS: Cursor rows did not double")));
});

test("runCrossDevice fails when Cursor rows double the combined total, still cleans up", async () => {
  const logs = [];
  const world = createHappyWorld({ totalAfterDelta: SYNTHETIC_TOTAL + 500_000 });
  const result = await runCrossDevice(baseCrossOpts(world, { log: (m) => logs.push(String(m)) }));

  assert.equal(result.exitCode, 1);
  assert.ok(result.failures.some((m) => m.includes("Cursor rows must not double")));
  assert.ok(world.router.calls.some((c) => c.method === "PATCH" && c.url.includes("token_devices?id=eq.syn-device-id")));
  assert.ok(logs.some((l) => l.includes("FAIL:")));
});

test("runCrossDevice --keep skips cleanup after checks", async () => {
  const world = createHappyWorld();
  const result = await runCrossDevice(baseCrossOpts(world, { argv: baseCrossArgs(["--keep"]) }));
  assert.equal(result.exitCode, 0);
  assert.ok(!world.router.calls.some((c) => c.method === "DELETE"));
});

test("runCrossDevice aborts before ingest when poll lacks device_id (never cleans undefined id)", async () => {
  const world = createHappyWorld({
    pollData: { status: "approved", device_token: "synthetic-device-token" },
  });
  const result = await runCrossDevice(baseCrossOpts(world));
  assert.equal(result.exitCode, 1);
  assert.ok(!world.router.calls.some((c) => c.url.includes("token-usage-ingest")));
  assert.ok(
    !world.router.calls.some((c) => String(c.url).includes("undefined")),
    "never issue PostgREST filters with literal undefined",
  );
});
