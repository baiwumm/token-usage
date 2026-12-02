import assert from "node:assert/strict";
import { test } from "node:test";

import { parseBadgeSource } from "../src/lib/badge-url.ts";

test("badge source parses both public links and keeps their tokens separate", () => {
  assert.deepEqual(
    parseBadgeSource(`
      <img src="https://app.example.test/api/badge?token=tu_badge_aaaaaaaa">
      <a href="https://app.example.test/u/tu_page_bbbbbbbb">page</a>
    `),
    {
      origin: "https://app.example.test",
      token: "tu_badge_aaaaaaaa",
      pageToken: "tu_page_bbbbbbbb",
      publicPageUrl: "https://app.example.test/u/tu_page_bbbbbbbb",
    },
  );
});

test("badge source supports a page-only README", () => {
  assert.deepEqual(
    parseBadgeSource("https://app.example.test/u/tu_page_bbbbbbbb"),
    {
      origin: "https://app.example.test",
      token: "",
      pageToken: "tu_page_bbbbbbbb",
      publicPageUrl: "https://app.example.test/u/tu_page_bbbbbbbb",
    },
  );
});

test("badge source supports a legacy badge-only README", () => {
  assert.deepEqual(
    parseBadgeSource("https://app.example.test/api/badge?token=tu_badge_aaaaaaaa"),
    {
      origin: "https://app.example.test",
      token: "tu_badge_aaaaaaaa",
      pageToken: null,
      publicPageUrl: null,
    },
  );
});

test("badge source returns null when no public link exists", () => {
  assert.equal(parseBadgeSource("# Token Usage"), null);
});
