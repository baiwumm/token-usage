import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const config = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../edgeone.json", import.meta.url)), "utf8"),
);

function headersFor(source) {
  return Object.fromEntries(
    (config.headers.find((entry) => entry.source === source)?.headers || []).map(
      ({ key, value }) => [key.toLowerCase(), value],
    ),
  );
}

test("EdgeOne builds on Node 22.19+ without the ESM compatibility flag", () => {
  const [major, minor] = config.nodeVersion.split(".").map(Number);
  assert.ok(major > 22 || (major === 22 && minor >= 19));
  assert.equal(config.buildCommand.includes("--experimental-require-module"), false);
});

test("EdgeOne serves the static search index as JSON", () => {
  assert.equal(
    headersFor("/api/search")["content-type"],
    "application/json; charset=utf-8",
  );
  assert.match(headersFor("/api/search")["cache-control"], /max-age=0/);
});

test("EdgeOne never long-caches the deployment verification marker", () => {
  assert.equal(
    headersFor("/deployment.json")["content-type"],
    "application/json; charset=utf-8",
  );
  assert.match(headersFor("/deployment.json")["cache-control"], /max-age=0/);
});

test("EdgeOne keeps the global security headers", () => {
  const headers = headersFor("/*");
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["x-frame-options"], "DENY");
  assert.equal(headers["referrer-policy"], "strict-origin-when-cross-origin");
});
