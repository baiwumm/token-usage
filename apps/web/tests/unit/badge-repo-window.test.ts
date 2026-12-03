import { describe, expect, it } from "vitest";

import { repoBadgeWindow } from "@/lib/badge/data";

// T3.2（2026-12-01 审计）：repo 徽章的会话窗口此前毫秒级精度，每次公共请求
// 都生成新的 loadSessionRows 缓存键——10s 窗口缓存永不命中，冷公共徽章每次
// 都全表分页扫描。改为 UTC 日分桶后，同一 (range, UTC 日) 只有一个键。
describe("repoBadgeWindow", () => {
  it("同一天内任意时刻产出同一窗口（缓存键稳定）", () => {
    const morning = repoBadgeWindow(
      new Date("2026-12-01T03:24:56.789Z"),
      "all",
    );
    const noon = repoBadgeWindow(new Date("2026-12-01T12:00:00.000Z"), "all");
    const night = repoBadgeWindow(new Date("2026-12-01T23:59:59.999Z"), "all");

    expect(morning).toEqual(noon);
    expect(noon).toEqual(night);
  });

  it("跨 UTC 日后窗口前移一天", () => {
    const day1 = repoBadgeWindow(new Date("2026-12-01T23:59:59.999Z"), "all");
    const day2 = repoBadgeWindow(new Date("2026-12-02T00:00:00.000Z"), "all");

    expect(day1).not.toEqual(day2);
  });

  it("终点为 UTC 日界 + 2 天，30d 下限落在 UTC 午夜", () => {
    const { fromIso, toIso } = repoBadgeWindow(
      new Date("2026-12-01T12:00:00.000Z"),
      "30d",
    );

    expect(toIso).toBe("2026-12-03T00:00:00.000Z");
    expect(fromIso).toBe("2026-11-01T00:00:00.000Z");
  });

  it("累计窗口下限为固定历史起点", () => {
    const { fromIso, toIso } = repoBadgeWindow(
      new Date("2026-12-01T12:00:00.000Z"),
      "all",
    );

    expect(fromIso).toBe("2000-01-01T00:00:00.000Z");
    expect(toIso).toBe("2026-12-03T00:00:00.000Z");
  });
});
