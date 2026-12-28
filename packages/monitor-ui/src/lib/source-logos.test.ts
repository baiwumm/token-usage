import { describe, expect, it } from "vitest";

import {
  canonicalSource,
  darkLogoFile,
  groupSourceUsage,
  modelLogoFile,
  sourceDisplayLabel,
  sourceLogoFile,
  tileColorFor,
} from "./source-logos";

describe("canonicalSource", () => {
  it("folds collector aliases into the canonical id", () => {
    expect(canonicalSource("trae-cn")).toBe("trae");
    expect(canonicalSource("qoder-cn")).toBe("qoder");
    expect(canonicalSource("claude-code")).toBe("claude");
    expect(canonicalSource("minimax-code")).toBe("minimax-code");
    expect(canonicalSource("minimax")).toBe("minimax");
    expect(canonicalSource("workbuddy")).toBe("workbuddy");
    expect(canonicalSource("")).toBe("unknown");
  });

  it("keeps the account-level freebuff source labelable and logoed (T2.1)", () => {
    expect(canonicalSource("freebuff")).toBe("freebuff");
    expect(sourceDisplayLabel("freebuff")).toBe("Freebuff");
    expect(sourceLogoFile("freebuff")).toBe("/brand-logos/freebuff.png");
  });
});

describe("sourceDisplayLabel / sourceLogoFile", () => {
  it("maps canonical ids to display labels and logo files", () => {
    expect(sourceDisplayLabel("zcode")).toBe("ZCode");
    expect(sourceDisplayLabel("dsh")).toBe("DeepSeek Harness");
    // vitest 的 BASE_URL 为 "/"（桌面构建同形）；viewer 构建 base "./" 下
    // 同一助手产出 "./brand-logos/..."（base 相对，不逃逸 /t/<token>/ 前缀，
    // 由 CI viewer smoke 断言真实 URL）。
    expect(sourceLogoFile("trae-cn")).toBe("/brand-logos/trae.svg");
    expect(sourceLogoFile("dsh")).toBe("/brand-logos/deepseek.svg");
    expect(sourceDisplayLabel("minimax-code")).toBe("MiniMax Code");
    expect(sourceLogoFile("minimax-code")).toBe(
      "/brand-logos/minimax-code.png",
    );
    expect(modelLogoFile("MiniMax-M3.1-Flash")).toBe(
      "/brand-logos/minimax.svg",
    );
    expect(sourceLogoFile("mystery-cli")).toBe(null);
  });

  it("maps Qwen, Amp, Warp and StepCode to their marks", () => {
    expect(sourceDisplayLabel("qwen")).toBe("Qwen Code");
    expect(sourceLogoFile("qwen")).toBe("/brand-logos/qwen-code.png");
    expect(canonicalSource("qwenwork")).toBe("qwenwork");
    expect(canonicalSource("qwen-work")).toBe("qwenwork");
    expect(sourceDisplayLabel("qwenwork")).toBe("Qwen Work");
    expect(sourceLogoFile("qwenwork")).toBe("/brand-logos/qwenwork.png");
    expect(canonicalSource("phanthy-code")).toBe("phanthy-code");
    expect(canonicalSource("phanthycode")).toBe("phanthy-code");
    expect(sourceDisplayLabel("phanthy-code")).toBe("Phanthy Code");
    expect(sourceLogoFile("phanthy-code")).toBe(
      "/brand-logos/phanthy-code.png",
    );
    expect(canonicalSource("loomy")).toBe("loomy");
    expect(canonicalSource("loomy-desktop")).toBe("loomy");
    expect(sourceDisplayLabel("loomy")).toBe("Loomy");
    expect(sourceLogoFile("loomy")).toBe("/brand-logos/loomy.png");
    expect(canonicalSource("scix")).toBe("scix");
    expect(canonicalSource("bohrium")).toBe("scix");
    expect(sourceDisplayLabel("scix")).toBe("Scix");
    expect(sourceLogoFile("scix")).toBe("/brand-logos/scix.png");
    expect(canonicalSource("joycode")).toBe("joycode");
    expect(canonicalSource("joycode-desktop")).toBe("joycode");
    expect(sourceDisplayLabel("joycode")).toBe("JoyCode");
    expect(sourceLogoFile("joycode")).toBe("/brand-logos/joycode.png");
    expect(canonicalSource("deveco")).toBe("deveco");
    expect(canonicalSource("deveco-code")).toBe("deveco");
    expect(canonicalSource("deveco-cli")).toBe("deveco");
    expect(sourceDisplayLabel("deveco")).toBe("DevEco Code");
    expect(sourceLogoFile("deveco")).toBe("/brand-logos/deveco.svg");
    expect(sourceDisplayLabel("amp")).toBe("Amp");
    expect(sourceLogoFile("amp")).toBe("/brand-logos/amp.svg");
    expect(sourceDisplayLabel("warp")).toBe("Warp Agent");
    expect(sourceLogoFile("warp")).toBe("/brand-logos/warp.png");
    expect(canonicalSource("step-code")).toBe("stepcode");
    expect(sourceDisplayLabel("stepcode")).toBe("StepCode");
    expect(sourceLogoFile("stepcode")).toBe("/brand-logos/stepfun.svg");
    expect(sourceDisplayLabel("dumate")).toBe("DuMate");
    expect(sourceLogoFile("dumate")).toBe("/brand-logos/dumate.svg");
    expect(sourceLogoFile("craft")).toBe("/brand-logos/craft-agents.png");
    expect(sourceLogoFile("droid")).toBe("/brand-logos/droid.svg");
    expect(sourceLogoFile("every-code")).toBe("/brand-logos/every-code.svg");
    expect(sourceLogoFile("goose")).toBe("/brand-logos/goose.png");
    expect(sourceLogoFile("muse")).toBe("/brand-logos/muse.svg");
    expect(sourceLogoFile("omo")).toBe("/brand-logos/omo.svg");
    expect(sourceLogoFile("prime-agent")).toBe("/brand-logos/prime-agent.png");
    expect(sourceLogoFile("roocode")).toBe("/brand-logos/roocode.png");
    expect(sourceDisplayLabel("free-pi")).toBe("Free Pi");
    expect(sourceLogoFile("free-pi")).toBe("/brand-logos/free-pi.svg");
    expect(canonicalSource("deepai-code")).toBe("deepai");
    expect(sourceDisplayLabel("deepai")).toBe("DeepAI Code");
    expect(sourceLogoFile("deepai")).toBe("/brand-logos/deepai.svg");
    expect(sourceDisplayLabel("wps-comate")).toBe("WPS Comate");
    expect(sourceLogoFile("wps-comate")).toBe("/brand-logos/wps-comate.svg");
    expect(canonicalSource("pi-desktop")).toBe("pi-desktop");
    expect(canonicalSource("pidesktop")).toBe("pi-desktop");
    expect(canonicalSource("pi")).toBe("pi");
    expect(sourceDisplayLabel("pi-desktop")).toBe("PI-Desktop");
    expect(sourceLogoFile("pi-desktop")).toBe("/brand-logos/pi-desktop.png");
    expect(sourceDisplayLabel("autoclaw")).toBe("AutoClaw");
    expect(sourceLogoFile("autoclaw")).toBe("/brand-logos/autoclaw.png");
    expect(sourceDisplayLabel("sclaw")).toBe("SClaw");
    expect(sourceLogoFile("sclaw")).toBe("/brand-logos/sclaw.png");
    expect(sourceDisplayLabel("office-raccoon")).toBe("Office Raccoon");
    expect(sourceLogoFile("office-raccoon")).toBe(
      "/brand-logos/office-raccoon.svg",
    );
    expect(sourceDisplayLabel("catpaw")).toBe("CatPaw");
    expect(sourceLogoFile("catpaw")).toBe("/brand-logos/catpaw.png");
    expect(canonicalSource("freecode")).toBe("freecode");
    expect(canonicalSource("freecode-desktop")).toBe("freecode");
    expect(sourceDisplayLabel("freecode")).toBe("Freecode");
    expect(sourceLogoFile("freecode")).toBe("/brand-logos/freecode.png");
    expect(canonicalSource("quwork")).toBe("quwork");
    expect(canonicalSource("qurwork")).toBe("quwork");
    expect(canonicalSource("qurwork-desktop")).toBe("quwork");
    expect(sourceDisplayLabel("quwork")).toBe("QuWork");
    expect(sourceLogoFile("quwork")).toBe("/brand-logos/quwork.png");
    expect(canonicalSource("lobsterai")).toBe("lobsterai");
    expect(canonicalSource("lobster-ai")).toBe("lobsterai");
    expect(sourceDisplayLabel("lobsterai")).toBe("LobsterAI");
    expect(sourceLogoFile("lobsterai")).toBe("/brand-logos/lobsterai.png");
  });

  it("only hands out dark twins that are registered", () => {
    expect(darkLogoFile("/brand-logos/codex.svg")).toBe(
      "/brand-logos/codex-dark.svg",
    );
    expect(darkLogoFile("/brand-logos/goose.png")).toBe(
      "/brand-logos/goose-dark.png",
    );
    expect(darkLogoFile("/brand-logos/deepai.svg")).toBe(
      "/brand-logos/deepai-dark.svg",
    );
    expect(darkLogoFile("/brand-logos/deveco.svg")).toBe(
      "/brand-logos/deveco-dark.svg",
    );
    expect(darkLogoFile("/brand-logos/quwork.png")).toBe(
      "/brand-logos/quwork-dark.png",
    );
    // base 相对形态（viewer 构建）同样能解析出 dark twin。
    expect(darkLogoFile("./brand-logos/codex.svg")).toBe(
      "/brand-logos/codex-dark.svg",
    );
    expect(darkLogoFile("/brand-logos/stepfun.svg")).toBe(
      "/brand-logos/stepfun-dark.svg",
    );
    expect(darkLogoFile("/brand-logos/gemini.svg")).toBe(null);
    expect(darkLogoFile("/brand-logos/missing.svg")).toBe(null);
  });
});

