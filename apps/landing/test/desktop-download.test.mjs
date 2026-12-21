import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const FIXED_ASSET = "token-usage-desktop-x64-setup.exe";

function readRepoFile(relativePath) {
  return readFileSync(
    fileURLToPath(new URL(`../../../${relativePath}`, import.meta.url)),
    "utf8",
  );
}

function readLandingFile(relativePath) {
  return readFileSync(
    fileURLToPath(new URL(`../${relativePath}`, import.meta.url)),
    "utf8",
  );
}

test("landing desktop download URL targets the rolling release fixed installer", () => {
  const rootPackage = JSON.parse(readRepoFile("package.json"));
  const repoUrl = rootPackage.repository.url
    .replace(/^git\+/, "")
    .replace(/\.git$/, "");
  const repoLinks = readLandingFile("src/lib/repo-links.ts");
  const urlMatch = repoLinks.match(
    /export const DESKTOP_DOWNLOAD_URL = `([^`]+)`;/,
  );

  assert.ok(urlMatch, "DESKTOP_DOWNLOAD_URL export not found");
  const downloadUrl = urlMatch[1].replace("${REPO_URL}", repoUrl);
  assert.equal(
    downloadUrl,
    `${repoUrl}/releases/download/desktop-latest/${FIXED_ASSET}`,
  );

  const downloadComponent = readLandingFile(
    "src/components/landing/download.tsx",
  );
  assert.ok(
    downloadComponent.includes("windows: DESKTOP_DOWNLOAD_URL"),
    "Windows download card must use DESKTOP_DOWNLOAD_URL",
  );
});

test("rolling release workflow mirrors the desktop workflow installer name", () => {
  const latestWorkflow = readRepoFile(
    ".github/workflows/release-desktop-latest.yml",
  );
  const releaseWorkflow = readRepoFile(".github/workflows/release-desktop.yml");
  const manifestScript = readRepoFile(
    "scripts/admin/desktop-release/assemble-updater-manifest.mjs",
  );

  assert.ok(latestWorkflow.includes("types: [published]"));
  assert.ok(
    latestWorkflow.includes(
      "if: startsWith(github.event.release.tag_name, 'desktop-v')",
    ),
  );
  assert.ok(
    latestWorkflow.includes('VERSION="${GITHUB_REF_NAME#desktop-v}"'),
  );
  assert.ok(
    latestWorkflow.includes(
      'ASSET="token-usage-desktop_${VERSION}_x64-setup.exe"',
    ),
  );
  assert.ok(latestWorkflow.includes('test -s "$RUNNER_TEMP/rolling/$ASSET"'));
  assert.ok(
    latestWorkflow.includes(
      `mv "$RUNNER_TEMP/rolling/$ASSET" "$RUNNER_TEMP/rolling/${FIXED_ASSET}"`,
    ),
  );

  const uploadSection =
    latestWorkflow.split("gh release upload desktop-latest")[1] ?? "";
  assert.ok(
    uploadSection.includes(`"$RUNNER_TEMP/rolling/${FIXED_ASSET}"`),
    "rolling release upload must include the fixed installer asset",
  );
  assert.ok(uploadSection.includes("--clobber"));

  assert.ok(
    releaseWorkflow.includes(
      `EXE="token-usage-desktop_$(node -p "require('./apps/desktop/package.json').version")_x64-setup.exe"`,
    ),
    "desktop release workflow must keep uploading the versioned installer name",
  );
  assert.ok(
    manifestScript.includes(
      "const releaseName = `token-usage-desktop_${version}_x64-setup.exe`;",
    ),
    "updater manifest script must keep the versioned installer name",
  );
});
