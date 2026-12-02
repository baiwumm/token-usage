import { beforeEach, describe, expect, it } from "vitest";

import {
  listPricingCatalog,
  resetPricingForTests,
} from "@/lib/pricing";

beforeEach(() => {
  resetPricingForTests();
});

describe("listPricingCatalog", () => {
  it("searches curated and LiteLLM entries with rates and provenance", () => {
    const page = listPricingCatalog({ query: "gpt-5-codex", limit: 10 });
    const entry = page.entries.find((row) => row.model.includes("gpt-5-codex"));

    expect(entry).toBeDefined();
    expect(entry?.status).toBe("priced");
    expect(entry?.input).toBeGreaterThan(0);
    expect(entry?.output).toBeGreaterThan(0);
    expect(page.total).toBeGreaterThan(0);
  });

  it("includes source-scoped curated rates", () => {
    const page = listPricingCatalog({ query: "big-pickle", limit: 10 });
    const entry = page.entries.find(
      (row) => row.model === "big-pickle" && row.scope === "opencode",
    );

    expect(entry).toMatchObject({
      status: "free",
      scope: "opencode",
      source: "selfhost-curated",
    });
  });

  it("paginates deterministically and clamps page size", () => {
    const first = listPricingCatalog({ limit: 5, offset: 0 });
    const second = listPricingCatalog({ limit: 5, offset: 5 });
    const oversized = listPricingCatalog({ limit: 1000 });

    expect(first.entries).toHaveLength(5);
    expect(second.entries).toHaveLength(5);
    expect(oversized.limit).toBe(100);
    expect(first.total).toBe(second.total);
    expect(first.entries[0].model).not.toBe(second.entries[0].model);
  });

  it("returns an empty page for unknown queries", () => {
    const page = listPricingCatalog({ query: "no-such-model-xyz", limit: 10 });

    expect(page).toMatchObject({ total: 0, entries: [] });
  });
});
