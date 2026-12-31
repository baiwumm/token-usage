import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SHA_PATTERN = /^[0-9a-f]{40}$/;
const DEPLOYMENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function createLandingDeploymentMarker({ sha, deploymentId, now = new Date() }) {
  if (typeof sha !== "string" || !SHA_PATTERN.test(sha)) {
    throw new Error("DEPLOY_SHA must be a full lowercase Git commit SHA");
  }
  if (typeof deploymentId !== "string" || !DEPLOYMENT_ID_PATTERN.test(deploymentId)) {
    throw new Error("DEPLOYMENT_ID must be a safe run identifier");
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("deployment timestamp must be a valid Date");
  }

  return { sha, deploymentId, deployedAt: now.toISOString() };
}

export async function writeLandingDeploymentMarker({
  outputPath,
  sha,
  deploymentId,
  now,
}) {
  const marker = createLandingDeploymentMarker({ sha, deploymentId, now });
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(marker, null, 2)}\n`, "utf8");
  return marker;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitForLandingDeployment({
  origin,
  marker,
  fetchImpl = fetch,
  timeoutMs = 600_000,
  requestTimeoutMs = 10_000,
  intervalMs = 10_000,
  sleep = defaultSleep,
}) {
  const baseUrl = origin.replace(/\/$/, "");
  const url = `${baseUrl}/deployment.json?deployment=${encodeURIComponent(marker.deploymentId)}`;
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response";

  while (true) {
    const requestBudget = Math.min(requestTimeoutMs, deadline - Date.now());
    if (requestBudget <= 0) {
      throw new Error(`Landing deployment verification timed out after ${timeoutMs}ms: ${lastError}`);
    }
    const controller = new AbortController();
    const requestTimer = setTimeout(
      () => controller.abort(new Error("Landing deployment request timed out")),
      requestBudget,
    );
    try {
      const response = await fetchImpl(url, {
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const actual = await response.json();
      if (actual?.sha === marker.sha && actual?.deploymentId === marker.deploymentId) {
        return actual;
      }
      lastError = `marker mismatch (received ${JSON.stringify({
        sha: actual?.sha ?? null,
        deploymentId: actual?.deploymentId ?? null,
      })})`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    } finally {
      clearTimeout(requestTimer);
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(`Landing deployment verification timed out after ${timeoutMs}ms: ${lastError}`);
    }
    await sleep(Math.min(intervalMs, remaining));
  }
}

async function main() {
  const [command, target] = process.argv.slice(2);
  const sha = process.env.DEPLOY_SHA;
  const deploymentId = process.env.DEPLOYMENT_ID;

  if (command === "write") {
    if (!target) throw new Error("write requires an output path");
    const marker = await writeLandingDeploymentMarker({ outputPath: target, sha, deploymentId });
    console.log(`Stamped ${target} for ${marker.deploymentId}`);
    return;
  }

  if (command === "verify") {
    if (!target) throw new Error("verify requires a production origin");
    const marker = createLandingDeploymentMarker({ sha, deploymentId });
    const timeoutMs = Number(process.env.LANDING_DEPLOY_TIMEOUT_MS ?? 600_000);
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0) {
      throw new Error("LANDING_DEPLOY_TIMEOUT_MS must be a non-negative integer");
    }
    const actual = await waitForLandingDeployment({ origin: target, marker, timeoutMs });
    console.log(`Verified ${actual.sha} as ${actual.deploymentId} at ${target}`);
    return;
  }

  throw new Error("Usage: landing-deployment-marker.mjs <write <outputPath>|verify <origin>>");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
