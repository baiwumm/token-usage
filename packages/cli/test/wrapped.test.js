"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  buildWrappedReport,
  parseArgs,
  renderText,
} = require("../src/commands/wrapped");

function session(overrides) {
  return {
    session_hash: "hash",
    source: "codex",
    model: "gpt-5",
    started_at: "2026-03-04T10:00:00.000Z",
    ended_at: "2026-03-04T11:00:00.000Z",
    total_tokens: 1000,
    cost_usd: 0.25,
    edit_turns: 2,
    retry_turns: 0,
    productive: true,
    first_pass: true,
    project_ref: "/private/project",
    title: "private title",
    ...overrides,
  };
}

test("wrapped flags are strict and default to the current year text review", () => {
  assert.deepEqual(parseArgs([]), {
    year: null,
    format: "text",
    out: null,
    refresh: false,
  });
  assert.equal(parseArgs(["--year", "2026", "--format", "json"]).year, 2026);
  assert.throws(() => parseArgs(["--format", "xml"]), /Unknown --format/);
  assert.throws(() => parseArgs(["--year", "1899"]), /Invalid --year/);
  assert.throws(() => parseArgs(["--year", "not-a-year"]), /Invalid --year/);
});

test("builds a metadata-only annual review with sources, models and months", () => {
  const report = buildWrappedReport(
    [
      session(),
      session({
        session_hash: "hash-2",
        source: "claude",
        model: "sonnet",
        started_at: "2026-03-05T10:00:00.000Z",
        total_tokens: 3000,
        cost_usd: 0.75,
        edit_turns: 4,
      }),
      session({
        session_hash: "old",
        started_at: "2025-12-31T23:00:00.000Z",
        ended_at: "2025-12-31T23:30:00.000Z",
        total_tokens: 99999,
      }),
    ],
    { year: 2026, timeZone: "UTC", now: () => new Date("2026-12-02T12:00:00.000Z") },
  );

  assert.equal(report.year, 2026);
  assert.equal(report.totals.sessions, 2);
  assert.equal(report.totals.total_tokens, 4000);
  assert.equal(report.totals.cost_usd, 1);
  assert.equal(report.totals.active_days, 2);
  assert.equal(report.totals.active_months, 1);
  assert.equal(report.sources[0].source, "claude");
  assert.equal(report.models[0].model, "sonnet");
  assert.equal(report.monthly.length, 12);
  assert.equal(report.monthly[2].total_tokens, 4000);
  assert.equal(report.busiest_day.day, "2026-03-05");
  assert.equal(JSON.stringify(report).includes("/private/project"), false);
  assert.equal(JSON.stringify(report).includes("private title"), false);
  assert.equal(JSON.stringify(report).includes("99999"), false);
});

test("text renderer is terminal-friendly and does not leak metadata content", () => {
  const report = buildWrappedReport([session()], {
    year: 2026,
    timeZone: "UTC",
    now: () => new Date("2026-12-02T12:00:00.000Z"),
  });
  const text = renderText(report);

  assert.match(text, /Token Usage Wrapped · 2026/);
  assert.match(text, /Sessions: 1/);
  assert.match(text, /Top sources/);
  assert.match(text, /Top models/);
  assert.match(text, /Monthly/);
  assert.match(text, /No prompts, message bodies, file contents or absolute paths/);
  assert.equal(text.includes("/private/project"), false);
  assert.equal(text.includes("private title"), false);
});
