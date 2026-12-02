"use strict";

const { writeFileAtomic } = require("../lib/fs");
const { UsageError } = require("../lib/cli-errors");
const { parseFlags } = require("../lib/cli-flags");
const {
  buildSessionAnalytics,
  summarizeSessions,
} = require("../lib/session-analytics");

const WRAPPED_FORMATS = new Set(["text", "json"]);
const MIN_YEAR = 1970;
const MAX_YEAR = 2100;

const WRAPPED_FLAGS = {
  command: "wrapped",
  defaults: { year: null, format: "text", out: null, refresh: false },
  flags: [
    { flag: "--year", key: "year", kind: "value", parse: (raw) => Number(raw) },
    { flag: "--format", key: "format", kind: "value", parse: (raw) => String(raw).trim().toLowerCase() },
    { flag: "--out", key: "out", kind: "value" },
    { flag: "--refresh", key: "refresh" },
  ],
};

function parseArgs(args = []) {
  const out = parseFlags(args, WRAPPED_FLAGS);
  if (!WRAPPED_FORMATS.has(out.format)) {
    throw new UsageError(`Unknown --format: ${out.format}`, {
      code: "FORMAT_UNKNOWN",
      hint: "Use `--format text` or `--format json`.",
    });
  }
  if (out.year != null && (!Number.isInteger(out.year) || out.year < MIN_YEAR || out.year > MAX_YEAR)) {
    throw new UsageError(`Invalid --year: ${out.year}`, {
      code: "YEAR_INVALID",
      hint: `Use a year between ${MIN_YEAR} and ${MAX_YEAR}.`,
    });
  }
  return out;
}

function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function monthKey(iso, timeZone) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date(ms));
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;

  return year && month ? `${year}-${month}` : null;
}

function dayKey(iso, timeZone) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;

  return year && month && day ? `${year}-${month}-${day}` : null;
}

function round(value, digits = 6) {
  const factor = 10 ** digits;

  return Math.round((Number(value) || 0) * factor) / factor;
}

function buildWrappedReport(sessions, { year, timeZone = localTimeZone(), now = () => new Date() } = {}) {
  if (!Number.isInteger(year)) throw new Error("year is required");
  const summary = summarizeSessions(sessions, {
    from: `${year}-01-01`,
    to: `${year}-12-31`,
    includeSessions: true,
    timeZone,
  });
  const rows = summary.sessions;
  const sources = new Map();
  const months = new Map();
  const days = new Map();
  for (let month = 1; month <= 12; month += 1) {
    months.set(`${year}-${String(month).padStart(2, "0")}`, {
      month: `${year}-${String(month).padStart(2, "0")}`,
      sessions: 0,
      total_tokens: 0,
      cost_usd: 0,
      edit_turns: 0,
    });
  }
  for (const row of rows) {
    const tokens = Number(row.total_tokens) || 0;
    const cost = Number(row.cost_usd) || 0;
    const edits = Number(row.edit_turns) || 0;
    const source = String(row.source || "unknown");
    const sourceRow = sources.get(source) || {
      source,
      sessions: 0,
      total_tokens: 0,
      cost_usd: 0,
      edit_turns: 0,
    };
    sourceRow.sessions += 1;
    sourceRow.total_tokens += tokens;
    sourceRow.cost_usd += cost;
    sourceRow.edit_turns += edits;
    sources.set(source, sourceRow);

    const started = row.started_at || row.ended_at;
    const month = started ? monthKey(started, timeZone) : null;
    if (month && months.has(month)) {
      const monthRow = months.get(month);
      monthRow.sessions += 1;
      monthRow.total_tokens += tokens;
      monthRow.cost_usd += cost;
      monthRow.edit_turns += edits;
    }
    const day = started ? dayKey(started, timeZone) : null;
    if (day) {
      const dayRow = days.get(day) || { day, sessions: 0, total_tokens: 0, cost_usd: 0 };
      dayRow.sessions += 1;
      dayRow.total_tokens += tokens;
      dayRow.cost_usd += cost;
      days.set(day, dayRow);
    }
  }

  const sourceRows = [...sources.values()]
    .map((row) => ({ ...row, cost_usd: round(row.cost_usd) }))
    .sort((a, b) => b.total_tokens - a.total_tokens || a.source.localeCompare(b.source));
  const modelRows = summary.by_model
    .map((row) => ({
      model: row.model,
      sessions: row.sessions,
      total_tokens: row.total_tokens,
      cost_usd: round(row.cost_usd),
      edit_turns: row.edit_turns,
    }))
    .sort((a, b) => b.total_tokens - a.total_tokens || a.model.localeCompare(b.model));
  const monthly = [...months.values()].map((row) => ({ ...row, cost_usd: round(row.cost_usd) }));
  const busiestDay = [...days.values()]
    .sort((a, b) => b.total_tokens - a.total_tokens || a.day.localeCompare(b.day))[0] || null;
  const totals = {
    sessions: summary.summary.sessions,
    productive_sessions: summary.summary.productive_sessions,
    one_shot_sessions: summary.summary.one_shot_sessions,
    edit_turns: summary.summary.edit_turns,
    retries: summary.summary.retries,
    total_tokens: summary.summary.total_tokens,
    cost_usd: round(summary.summary.cost_usd),
    active_days: days.size,
    active_months: monthly.filter((row) => row.sessions > 0).length,
    productive_rate: summary.summary.productive_rate,
    one_shot_rate: summary.summary.one_shot_rate,
    tokens_per_edit: summary.summary.tokens_per_edit,
    cost_per_edit: summary.summary.cost_per_edit == null ? null : round(summary.summary.cost_per_edit),
  };

  return {
    year,
    generated_at: now().toISOString(),
    range: { from: `${year}-01-01`, to: `${year}-12-31`, timezone: timeZone },
    totals,
    sources: sourceRows,
    models: modelRows,
    monthly,
    busiest_day: busiestDay
      ? { ...busiestDay, cost_usd: round(busiestDay.cost_usd) }
      : null,
    highlights: {
      top_source: sourceRows[0] || null,
      top_model: modelRows[0] || null,
      busiest_day: busiestDay?.day || null,
    },
    provenance: {
      source: "local-session-log",
      privacy: "metadata-only",
      note: "No prompts, message bodies, file contents or absolute paths are included.",
    },
  };
}

