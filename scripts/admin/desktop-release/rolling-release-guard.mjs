// Guard the desktop-latest rolling release against downgrades. The mirror
// workflow runs for every published desktop-v* release, including an older tag
// published after a newer one; only a strictly newer manifest may replace the
// updater endpoint and fixed-name installer.
//
// Usage: node rolling-release-guard.mjs <incoming latest.json> [current latest.json|-] [expected tag version]

import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SEMVER =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function parseDesktopVersion(value) {
  if (typeof value !== "string") {
    throw new Error(`invalid desktop version: ${String(value)}`);
  }
  const match = value.trim().match(SEMVER);
  if (!match) {
    throw new Error(`invalid desktop version: ${value}`);
  }

  const core = match.slice(1, 4).map(Number);
  if (core.some((part) => !Number.isSafeInteger(part))) {
    throw new Error(`invalid desktop version: ${value}`);
  }
  const prerelease = match[4] ? match[4].split(".") : [];
  for (const identifier of prerelease) {
    if (/^\d+$/.test(identifier) && identifier.length > 1 && identifier.startsWith("0")) {
      throw new Error(`invalid desktop version: ${value}`);
    }
  }

  return { core, prerelease };
}

function comparePrerelease(left, right) {
  if (left.length === 0 && right.length === 0) return 0;
  if (left.length === 0) return 1;
  if (right.length === 0) return -1;

  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;

    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) return BigInt(a) < BigInt(b) ? -1 : 1;
    if (aNumeric) return -1;
    if (bNumeric) return 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

export function compareDesktopVersions(left, right) {
  const a = parseDesktopVersion(left);
  const b = parseDesktopVersion(right);
  for (let index = 0; index < a.core.length; index += 1) {
    if (a.core[index] !== b.core[index]) {
      return a.core[index] < b.core[index] ? -1 : 1;
    }
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

export function evaluateRollingRelease({ incoming, current, expectedVersion }) {
  if (!incoming || typeof incoming !== "object") {
    throw new Error("invalid incoming desktop manifest");
  }
  parseDesktopVersion(incoming.version);
  if (expectedVersion !== undefined && incoming.version !== expectedVersion) {
    throw new Error(
      `incoming desktop manifest version ${incoming.version} does not match tag ${expectedVersion}`,
    );
  }

  const base = {
    incomingVersion: incoming.version,
    currentVersion: current?.version ?? null,
  };
  if (current === null || current === undefined) {
    return { ...base, action: "publish", reason: "no rolling manifest exists yet" };
  }
  if (!current || typeof current !== "object") {
    throw new Error("invalid current desktop manifest");
  }
  parseDesktopVersion(current.version);

  const comparison = compareDesktopVersions(incoming.version, current.version);
  if (comparison < 0) {
    return {
      ...base,
      action: "skip",
      reason: `incoming ${incoming.version} is older than rolling ${current.version}`,
    };
  }
  if (comparison === 0) {
    return {
      ...base,
      action: "skip",
      reason: `rolling release already serves ${current.version}`,
    };
  }
  return {
    ...base,
    action: "publish",
    reason: `incoming ${incoming.version} is newer than rolling ${current.version}`,
  };
}

function main() {
  const [incomingPath, currentPath, expectedVersion] = process.argv.slice(2);
  if (!incomingPath) {
    throw new Error(
      "usage: rolling-release-guard.mjs <incoming latest.json> [current latest.json] [expected tag version]",
    );
  }
  const incoming = JSON.parse(readFileSync(incomingPath, "utf8"));
  const hasCurrent = currentPath && currentPath !== "-";
  if (hasCurrent && !existsSync(currentPath)) {
    throw new Error(`current rolling manifest missing: ${currentPath}`);
  }
  const current = hasCurrent ? JSON.parse(readFileSync(currentPath, "utf8")) : null;
  const result = evaluateRollingRelease({ incoming, current, expectedVersion });
  console.log(JSON.stringify(result));
  process.exitCode = result.action === "publish" ? 0 : 10;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
