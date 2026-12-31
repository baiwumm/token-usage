import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function source(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

test("icon-only navigation links expose their own accessible names", () => {
  const nav = source("src/components/landing/nav-bar.tsx");

  for (const label of [
    "copy.nav.docs",
    "copy.nav.liveDemo",
    '"npm · tokenusage-cli"',
    '"GitHub"',
  ]) {
    assert.ok(
      nav.includes(`aria-label={${label}}`) ||
        nav.includes(`aria-label="${label.slice(1, -1)}"`),
    );
  }
});

test("source wall logos are decorative next to visible source names", () => {
  const wall = source("src/components/landing/source-wall.tsx");

  assert.match(wall, /<img\s+alt=""/);
  assert.doesNotMatch(wall, /alt=\{`\$\{source\.label\} logo`\}/);
});

test("dashboard carousel can pause and meets the 24px target floor", () => {
  const carousel = source("src/components/landing/dashboard-preview.tsx");

  assert.match(carousel, /onFocusCapture=/);
  assert.match(carousel, /onBlurCapture=/);
  assert.match(carousel, /<Tooltip\.Trigger>/);
  assert.match(carousel, /onPress=\{togglePaused\}/);
  assert.match(carousel, /shotsPause/);
  assert.match(carousel, /shotsPlay/);
  assert.match(carousel, /prefers-reduced-motion/);
  assert.match(
    carousel,
    /className="flex size-6 items-center justify-center rounded-full"/,
  );
});

test("promo video ships a caption track instead of suppressing the rule", () => {
  const promo = source("src/components/landing/promo-video.tsx");
  const captions = source("public/video/token-usage-promo.zh-CN.vtt");

  assert.match(promo, /kind="captions"/);
  assert.match(promo, /token-usage-promo\.zh-CN\.vtt/);
  assert.doesNotMatch(promo, /media-has-caption/);
  assert.match(captions, /^WEBVTT\n/);

  const cues = Array.from(
    captions.matchAll(
      /(\d{2}:\d{2}\.\d{3}) --> (\d{2}:\d{2}\.\d{3})\n([^\n]+)/g,
    ),
    ([, start, end, text]) => ({
      start: timestampToMs(start),
      end: timestampToMs(end),
      text,
    }),
  );

  assert.ok(cues.length >= 10, "caption track should cover the voiceover");

  let previousEnd = 0;
  for (const cue of cues) {
    assert.ok(cue.start >= previousEnd, "caption cues must not overlap");
    assert.ok(cue.end > cue.start, "caption cues must have positive duration");
    assert.ok(cue.text.trim().length > 0, "caption cues must not be empty");
    previousEnd = cue.end;
  }
});

function timestampToMs(timestamp) {
  const [minutes, secondsWithMs] = timestamp.split(":");
  const [seconds, milliseconds] = secondsWithMs.split(".");

  return (
    Number(minutes) * 60_000 +
    Number(seconds) * 1_000 +
    Number(milliseconds)
  );
}
