import { describe, expect, it } from "vitest";

import {
  sourceFilterCommit,
  sourceSelectionsEqual,
} from "@/components/dashboard/source-filter-selection";

describe("sourceFilterCommit", () => {
  it("commits an accumulated multi-select draft once", () => {
    expect(sourceFilterCommit(["codex", "claude"], [])).toEqual([
      "codex",
      "claude",
    ]);
  });

  it("does not write the URL when the draft matches the applied selection", () => {
    expect(sourceFilterCommit(["codex"], ["codex"])).toBeNull();
    expect(
      sourceFilterCommit(["claude", "codex"], ["codex", "claude"]),
    ).toBeNull();
  });

  it("treats selection order as insignificant", () => {
    expect(sourceSelectionsEqual(["a", "b"], ["b", "a"])).toBe(true);
    expect(sourceSelectionsEqual(["a"], ["a", "b"])).toBe(false);
  });
});
