"use strict";

// Publish gate (T3.12, audit 2026-12-01): vendor/monitor-ui is copied in by
// scripts/admin/build-viewer.mjs during release (release-cli.yml runs it), so
// a manual `npm publish` from a fresh checkout ships a tarball whose
// `tokenusage start` dies with "viewer UI assets missing". The repo working
// tree has no vendor/ by default — which is exactly why this gate lives in
// prepublishOnly (publish-time only) and NOT in the test suite.

const fs = require("node:fs");
const path = require("node:path");

const vendorIndex = path.resolve(__dirname, "..", "vendor", "monitor-ui", "index.html");

if (!fs.existsSync(vendorIndex)) {
  process.stderr.write(
    "vendor/monitor-ui/index.html is missing — this publish would ship a\n" +
      "broken `tokenusage start`. Build the viewer first:\n" +
      "  node scripts/admin/build-viewer.mjs   (from the repo root)\n",
  );
  process.exit(1);
}
