import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const DOCS_ROOT = fileURLToPath(new URL("../src/content/docs/", import.meta.url));

function markdownFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? markdownFiles(path) : entry.name.endsWith(".mdx") ? [path] : [];
  });
}

function docsRouteExists(pathname) {
  const clean = pathname.split(/[?#]/)[0].replace(/\/+$/, "");
  if (clean === "/docs") return existsSync(join(DOCS_ROOT, "index.mdx"));
  if (!clean.startsWith("/docs/")) return true;
  const slug = clean.slice("/docs/".length);
  return existsSync(join(DOCS_ROOT, `${slug}.mdx`));
}

test("all internal /docs links resolve to a committed MDX page", () => {
  const files = [
    ...markdownFiles(DOCS_ROOT),
    fileURLToPath(new URL("../src/lib/copy.ts", import.meta.url)),
  ];
  const links = new Set();

  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/(?:href=|\]\()["']?(\/docs\/[^"')\s>]+)/g)) {
      links.add(match[1]);
    }
  }

  assert.ok(links.size >= 8, `expected broad docs-link coverage, got ${links.size}`);
  for (const link of links) {
    assert.equal(docsRouteExists(link), true, `broken docs link: ${link}`);
  }
});
