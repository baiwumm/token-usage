import assert from "node:assert/strict";
import { test } from "node:test";

import twoDevice from "../selfhost/verify-two-device.cjs";

const {
  buildReport,
  dayOffsetFromToday,
  fetchJson,
  formatReport,
  loadToken,
  parseExpectations,
  readArg,
  runTwoDevice,
} = twoDevice;

function jsonResponse(status, body, rawText) {
  const text = rawText !== undefined ? rawText : JSON.stringify(body ?? null);
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() {
      return text;
    },
  };
}

function makeFakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    for (const route of routes) {
      if (url.includes(route.match)) {
        const value = typeof route.reply === "function" ? route.reply(url, init) : route.reply;
        if (value instanceof Error) throw value;
        return value;
      }
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  return { impl, calls };
}

const SUMMARY_OK = {
  total_tokens: 105000,
  devices: [
    { device_id: "d1", device_name: "pc-one", total_tokens: 60000, last_hour: "2026-12-01T00:00:00.000Z" },
    { device_id: "d2", device_name: "pc-two", total_tokens: 40000, last_hour: "2026-12-01T01:00:00.000Z" },
    { device_id: "d3", device_name: "idle-pc", total_tokens: 0, active: false },
  ],
};

const DEVICES_OK = {
  devices: [
    { id: "d1", device_name: "pc-one", total_tokens: 60000 },
    { id: "d2", device_name: "pc-two", total_tokens: 40000 },
    { id: "d3", device_name: "idle-pc", total_tokens: 0 },
  ],
  account_sources: [{ source: "cursor", total_tokens: 5000 }],
};

// Real account-summary has no top-level `devices` array; its total_tokens sums
// canonical machine + account-level rows. Here machine = 60000 + 40000 = 100000
// and account-level cursor = 5000, so combined total = 105000.
const SUMMARY_MATCH = { total_tokens: 105000 };
const DEVICES_MATCH = {
  devices: [
    { id: "d1", device_name: "pc-one", total_tokens: 60000 },
    { id: "d2", device_name: "pc-two", total_tokens: 40000 },
  ],
  account_sources: [{ source: "cursor", total_tokens: 5000 }],
};

function okRoutes(summary = SUMMARY_MATCH, devices = DEVICES_MATCH) {
  return [
    { match: "token-usage-account-summary", reply: jsonResponse(200, summary) },
    { match: "token-usage-account-devices", reply: jsonResponse(200, devices) },
  ];
}

function baseArgs(extra = []) {
  return [
    "node",
    "verify-two-device.cjs",
    "--token",
    "dt_test_token",
    "--base-url",
    "https://dash.example.test/api/",
    ...extra,
  ];
}

test("readArg ignores flag-like values and readArg list stays safe", () => {
  assert.equal(readArg("--token", ["--token", "abc"]), "abc");
  assert.equal(readArg("--token", ["--token", "--json"]), null);
  assert.equal(readArg("--token", ["--token"]), null);
  assert.equal(readArg("--token", []), null);
});

test("loadToken supports camelCase and snake_case keys, trailing slash trim, and clear errors", () => {
  const camel = loadToken("C:\\fake\\config.json", {
    readFileSync: () => JSON.stringify({ deviceToken: "tok1", deviceTokenBaseUrl: "https://a.example.test/api/" }),
  });
  assert.deepEqual(camel, { token: "tok1", baseUrl: "https://a.example.test/api" });

  const snake = loadToken("/fake/config.json", {
    readFileSync: () => JSON.stringify({ device_token: "tok2", baseUrl: "https://b.example.test/api/" }),
  });
  assert.deepEqual(snake, { token: "tok2", baseUrl: "https://b.example.test/api" });

  assert.throws(
    () => loadToken("/x.json", { readFileSync: () => JSON.stringify({ baseUrl: "https://x" }) }),
    /no deviceToken in \/x\.json/,
  );
  assert.throws(
    () => loadToken("/x.json", { readFileSync: () => JSON.stringify({ deviceToken: "t" }) }),
    /no baseUrl in \/x\.json/,
  );
});

test("fetchJson passes Bearer token, parses JSON, and wraps non-JSON body in raw (<=300 chars)", async () => {
  const { impl, calls } = makeFakeFetch([
    { match: "/ok", reply: jsonResponse(200, { hello: "world" }) },
    { match: "/bad", reply: jsonResponse(502, null, "bad gateway ".repeat(40)) },
  ]);
  const ok = await fetchJson("https://x.test/ok", "secret-token", impl);
  assert.deepEqual(ok, { status: 200, body: { hello: "world" } });
  assert.equal(calls[0].init.headers.Authorization, "Bearer secret-token");
  assert.equal(calls[0].init.headers.Accept, "application/json");

  const bad = await fetchJson("https://x.test/bad", "secret-token", impl);
  assert.equal(bad.status, 502);
  assert.equal(bad.body.raw.length, 300);
});

