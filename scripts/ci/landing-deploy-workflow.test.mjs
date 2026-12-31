import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const workflow = fs.readFileSync(
  new URL("../../.github/workflows/deploy-landing.yml", import.meta.url),
  "utf8",
);
const rootPackage = JSON.parse(
  fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);
const edgeone = JSON.parse(
  fs.readFileSync(new URL("../../edgeone.json", import.meta.url), "utf8"),
);

test("landing deploy regression tests are part of the standard gate", () => {
  assert.equal(rootPackage.scripts["test:ci"], 'node --test "scripts/ci/*.test.mjs"');
  assert.ok(rootPackage.scripts.verify.includes("pnpm test:ci"));
});

test("landing deploy workflow covers every build input", () => {
  for (const input of [
    "apps/landing/**",
    "edgeone.json",
    "packages/cli/package.json",
    "README.md",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "package.json",
    ".npmrc",
    ".github/workflows/deploy-landing.yml",
  ]) {
    assert.ok(workflow.includes(`- '${input}'`), `missing trigger input: ${input}`);
  }
  assert.ok(!workflow.includes("scripts/sync-brand-logos.mjs"), "landing build does not sync brand logos");
});

test("landing deploy workflow preflights the same Node version as EdgeOne", () => {
  assert.ok(workflow.includes(`node-version: ${edgeone.nodeVersion}`));
});

test("landing deploy workflow stamps public input before EdgeOne's normal build", () => {
  const marker = workflow.indexOf("landing-deployment-marker.mjs write");
  const buildCommand = workflow.indexOf("pnpm build:landing:deploy");
  const artifactCheck = workflow.indexOf("test -f apps/landing/out/deployment.json");
  const push = workflow.indexOf("git push --force origin");
  assert.ok(marker >= 0 && buildCommand > marker, "marker must exist before the normal build");
  assert.ok(artifactCheck > buildCommand, "local build must copy the marker into out/");
  assert.ok(push > artifactCheck, "release branch must receive the stamped public input");
  assert.ok(!workflow.includes("TOKEN_USAGE_SNAPSHOT_SYNC: off"), "deployment must keep snapshot refresh semantics");
  assert.ok(workflow.includes("if: github.ref == 'refs/heads/main'"), "manual dispatch must stay on main");
});

test("landing deploy workflow verifies the live marker for the same run", () => {
  assert.ok(workflow.includes("DEPLOY_SHA: ${{ github.sha }}"));
  assert.ok(workflow.includes("DEPLOYMENT_ID: ${{ github.run_id }}-${{ github.run_attempt }}"));
  assert.ok(workflow.includes("pnpm install --frozen-lockfile"));
  assert.ok(workflow.includes("landing-deployment-marker.mjs verify https://www.token-usage.cc"));
  assert.ok(workflow.indexOf("landing-deployment-marker.mjs verify") > workflow.indexOf("git push --force"));
});
