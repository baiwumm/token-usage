// Source-level bundle boundary guard: both dialogs pull in chart/animation
// stacks and must stay out of the list/public page's first client bundle.

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const webRoot = path.resolve(__dirname, "../..");

describe("lazy detail dialogs", () => {
  it("loads the project detail dialog only after list intent", () => {
    const source = readFileSync(
      path.join(webRoot, "src/components/projects/projects-client.tsx"),
      "utf8",
    );

    expect(source).toContain('import("./projects-detail-dialog")');
    expect(source).not.toMatch(/import\s*\{\s*ProjectDetailDialog\s*\}\s*from/);
    expect(source).toContain("onOpenIntent={preloadProjectDetailDialog}");
    expect(source).toMatch(/activeProject\s*\?\s*\(/);
  });

  it("loads the public achievement dialog only after achievement intent", () => {
    const source = readFileSync(
      path.join(webRoot, "src/components/u/u-achievements.tsx"),
      "utf8",
    );

    expect(source).toContain('import("./u-achievement-dialog")');
    expect(source).not.toMatch(/import\s*\{\s*UAchievementDialog\s*\}\s*from/);
    expect(source).toContain("onPointerEnter={preloadUAchievementDialog}");
    expect(source).toMatch(/open\s*\?\s*\(/);
  });
});