test("dayOffsetFromToday is deterministic for a fixed nowMs", () => {
  const now = Date.parse("2026-12-31T12:00:00.000Z");
  assert.equal(dayOffsetFromToday(0, now), "2026-12-31");
  assert.equal(dayOffsetFromToday(-1095, now), "2024-01-01");
  assert.equal(dayOffsetFromToday(1, now), "2027-01-01");
});

test("parseExpectations supports names with '=', trims, rejects bad values, last wins", () => {
  const map = parseExpectations(["  pc-one = 100 ", "my=pc=250", "pc-one=300"]);
  assert.equal(map.get("pc-one"), 300);
  assert.equal(map.get("my=pc"), 250);
  assert.equal(map.size, 2);

  for (const bad of ["no-equals", "=50", " =50", "pc=-1", "pc=NaN", "pc=Infinity", "pc="]) {
    assert.throws(() => parseExpectations([bad]), /--expect-device expects name=total/);
  }
});

test("buildReport handles summary devices vs device_view sources, null safety and active filter", () => {
  const fromSummary = buildReport(SUMMARY_OK, DEVICES_OK);
  assert.equal(fromSummary.device_sum_source, "summary");
  assert.equal(fromSummary.device_sum, 100000);
  assert.equal(fromSummary.active_devices.length, 2);
  assert.equal(fromSummary.combined_total, 105000);
  assert.equal(fromSummary.machine_plus_account_sum, 105000);
  assert.deepEqual(fromSummary.account_sources, DEVICES_OK.account_sources);

  const fromViewOnly = buildReport({ total_tokens: 105000 }, DEVICES_OK);
  assert.equal(fromViewOnly.device_sum_source, "device_view");
  assert.equal(fromViewOnly.device_sum, 100000);
  assert.equal(fromViewOnly.active_devices.length, 2);
  assert.deepEqual(fromViewOnly.active_devices[0], {
    device_name: "pc-one",
    device_id: "d1",
    total_tokens: 60000,
    last_hour: null,
  });

  const nullSummary = buildReport(null, null);
  assert.equal(nullSummary.combined_total, 0);
  assert.equal(nullSummary.device_sum, 0);
  assert.equal(nullSummary.account_sources, null);
  assert.equal(nullSummary.machine_plus_account_sum, undefined);

  const partialView = buildReport({ total_tokens: 5 }, {});
  assert.equal(partialView.machine_plus_account_sum, 0);
});

test("formatReport renders pass and fail text with device and account lines", () => {
  const okReport = { ...buildReport(SUMMARY_MATCH, DEVICES_MATCH), checks_failed: [] };
  const passText = formatReport(okReport, "https://dash.example.test/api");
  assert.ok(passText.includes("Combined total: 105,000"));
  assert.ok(passText.includes("pc-one: 60,000"));
  assert.ok(passText.includes("account-level cursor: 5,000"));
  assert.ok(passText.includes("All two-device checks passed"));

  const failText = formatReport({ ...okReport, checks_failed: ["boom"] }, "https://dash.example.test/api");
  assert.ok(failText.includes("FAILED:\n  - boom"));
});

test("runTwoDevice passes end-to-end with --expect-total and --expect-device and leaves process.exitCode untouched", async () => {
  const prevExitCode = process.exitCode;
  const logs = [];
  const { impl, calls } = makeFakeFetch(okRoutes());

  const { report, exitCode } = await runTwoDevice({
    argv: baseArgs([
      "--json",
      "--expect-total",
      "105000",
      "--expect-device",
      "pc-one=60000",
      "--expect-device",
      "pc-two=40000",
    ]),
    fetchImpl: impl,
    log: (m) => logs.push(String(m)),
  });

  assert.equal(exitCode, 0);
  assert.deepEqual(report.checks_failed, []);
  assert.equal(JSON.parse(logs[0]).combined_total, 105000);
  assert.equal(calls.length, 2);
  const summaryUrl = new URL(calls[0].url);
  const devicesUrl = new URL(calls[1].url);
  assert.equal(summaryUrl.origin + summaryUrl.pathname, "https://dash.example.test/api/functions/token-usage-account-summary");
  assert.equal(devicesUrl.origin + devicesUrl.pathname, "https://dash.example.test/api/functions/token-usage-account-devices");
  assert.ok(summaryUrl.searchParams.get("from"));
  assert.equal(summaryUrl.searchParams.get("from"), devicesUrl.searchParams.get("from"));
  assert.equal(summaryUrl.searchParams.get("to"), devicesUrl.searchParams.get("to"));
  assert.equal(calls[0].init.headers.Authorization, "Bearer dt_test_token");
  assert.equal(process.exitCode, prevExitCode);
});