function formatTokens(value) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(Number(value) || 0);
}

function formatCost(value) {
  return `$${(Number(value) || 0).toFixed(2)}`;
}

function renderText(report) {
  const lines = [];
  lines.push(`Token Usage Wrapped · ${report.year}`);
  lines.push("=".repeat(32));
  lines.push("");
  lines.push(`Sessions: ${report.totals.sessions.toLocaleString("en-US")}`);
  lines.push(`Tokens: ${formatTokens(report.totals.total_tokens)} (${report.totals.total_tokens.toLocaleString("en-US")})`);
  lines.push(`Estimated cost: ${formatCost(report.totals.cost_usd)}`);
  lines.push(`Active days: ${report.totals.active_days} · Active months: ${report.totals.active_months}`);
  lines.push(`Productive sessions: ${report.totals.productive_sessions} · One-shot: ${report.totals.one_shot_sessions}`);
  if (report.busiest_day) {
    lines.push(`Busiest day: ${report.busiest_day.day} · ${formatTokens(report.busiest_day.total_tokens)} tokens`);
  }
  lines.push("");
  lines.push("Top sources");
  for (const row of report.sources.slice(0, 5)) {
    lines.push(`- ${row.source}: ${formatTokens(row.total_tokens)} tokens · ${formatCost(row.cost_usd)} · ${row.sessions} sessions`);
  }
  lines.push("");
  lines.push("Top models");
  for (const row of report.models.slice(0, 5)) {
    lines.push(`- ${row.model}: ${formatTokens(row.total_tokens)} tokens · ${formatCost(row.cost_usd)}`);
  }
  lines.push("");
  lines.push("Monthly");
  const max = Math.max(1, ...report.monthly.map((row) => row.total_tokens));
  for (const row of report.monthly) {
    const bars = Math.round((row.total_tokens / max) * 24);
    lines.push(`${row.month} ${"█".repeat(bars).padEnd(24)} ${formatTokens(row.total_tokens)}`);
  }
  lines.push("");
  lines.push(report.provenance.note);
  return `${lines.join("\n")}\n`;
}

async function cmdWrapped(args = []) {
  const opts = parseArgs(args);
  const year = opts.year ?? new Date().getFullYear();
  const sessions = await buildSessionAnalytics({ force: opts.refresh });
  const report = buildWrappedReport(sessions, { year });
  const content = opts.format === "json" ? `${JSON.stringify(report, null, 2)}\n` : renderText(report);
  if (opts.out) {
    await writeFileAtomic(opts.out, content, { mode: 0o600 });
    process.stdout.write(`${opts.out}\n`);
  } else {
    process.stdout.write(content);
  }
}

module.exports = {
  cmdWrapped,
  parseArgs,
  flagSpec: WRAPPED_FLAGS,
  buildWrappedReport,
  renderText,
};
