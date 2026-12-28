// Unit tests for the source/model identity maps (@/lib/sources). The logo
// lookup feeds SourceIcon, so a missing canonical rule shows a letter tile
// instead of the brand mark.

import { describe, expect, it } from "vitest";

import {
  canonicalSource,
  darkLogoFile,
  modelLogoFile,
  sourceDisplayLabel,
  sourceLogoFile,
} from "@/lib/sources";

describe("canonicalSource", () => {
  it("maps aliased source ids onto their canonical id", () => {
    expect(canonicalSource("claude-code")).toBe("claude");
    expect(canonicalSource("pi-stepfun")).toBe("pi");
    expect(canonicalSource("command_code")).toBe("command-code");
  });

  it("keeps Claude Science separate from Claude Code", () => {
    expect(canonicalSource("claude-code")).toBe("claude");
    expect(canonicalSource("claude-science")).toBe("claude-science");
    expect(canonicalSource("astudio")).toBe("acode");
  });

  it("keeps MiniMax Code separate from the MiniMax model vendor id", () => {
    expect(canonicalSource("minimax-code")).toBe("minimax-code");
    expect(canonicalSource("MiniMax")).toBe("minimax");
  });
});

describe("source logo and label", () => {
  it("resolves the MiniMax Code product mark and the MiniMax vendor mark", () => {
    expect(sourceLogoFile("minimax-code")).toBe(
      "/brand-logos/minimax-code.png",
    );
    expect(sourceDisplayLabel("minimax-code")).toBe("MiniMax Code");
    expect(sourceLogoFile("minimax")).toBe("/brand-logos/minimax.svg");
    expect(sourceDisplayLabel("minimax")).toBe("MiniMax");
  });

  it("resolves the Claude marks and the CLI-aligned AStudio label", () => {
    expect(sourceLogoFile("claude")).toBe("/brand-logos/claude-code.svg");
    expect(sourceDisplayLabel("claude-code")).toBe("Claude Code");
    expect(sourceDisplayLabel("claude-science")).toBe("Claude Science");
    expect(sourceLogoFile("claude-science")).toBe(
      "/brand-logos/claude-code.svg",
    );
    expect(sourceDisplayLabel("acode")).toBe("AStudio");
  });

  it("resolves the Freebuff mark and display label", () => {
    expect(sourceDisplayLabel("freebuff")).toBe("Freebuff");
    expect(sourceLogoFile("freebuff")).toBe("/brand-logos/freebuff.png");
  });

  it("resolves the Qwen, Amp, Warp and StepCode marks and labels", () => {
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
    expect(sourceDisplayLabel("amp")).toBe("Amp");
    expect(sourceLogoFile("amp")).toBe("/brand-logos/amp.svg");
    expect(sourceDisplayLabel("warp")).toBe("Warp Agent");
    expect(sourceLogoFile("warp")).toBe("/brand-logos/warp.png");
    expect(canonicalSource("step-code")).toBe("stepcode");
    expect(sourceDisplayLabel("stepcode")).toBe("StepCode");
    expect(sourceLogoFile("stepcode")).toBe("/brand-logos/stepfun.svg");
  });

  it("resolves the DevEco Code mark and aliases", () => {
    expect(canonicalSource("deveco")).toBe("deveco");
    expect(canonicalSource("deveco-code")).toBe("deveco");
    expect(canonicalSource("deveco-cli")).toBe("deveco");
    expect(sourceDisplayLabel("deveco")).toBe("DevEco Code");
    expect(sourceLogoFile("deveco")).toBe("/brand-logos/deveco.svg");
  });

  it("resolves Free Pi, SClaw, Office Raccoon and CatPaw marks", () => {
    expect(sourceDisplayLabel("free-pi")).toBe("Free Pi");
    expect(sourceLogoFile("free-pi")).toBe("/brand-logos/free-pi.svg");
    expect(canonicalSource("deepai")).toBe("deepai");
    expect(canonicalSource("deepai-code")).toBe("deepai");
    expect(sourceDisplayLabel("deepai")).toBe("DeepAI Code");
    expect(sourceLogoFile("deepai")).toBe("/brand-logos/deepai.svg");
    expect(canonicalSource("wps-comate")).toBe("wps-comate");
    expect(sourceDisplayLabel("wps-comate")).toBe("WPS Comate");
    expect(sourceLogoFile("wps-comate")).toBe("/brand-logos/wps-comate.svg");
    expect(canonicalSource("pi-desktop")).toBe("pi-desktop");
    expect(canonicalSource("pidesktop")).toBe("pi-desktop");
    expect(canonicalSource("pi")).toBe("pi");
    expect(sourceDisplayLabel("pi-desktop")).toBe("PI-Desktop");
    expect(sourceLogoFile("pi-desktop")).toBe("/brand-logos/pi-desktop.png");
    expect(canonicalSource("autoclaw")).toBe("autoclaw");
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
  });

  it("resolves Freecode and QuWork marks, aliases and the QuWork dark twin", () => {
    expect(canonicalSource("freecode")).toBe("freecode");
    expect(canonicalSource("freecode-desktop")).toBe("freecode");
    expect(canonicalSource("free-code")).toBe("freecode");
    expect(sourceDisplayLabel("freecode")).toBe("Freecode");
    expect(sourceLogoFile("freecode")).toBe("/brand-logos/freecode.png");
    expect(canonicalSource("quwork")).toBe("quwork");
    expect(canonicalSource("qurwork")).toBe("quwork");
    expect(canonicalSource("qurwork-desktop")).toBe("quwork");
    expect(canonicalSource("quwork-desktop")).toBe("quwork");
    expect(sourceDisplayLabel("quwork")).toBe("QuWork");
    expect(sourceLogoFile("quwork")).toBe("/brand-logos/quwork.png");
    expect(darkLogoFile("/brand-logos/quwork.png")).toBe(
      "/brand-logos/quwork-dark.png",
    );
  });

  it("maps the remaining local source labels and brand files", () => {
    expect(sourceDisplayLabel("workbuddy-ai")).toBe("WorkBuddy AI");
    expect(sourceLogoFile("workbuddy-ai")).toBe("/brand-logos/workbuddy.svg");
    expect(sourceDisplayLabel("dumate")).toBe("DuMate");
    expect(sourceLogoFile("dumate")).toBe("/brand-logos/dumate.svg");
    expect(sourceDisplayLabel("roocode")).toBe("Roo Code");
    expect(sourceLogoFile("roocode")).toBe("/brand-logos/roocode.png");
    expect(sourceDisplayLabel("craft")).toBe("Craft Agents");
    expect(sourceLogoFile("craft")).toBe("/brand-logos/craft-agents.png");
    expect(sourceDisplayLabel("prime-agent")).toBe("Prime Agent");
    expect(sourceLogoFile("prime-agent")).toBe("/brand-logos/prime-agent.png");
    expect(sourceLogoFile("droid")).toBe("/brand-logos/droid.svg");
    expect(sourceLogoFile("every-code")).toBe("/brand-logos/every-code.svg");
    expect(sourceLogoFile("goose")).toBe("/brand-logos/goose.png");
    expect(sourceLogoFile("muse")).toBe("/brand-logos/muse.svg");
    expect(sourceLogoFile("omo")).toBe("/brand-logos/omo.svg");
  });

  it("resolves the LobsterAI mark, label and aliases", () => {
    expect(canonicalSource("lobsterai")).toBe("lobsterai");
    expect(canonicalSource("lobster-ai")).toBe("lobsterai");
    expect(sourceDisplayLabel("lobsterai")).toBe("LobsterAI");
    expect(sourceLogoFile("lobsterai")).toBe("/brand-logos/lobsterai.png");
  });

  it("returns null for sources without a shipped logo", () => {
    expect(sourceLogoFile("totally-unknown-cli")).toBeNull();
  });
});

