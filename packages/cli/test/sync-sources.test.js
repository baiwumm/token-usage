// `--source` and the auto-sync registry must accept every id sync can actually
// scan. Prime Agent had a parser but no entry in AUTO_SYNC_SOURCES, so
// normalizeSyncSource() rejected `--source prime-agent` and auto/background
// runs skipped it silently; AStudio is the CLI-facing name for the `acode`
// collector id, so both spellings have to resolve.

const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  formatSyncSourceList,
  normalizeSyncSource,
  parseSyncSourceArg,
  resolveManualSourceScope,
} = require("../src/commands/sync");

test("prime-agent is a selectable source, not just a parser", () => {
  assert.equal(normalizeSyncSource("prime-agent"), "prime-agent");
  assert.equal(parseSyncSourceArg("prime-agent"), "prime-agent");
  assert.match(formatSyncSourceList(), /\bprime-agent\b/);
});

test("the AStudio label and the acode collector id resolve to one source", () => {
  assert.equal(normalizeSyncSource("astudio"), "acode");
  assert.equal(normalizeSyncSource("acode"), "acode");
});

test("stepcode and its hyphenated alias resolve to stepcode", () => {
  assert.equal(normalizeSyncSource("stepcode"), "stepcode");
  assert.equal(normalizeSyncSource("step-code"), "stepcode");
  assert.equal(parseSyncSourceArg("stepcode"), "stepcode");
  assert.equal(resolveManualSourceScope({ source: "step-code" }), "stepcode");
  assert.match(formatSyncSourceList(), /\bstepcode\b/);
});

test("qwenwork and its hyphenated alias resolve to qwenwork", () => {
  assert.equal(normalizeSyncSource("qwenwork"), "qwenwork");
  assert.equal(normalizeSyncSource("qwen-work"), "qwenwork");
  assert.equal(parseSyncSourceArg("qwen-work"), "qwenwork");
  assert.equal(resolveManualSourceScope({ source: "qwenwork" }), "qwenwork");
  assert.match(formatSyncSourceList(), /\bqwenwork\b/);
});

test("phanthy-code and its alias resolve to phanthy-code", () => {
  assert.equal(normalizeSyncSource("phanthy-code"), "phanthy-code");
  assert.equal(normalizeSyncSource("phanthycode"), "phanthy-code");
  assert.equal(parseSyncSourceArg("phanthycode"), "phanthy-code");
  assert.equal(resolveManualSourceScope({ source: "phanthy-code" }), "phanthy-code");
  assert.match(formatSyncSourceList(), /\bphanthy-code\b/);
});

test("deveco and its code/cli aliases resolve to deveco", () => {
  assert.equal(normalizeSyncSource("deveco"), "deveco");
  assert.equal(normalizeSyncSource("deveco-code"), "deveco");
  assert.equal(normalizeSyncSource("deveco-cli"), "deveco");
  assert.equal(parseSyncSourceArg("deveco-code"), "deveco");
  assert.equal(resolveManualSourceScope({ source: "deveco-cli" }), "deveco");
  assert.match(formatSyncSourceList(), /\bdeveco\b/);
});

test("loomy and its desktop alias resolve to loomy", () => {
  assert.equal(normalizeSyncSource("loomy"), "loomy");
  assert.equal(normalizeSyncSource("loomy-desktop"), "loomy");
  assert.equal(parseSyncSourceArg("loomy-desktop"), "loomy");
  assert.equal(resolveManualSourceScope({ source: "loomy" }), "loomy");
  assert.match(formatSyncSourceList(), /\bloomy\b/);
});

test("scix and its Bohrium branding alias resolve to scix", () => {
  assert.equal(normalizeSyncSource("scix"), "scix");
  assert.equal(normalizeSyncSource("bohrium"), "scix");
  assert.equal(parseSyncSourceArg("bohrium"), "scix");
  assert.equal(resolveManualSourceScope({ source: "scix" }), "scix");
  assert.match(formatSyncSourceList(), /\bscix\b/);
});