test("runTwoDevice detects non-200, too few active devices, and reconciliation mismatches", async () => {
  const run = async (routes, extra = []) => {
    const { impl } = makeFakeFetch(routes);
    return runTwoDevice({ argv: baseArgs(["--json", ...extra]), fetchImpl: impl, log: () => {} });
  };

  const non200 = await run([
    { match: "token-usage-account-summary", reply: jsonResponse(401, { error: "unauthorized" }) },
    { match: "token-usage-account-devices", reply: jsonResponse(200, DEVICES_MATCH) },
  ]);
  assert.equal(non200.exitCode, 1);
  assert.ok(non200.report.checks_failed.some((m) => m.includes("HTTP 401")));

  const oneActive = await run(
    okRoutes(
      { total_tokens: 105000 },
      {
        devices: [
          { id: "d1", device_name: "pc-one", total_tokens: 60000 },
          { id: "d3", device_name: "idle-pc", total_tokens: 0 },
        ],
        account_sources: [{ source: "cursor", total_tokens: 45000 }],
      },
    ),
  );
  assert.equal(oneActive.exitCode, 1);
  assert.ok(oneActive.report.checks_failed.some((m) => m.includes("at least 2 active devices")));

  const drift = await run(okRoutes(SUMMARY_MATCH, {
    devices: [
      { id: "d1", device_name: "pc-one", total_tokens: 60000 },
      { id: "d2", device_name: "pc-two", total_tokens: 45000 },
    ],
    account_sources: [{ source: "cursor", total_tokens: 5000 }],
  }));
  assert.equal(drift.exitCode, 1);
  assert.ok(drift.report.checks_failed.some((m) => m.includes("machine + account sum")));
});

test("runTwoDevice fails closed on non-numeric --expect-total instead of silently skipping it", async () => {
  for (const badValue of ["abc", "NaN", "-5", "Infinity", null]) {
    const extra = badValue === null ? ["--expect-total"] : ["--expect-total", badValue];
    const { impl } = makeFakeFetch(okRoutes());
    const { report, exitCode } = await runTwoDevice({
      argv: baseArgs(["--json", ...extra]),
      fetchImpl: impl,
      log: () => {},
    });
    assert.equal(exitCode, 1, `--expect-total ${badValue} must exit 1`);
    assert.ok(report.checks_failed.some((m) => /--expect-total/.test(m)));
  }
});

test("runTwoDevice reports invalid --expect-device in checks_failed (including --json mode)", async () => {
  const { impl } = makeFakeFetch(okRoutes());
  const { report, exitCode } = await runTwoDevice({
    argv: baseArgs(["--json", "--expect-device", "bad-without-equals", "--expect-device", "pc-missing=10"]),
    fetchImpl: impl,
    log: () => {},
  });
  assert.equal(exitCode, 1);
  assert.ok(report.checks_failed.some((m) => m.includes("--expect-device expects name=total")));
  assert.ok(report.checks_failed.some((m) => m.includes("pc-missing not found")));
});

test("runTwoDevice loads token from config when --token alone is passed (or no args)", async () => {
  const { impl, calls } = makeFakeFetch(okRoutes());
  const configJson = JSON.stringify({
    deviceToken: "from-file-token",
    deviceTokenBaseUrl: "https://file.example.test/api/",
  });
  const { exitCode } = await runTwoDevice({
    argv: ["node", "verify-two-device.cjs", "--token", "ignored-because-incomplete-pair"],
    fetchImpl: impl,
    readFileSync: (p) => {
      assert.ok(String(p).endsWith("config.json"));
      return configJson;
    },
    homedir: "E:\\fake-home",
    log: () => {},
  });
  assert.equal(exitCode, 0);
  assert.ok(calls[0].url.startsWith("https://file.example.test/api/functions/token-usage-account-summary"));
  assert.equal(calls[0].init.headers.Authorization, "Bearer from-file-token");

  // Missing config file returns exitCode 1 without network calls.
  const { calls: noCalls, impl: impl2 } = makeFakeFetch(okRoutes());
  const missing = await runTwoDevice({
    argv: ["node", "verify-two-device.cjs"],
    fetchImpl: impl2,
    readFileSync: () => {
      throw new Error("ENOENT");
    },
    homedir: "E:\\fake-home",
    log: () => {},
    error: () => {},
  });
  assert.equal(missing.exitCode, 1);
  assert.equal(noCalls.length, 0);
});
