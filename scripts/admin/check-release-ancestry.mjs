// Release tags must point at the current origin/main tip. Being merely an
// ancestor is not enough: a tag pushed on an old main commit would otherwise
// publish stale code while still passing the workflow's version checks.

import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function evaluateReleaseAncestry({ commit, mainTip, isAncestor }) {
  if (typeof commit !== "string" || commit.length === 0) {
    throw new Error("release commit is required");
  }
  if (typeof mainTip !== "string" || mainTip.length === 0) {
    throw new Error("main tip is required");
  }
  if (typeof isAncestor !== "boolean") {
    throw new Error("ancestor check result is required");
  }

  const base = { commit, mainTip };
  if (!isAncestor) {
    return { ...base, allowed: false, reason: "release commit is not an ancestor of main" };
  }
  if (commit !== mainTip) {
    return {
      ...base,
      allowed: false,
      reason: "release commit is a stale main ancestor; tag the current origin/main tip",
    };
  }
  return { ...base, allowed: true, reason: "release commit is the current main tip" };
}

function resolveCommit(ref, cwd) {
  return execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function checkReleaseAncestry({
  commit = process.env.GITHUB_SHA,
  mainRef = "origin/main",
  cwd = process.cwd(),
} = {}) {
  if (!commit) throw new Error("release commit is required");
  if (!mainRef) throw new Error("main tip is required");

  const resolvedCommit = resolveCommit(commit, cwd);
  const mainTip = resolveCommit(mainRef, cwd);
  const ancestry = spawnSync("git", ["merge-base", "--is-ancestor", resolvedCommit, mainTip], {
    cwd,
    encoding: "utf8",
  });
  if (ancestry.error) throw ancestry.error;
  if (ancestry.status !== 0 && ancestry.status !== 1) {
    throw new Error(`git merge-base failed with exit code ${ancestry.status}`);
  }
  return evaluateReleaseAncestry({
    commit: resolvedCommit,
    mainTip,
    isAncestor: ancestry.status === 0,
  });
}

function main() {
  const [commit, mainRef = "origin/main"] = process.argv.slice(2);
  const result = checkReleaseAncestry({ commit, mainRef });
  console.log(JSON.stringify(result));
  if (!result.allowed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
