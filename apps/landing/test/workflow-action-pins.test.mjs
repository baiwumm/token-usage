import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const workflowsDirectory = fileURLToPath(
  new URL("../../../.github/workflows/", import.meta.url),
);

test("every external GitHub Action is pinned to a full commit SHA", () => {
  const workflowFiles = readdirSync(workflowsDirectory).filter((file) =>
    /\.ya?ml$/.test(file),
  );

  assert.ok(workflowFiles.length > 0, "no workflow files found");

  let checked = 0;

  for (const file of workflowFiles) {
    const source = readFileSync(join(workflowsDirectory, file), "utf8");

    for (const [index, line] of source.split(/\r?\n/).entries()) {
      const match = /^\s*(?:-\s*)?uses:\s*([^\s#]+)/.exec(line);

      if (!match) continue;

      const reference = match[1];

      if (reference.startsWith("./")) continue;

      assert.match(
        reference,
        /^[^@\s]+@[0-9a-f]{40}$/,
        `${file}:${index + 1} must pin ${reference} to a full commit SHA`,
      );
      checked += 1;
    }
  }

  assert.ok(checked > 0, "no external Action references found");
});
