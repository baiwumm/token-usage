import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  checkReleaseAncestry,
  evaluateReleaseAncestry,
} from "../admin/check-release-ancestry.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const GUARD_SCRIPT = join(REPO_ROOT, "scripts/admin/check-release-ancestry.mjs");

test("release ancestry allows only the current main tip", () => {
  assert.equal(
    evaluateReleaseAncestry({ commit: "b", mainTip: "b", isAncestor: true }).allowed,
    true,
  );
  assert.equal(
    evaluateReleaseAncestry({ commit: "a", mainTip: "b", isAncestor: true }).allowed,
    false,
    "a stale main ancestor must not publish",
  );
  assert.equal(
    evaluateReleaseAncestry({ commit: "c", mainTip: "b", isAncestor: false }).allowed,
    false,
    "a side-branch commit must not publish",
  );
});

test("release ancestry fails closed on missing identities", () => {
  assert.throws(
    () => evaluateReleaseAncestry({ commit: "", mainTip: "b", isAncestor: true }),
    /commit/i,
  );
  assert.throws(
    () => evaluateReleaseAncestry({ commit: "a", mainTip: "", isAncestor: true }),
    /main tip/i,
  );
});

test("release ancestry CLI distinguishes current, stale, and foreign commits", () => {
  const dir = mkdtempSync(join(tmpdir(), "tokenusage-release-ancestry-"));
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "test@example.invalid");
    git("config", "user.name", "Test");
    writeFileSync(join(dir, "file.txt"), "a\n");
    git("add", "file.txt");
    git("commit", "-qm", "a");
    const stale = git("rev-parse", "HEAD");
    writeFileSync(join(dir, "file.txt"), "b\n");
    git("commit", "-qam", "b");
    const current = git("rev-parse", "HEAD");
    git("checkout", "-qb", "side");
    writeFileSync(join(dir, "file.txt"), "c\n");
    git("commit", "-qam", "c");
    const foreign = git("rev-parse", "HEAD");
    git("checkout", "-q", "main");

    git("remote", "add", "origin", ".");
    git("fetch", "--no-tags", "origin", "main:refs/remotes/origin/main");
    const allowed = spawnSync(process.execPath, [GUARD_SCRIPT, current, "origin/main"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.equal(JSON.parse(allowed.stdout).allowed, true);

    const rejected = spawnSync(process.execPath, [GUARD_SCRIPT, stale, "origin/main"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.equal(JSON.parse(rejected.stdout).allowed, false);
    assert.match(rejected.stdout, /stale/i);

    const notOnMain = spawnSync(process.execPath, [GUARD_SCRIPT, foreign, "origin/main"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(notOnMain.status, 1, notOnMain.stderr);
    assert.equal(JSON.parse(notOnMain.stdout).allowed, false);
    assert.match(notOnMain.stdout, /not an ancestor/i);

    assert.throws(
      () => checkReleaseAncestry({ cwd: dir, commit: "missing-ref", mainRef: "origin/main" }),
      /revision|ambiguous/i,
    );
    git("tag", "-a", "release-current", "-m", "release current");
    assert.equal(
      checkReleaseAncestry({ cwd: dir, commit: "release-current", mainRef: "origin/main" }).allowed,
      true,
    );

    git("commit", "--allow-empty", "-qm", "next main");
    assert.equal(
      checkReleaseAncestry({ cwd: dir, commit: current, mainRef: "origin/main" }).allowed,
      true,
      "without the workflow fetch, a tag on the stale local tip would still pass",
    );
    git("fetch", "--no-tags", "origin", "main:refs/remotes/origin/main");
    assert.equal(
      checkReleaseAncestry({ cwd: dir, commit: current, mainRef: "origin/main" }).allowed,
      false,
      "refreshing origin/main rejects the now-stale tag commit",
    );
    assert.equal(
      checkReleaseAncestry({ cwd: dir, commit: "HEAD", mainRef: "origin/main" }).allowed,
      true,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("both release workflows check the tag commit against current origin/main", () => {
  for (const file of ["release-cli.yml", "release-desktop.yml"]) {
    const workflow = readFileSync(join(REPO_ROOT, ".github/workflows", file), "utf8");
    const guard = 'node scripts/admin/check-release-ancestry.mjs "$GITHUB_SHA" origin/main';
    const install = "run: pnpm install --frozen-lockfile";
    const fetch = "git fetch --no-tags origin main:refs/remotes/origin/main";
    assert.ok(workflow.includes("fetch-depth: 0"), `${file} keeps full history available`);
    assert.ok(workflow.includes(fetch), `${file} refreshes main immediately before checking`);
    assert.ok(workflow.includes(guard), `${file} calls the ancestry guard`);
    assert.ok(workflow.indexOf(fetch) < workflow.indexOf(guard));
    assert.ok(
      workflow.indexOf(guard) < workflow.indexOf(install),
      `${file} guards before install scripts run`,
    );
  }
  const ci = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
  assert.ok(ci.includes("node --test scripts/ci/release-ancestry.test.mjs"));
});
