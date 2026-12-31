import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createLandingDeploymentMarker,
  waitForLandingDeployment,
  writeLandingDeploymentMarker,
} from "./landing-deployment-marker.mjs";

const sha = "0123456789abcdef0123456789abcdef01234567";
const deploymentId = "123456-2";

test("landing deployment marker carries the exact source commit and run identity", () => {
  const now = new Date("2026-12-31T02:00:00.000Z");
  assert.deepEqual(createLandingDeploymentMarker({ sha, deploymentId, now }), {
    sha,
    deploymentId,
    deployedAt: now.toISOString(),
  });
});

test("landing deployment marker rejects invalid commit and run identities", () => {
  assert.throws(() => createLandingDeploymentMarker({ sha: "main", deploymentId }), /sha/i);
  assert.throws(() => createLandingDeploymentMarker({ sha, deploymentId: "../escape" }), /deployment.?id/i);
  assert.throws(() => createLandingDeploymentMarker({ sha }), /deployment.?id/i);
});

test("landing deployment marker is written as static JSON", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tokenusage-landing-marker-"));
  try {
    const outputPath = path.join(dir, "out", "deployment.json");
    const marker = await writeLandingDeploymentMarker({
      outputPath,
      sha,
      deploymentId,
      now: new Date("2026-12-31T02:00:00.000Z"),
    });
    assert.deepEqual(JSON.parse(await fs.readFile(outputPath, "utf8")), marker);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("landing deployment verification waits for the current run instead of accepting a stale marker", async () => {
  const expected = createLandingDeploymentMarker({ sha, deploymentId });
  const requests = [];
  let attempts = 0;
  const actual = await waitForLandingDeployment({
    origin: "https://www.token-usage.cc/",
    marker: expected,
    timeoutMs: 1_000,
    intervalMs: 1,
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      attempts += 1;
      const body = attempts === 1
        ? { ...expected, deploymentId: "123456-1" }
        : expected;
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    sleep: async () => {},
  });
  assert.deepEqual(actual, expected);
  assert.equal(attempts, 2);
  assert.equal(requests[0].url, "https://www.token-usage.cc/deployment.json?deployment=123456-2");
  assert.equal(requests[0].options.cache, "no-store");
});

test("landing deployment verification fails closed after its deadline", async () => {
  const marker = createLandingDeploymentMarker({ sha, deploymentId });
  await assert.rejects(
    waitForLandingDeployment({
      origin: "https://www.token-usage.cc",
      marker,
      timeoutMs: 0,
      intervalMs: 1,
      fetchImpl: async () => new Response("not json", { status: 200 }),
      sleep: async () => {},
    }),
    /timed out/i,
  );
});

test("landing deployment verification aborts a hung request within its budget", async () => {
  const marker = createLandingDeploymentMarker({
    sha: "a".repeat(40),
    deploymentId: "123-1",
  });
  const started = Date.now();
  await assert.rejects(
    () => waitForLandingDeployment({
      origin: "https://example.test",
      marker,
      timeoutMs: 80,
      requestTimeoutMs: 20,
      intervalMs: 5,
      sleep: async () => {},
      fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    }),
    /timed out after 80ms/,
  );
  assert.ok(Date.now() - started < 500, "a hung response must not consume the outer job timeout");
});
