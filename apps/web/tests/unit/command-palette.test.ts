import { describe, expect, it } from "vitest";

import { filterCommandItems } from "@/components/app-shell/command-palette-items";

const items = [
  { id: "nav:/", label: "仪表盘", keywords: "/ dashboard" },
  { id: "nav:/sessions", label: "Sessions", keywords: "/sessions" },
  { id: "action:sign-out", label: "退出登录", keywords: "logout sign out" },
];

describe("filterCommandItems", () => {
  it("returns all commands for an empty query", () => {
    expect(filterCommandItems(items, "  ")).toEqual(items);
  });

  it("matches labels and keywords case-insensitively", () => {
    expect(filterCommandItems(items, "session").map((item) => item.id)).toEqual([
      "nav:/sessions",
    ]);
    expect(filterCommandItems(items, "退出").map((item) => item.id)).toEqual([
      "action:sign-out",
    ]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(filterCommandItems(items, "missing")).toEqual([]);
  });
});