describe("modelLogoFile", () => {
  it("resolves vendor marks from the model id", () => {
    expect(modelLogoFile("MiniMax-M3.1-Flash")).toBe(
      "/brand-logos/minimax.svg",
    );
    expect(modelLogoFile("deepseek-v4.1-flash-free")).toBe(
      "/brand-logos/deepseek.svg",
    );
  });

  it("resolves Tencent Hunyuan and NVIDIA Nemotron", () => {
    expect(modelLogoFile("hy3")).toBe("/brand-logos/hunyuan.svg");
    expect(modelLogoFile("hy4-preview")).toBe("/brand-logos/hunyuan.svg");
    expect(modelLogoFile("nemotron-3-ultra-free")).toBe(
      "/brand-logos/nvidia.svg",
    );
  });

  it("resolves the Ant Ling family to the Bailing mark", () => {
    expect(modelLogoFile("Ling-3.2-flash")).toBe("/brand-logos/bailing.png");
  });

  it("resolves vendor-less SKUs through the route that serves them", () => {
    expect(modelLogoFile("big-pickle")).toBe("/brand-logos/opencode.png");
    expect(modelLogoFile("union-alpha")).toBe("/brand-logos/opencode.png");
    expect(modelLogoFile("x-preview-f-free")).toBe("/brand-logos/opencode.png");
    expect(modelLogoFile("cline-free/deepseek-v4.1-flash")).toBe(
      "/brand-logos/cline.png",
    );
    expect(modelLogoFile("space-bunny")).toBe("/brand-logos/minimax.svg");
  });

  it("keeps the bare Kimi Code alias on the Kimi mark", () => {
    expect(modelLogoFile("k3")).toBe("/brand-logos/kimi.svg");
    expect(modelLogoFile("k3-256k")).toBe("/brand-logos/kimi.svg");
  });

  it("returns null when no vendor mark matches", () => {
    expect(modelLogoFile("custom_model")).toBeNull();
    expect(modelLogoFile("auto")).toBeNull();
    expect(modelLogoFile("lite")).toBeNull();
  });
});

describe("darkLogoFile", () => {
  it("names the dark twin of every registered light file", () => {
    expect(darkLogoFile("/brand-logos/stepfun.svg")).toBe(
      "/brand-logos/stepfun-dark.svg",
    );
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
  });

  it("returns null for unregistered logos", () => {
    expect(darkLogoFile("/brand-logos/gemini.svg")).toBeNull();
  });
});