describe("modelLogoFile", () => {
  it("picks the vendor mark by model prefix", () => {
    expect(modelLogoFile("claude-sonnet-4")).toBe(
      "/brand-logos/claude-code.svg",
    );
    expect(modelLogoFile("DeepSeek-V4")).toBe("/brand-logos/deepseek.svg");
    expect(modelLogoFile("glm-5")).toBe("/brand-logos/zcode.svg");
    expect(modelLogoFile("k3-256k")).toBe("/brand-logos/kimi.svg");
    expect(modelLogoFile("doubao-seed")).toBe("/brand-logos/volcano-ark.svg");
  });

  it("returns null for unknown or empty model ids", () => {
    expect(modelLogoFile("mystery-model")).toBe(null);
    expect(modelLogoFile("")).toBe(null);
  });
});

describe("tileColorFor", () => {
  it("is deterministic per label and stays in the palette", () => {
    expect(tileColorFor("mystery")).toBe(tileColorFor("mystery"));
    expect(tileColorFor("a")).not.toBe("");
  });
});

describe("groupSourceUsage", () => {
  const row = (source: string, tokens: number, conversations = 1) => ({
    source,
    tokens,
    conversations,
    share: 0,
    totalCostUsd: 0,
  });

  it("merges alias rows and recomputes shares against the window total", () => {
    const grouped = groupSourceUsage([
      row("trae", 600, 2),
      row("workbuddy", 300, 1),
      row("trae-cn", 100, 1),
    ]);

    expect(grouped.map((entry) => [entry.source, entry.tokens])).toEqual([
      ["trae", 700],
      ["workbuddy", 300],
    ]);
    expect(grouped[0].share).toBeCloseTo(0.7, 10);
    expect(grouped[1].share).toBeCloseTo(0.3, 10);
    expect(grouped[0].conversations).toBe(3);
  });

  it("sorts by tokens descending and survives an empty window", () => {
    const grouped = groupSourceUsage([row("codex", 10), row("zcode", 50)]);

    expect(grouped.map((entry) => entry.source)).toEqual(["zcode", "codex"]);
    expect(groupSourceUsage([])).toEqual([]);
  });
});
