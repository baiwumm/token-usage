"use strict";

// Fixture registry: one entry per collector that did not have a dedicated test
// before 2026-12-19 (docs/archive/plan-2026-12-19-source-parity.md §4).
//
// Entry shape (see test/support/fixture-home.js for the context):
//   {
//     id: "muse",                    // must exist in AUTO_SYNC_SOURCES
//     idempotent: true,              // optional, default true: a second run
//                                    // must not append more queue rows
//     setup(ctx) {},                 // write synthetic files / SQLite DB
//     run(ctx) {},                   // call the production parser
//     assert(rows, ctx, result) {},  // check queued rows (source, tokens, ...)
//   }
//
// test/source-fixtures.test.js executes every entry in an isolated HOME and
// also guards that each auto-sync source is either registered here or named in
// another test file.

const groups = [
  require("./sqlite-anythingllm-devin"),
  require("./sqlite-dumate-goose"),
  require("./sqlite-hermes-kilo"),
  require("./jsonl-claude-science-craft"),
  require("./jsonl-cline-kilocode-roocode-droid"),
  require("./jsonl-minimax-muse-reasonix-unsloth"),
];

module.exports = { entries: groups.flat() };