import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  compareDesktopVersions,
  evaluateRollingRelease,
  parseDesktopVersion,
} from "../../../scripts/admin/desktop-release/rolling-release-guard.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const GUARD_SCRIPT = join(
  REPO_ROOT,
  "scripts/admin/desktop-release/rolling-release-guard.mjs",
);

test("desktop versions compare numerically with semver prerelease precedence", () => {
  assert.equal(compareDesktopVersions("0.10.0", "0.9.9"), 1);
  assert.equal(compareDesktopVersions("1.0.0-rc.1", "1.0.0"), -1);
  assert.equal(compareDesktopVersions("1.0.0-rc.10", "1.0.0-rc.2"), 1);
  assert.equal(compareDesktopVersions("1.0.0+build.1", "1.0.0+build.2"), 0);
  assert.deepEqual(parseDesktopVersion("v1.2.3").core, [1, 2, 3]);
});

test("desktop version parsing fails closed on malformed values", () => {
  for (const value of ["", "latest", "1.2", "01.2.3", "1.2.3-01", "1.2.3+"]) {
    assert.throws(() => parseDesktopVersion(value), /invalid desktop version/i);
  }
});

test("rolling guard publishes only a strictly newer manifest", () => {
  assert.equal(
    evaluateRollingRelease({ incoming: { version: "0.6.7" }, current: null }).action,
    "publish",
  );
  assert.equal(
    evaluateRollingRelease({
      incoming: { version: "0.6.8" },
      current: { version: "0.6.7" },
    }).action,
    "publish",
  );
  assert.equal(
    evaluateRollingRelease({
      incoming: { version: "0.6.6" },
      current: { version: "0.6.7" },
    }).action,
    "skip",
  );
  assert.equal(
    evaluateRollingRelease({
      incoming: { version: "0.6.7" },
      current: { version: "0.6.7" },
    }).action,
    "skip",
  );
});

test("rolling guard rejects tag drift and malformed current manifests", () => {
  assert.throws(
    () =>
      evaluateRollingRelease({
        incoming: { version: "0.6.8" },
        current: null,
        expectedVersion: "0.6.7",
      }),
    /does not match tag/,
  );
  assert.throws(
    () =>
      evaluateRollingRelease({
        incoming: { version: "0.6.8" },
        current: { version: "broken" },
      }),
    /invalid desktop version/i,
  );
});

test("rolling guard CLI distinguishes publish, skip, and invalid input", () => {
  const dir = mkdtempSync(join(tmpdir(), "tokenusage-desktop-guard-"));
  try {
    const incoming = join(dir, "incoming.json");
    const current = join(dir, "current.json");
    writeFileSync(incoming, JSON.stringify({ version: "0.6.8" }));
    writeFileSync(current, JSON.stringify({ version: "0.6.7" }));

    const publish = spawnSync(process.execPath, [GUARD_SCRIPT, incoming, current, "0.6.8"], {
      encoding: "utf8",
    });
    assert.equal(publish.status, 0, publish.stderr);
    assert.equal(JSON.parse(publish.stdout).action, "publish");

    const firstRelease = spawnSync(
      process.execPath,
      [GUARD_SCRIPT, incoming, "-", "0.6.8"],
      { encoding: "utf8" },
    );
    assert.equal(firstRelease.status, 0, firstRelease.stderr);
    assert.equal(JSON.parse(firstRelease.stdout).action, "publish");

    writeFileSync(incoming, JSON.stringify({ version: "0.6.6" }));
    const skip = spawnSync(process.execPath, [GUARD_SCRIPT, incoming, current, "0.6.6"], {
      encoding: "utf8",
    });
    assert.equal(skip.status, 10, skip.stderr);
    assert.equal(JSON.parse(skip.stdout).action, "skip");

    writeFileSync(incoming, JSON.stringify({ version: "0.6.9" }));
    const invalid = spawnSync(process.execPath, [GUARD_SCRIPT, incoming, current, "0.6.8"], {
      encoding: "utf8",
    });
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /does not match tag/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rolling workflow checks the current manifest before clobbering assets", () => {
  const workflow = readFileSync(
    join(REPO_ROOT, ".github/workflows/release-desktop-latest.yml"),
    "utf8",
  );

  assert.ok(workflow.includes("gh release download desktop-latest"));
  assert.ok(workflow.includes("rolling-release-guard.mjs"));
  assert.ok(workflow.includes('"$VERSION"'));
  assert.ok(workflow.includes("should_publish=true"));
  assert.ok(workflow.includes("should_publish=false"));
  assert.ok(workflow.includes("steps.guard.outputs.should_publish == 'true'"));
  assert.ok(workflow.includes("--clobber"));

  // The guard is a repo script, so the job must check out the repository first.
  const checkoutIdx = workflow.search(/uses:\s*actions\/checkout@[0-9a-f]{40}/);
  const guardIdx = workflow.indexOf("rolling-release-guard.mjs");
  assert.ok(checkoutIdx >= 0, "rolling workflow must check out the repository");
  assert.ok(checkoutIdx < guardIdx, "checkout must run before the guard script");
});