test("joycode and its desktop alias resolve to joycode", () => {
  assert.equal(normalizeSyncSource("joycode"), "joycode");
  assert.equal(normalizeSyncSource("joycode-desktop"), "joycode");
  assert.equal(parseSyncSourceArg("joycode-desktop"), "joycode");
  assert.equal(resolveManualSourceScope({ source: "joycode" }), "joycode");
  assert.match(formatSyncSourceList(), /\bjoycode\b/);
});

test("free-pi, sclaw, office-raccoon and catpaw are selectable sources", () => {
  for (const id of ["free-pi", "sclaw", "office-raccoon", "catpaw"]) {
    assert.equal(normalizeSyncSource(id), id);
    assert.equal(parseSyncSourceArg(id), id);
    assert.equal(resolveManualSourceScope({ source: id }), id);
    assert.match(formatSyncSourceList(), new RegExp(`\\b${id}\\b`));
  }
});

test("deepai, wps-comate, pi-desktop and autoclaw resolve with their aliases", () => {
  for (const id of ["deepai", "wps-comate", "pi-desktop", "autoclaw"]) {
    assert.equal(normalizeSyncSource(id), id);
    assert.equal(parseSyncSourceArg(id), id);
    assert.equal(resolveManualSourceScope({ source: id }), id);
    assert.match(formatSyncSourceList(), new RegExp(`\\b${id}\\b`));
  }
  assert.equal(normalizeSyncSource("deepai-code"), "deepai");
  assert.equal(normalizeSyncSource("wpscomate"), "wps-comate");
  assert.equal(normalizeSyncSource("pidesktop"), "pi-desktop");
  assert.equal(normalizeSyncSource("pi_desktop"), "pi-desktop");
  assert.equal(resolveManualSourceScope({ source: "deepai-code" }), "deepai");
});

test("freecode and quwork are selectable sources with their aliases", () => {
  for (const id of ["freecode", "quwork"]) {
    assert.equal(normalizeSyncSource(id), id);
    assert.equal(parseSyncSourceArg(id), id);
    assert.equal(resolveManualSourceScope({ source: id }), id);
    assert.match(formatSyncSourceList(), new RegExp(`\\b${id}\\b`));
  }
  assert.equal(normalizeSyncSource("freecode-desktop"), "freecode");
  assert.equal(normalizeSyncSource("free-code"), "freecode");
  assert.equal(normalizeSyncSource("qurwork"), "quwork");
  assert.equal(normalizeSyncSource("qurwork-desktop"), "quwork");
  assert.equal(normalizeSyncSource("quwork-desktop"), "quwork");
  assert.equal(parseSyncSourceArg("qurwork"), "quwork");
  assert.equal(resolveManualSourceScope({ source: "freecode-desktop" }), "freecode");
});

test("lobsterai resolves with its aliases", () => {
  assert.equal(normalizeSyncSource("lobsterai"), "lobsterai");
  assert.equal(normalizeSyncSource("lobster-ai"), "lobsterai");
  assert.equal(normalizeSyncSource("lobster"), "lobsterai");
  assert.equal(parseSyncSourceArg("lobster-ai"), "lobsterai");
  assert.equal(resolveManualSourceScope({ source: "lobster-ai" }), "lobsterai");
  assert.match(formatSyncSourceList(), /\blobsterai\b/);
});

test("unknown ids still fail loudly instead of degrading to a full scan", () => {
  assert.equal(normalizeSyncSource("totally-unknown-cli"), null);
  assert.throws(() => parseSyncSourceArg("totally-unknown-cli"), /Unknown --source value/);
});

// `sync --source <id>` used to validate the id and then scan every provider
// anyway: the filter only ever reached auto/notify runs through
// resolveAutoSourceScope. A manual run must scope the scan to the chosen id.
test("a manual --source narrows the scan, aliases included", () => {
  assert.equal(resolveManualSourceScope({ source: "zed" }), "zed");
  assert.equal(resolveManualSourceScope({ source: "astudio" }), "acode");
  assert.equal(resolveManualSourceScope({}), null, "no --source stays a full scan");
});

test("auto runs keep their own scope resolution", () => {
  assert.equal(resolveManualSourceScope({ auto: true, source: "claude" }), null);
});
