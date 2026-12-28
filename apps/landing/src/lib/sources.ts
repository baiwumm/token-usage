// Landing 来源墙数据：与 apps/web/src/lib/sources.ts 的 canonical id / 显示名 /
// Logo 映射保持同源；当前 73 个采集来源按品牌合并为 70 项（qoder-cn→Qoder、
// trae-cn→Trae、kilo-cli/kilocode→Kilo）。Landing 是暗色单主题，优先使用已登记
// 的 -dark 变体；当前 70 项均已配置 Logo，未来新增未知无图来源仍回退确定性字母色块。

export interface LandingSource {
  id: string;
  label: string;
  logo: string | null;
}

export const COLLECTOR_SOURCE_COUNT = 73;

export const LANDING_SOURCES: LandingSource[] = [
  { id: "amp", label: "Amp", logo: "/brand-logos/amp.svg" },
  {
    id: "antigravity",
    label: "Antigravity",
    logo: "/brand-logos/antigravity.svg",
  },
  {
    id: "anythingllm",
    label: "AnythingLLM",
    logo: "/brand-logos/anythingllm-dark.svg",
  },
  { id: "acode", label: "AStudio", logo: "/brand-logos/acode-dark.png" },
  { id: "autoclaw", label: "AutoClaw", logo: "/brand-logos/autoclaw.png" },
  { id: "catpaw", label: "CatPaw", logo: "/brand-logos/catpaw.png" },
  { id: "claude", label: "Claude Code", logo: "/brand-logos/claude-code.svg" },
  {
    id: "claude-science",
    label: "Claude Science",
    logo: "/brand-logos/claude-code.svg",
  },
  { id: "cline", label: "Cline", logo: "/brand-logos/cline.png" },
  { id: "codebuddy", label: "CodeBuddy", logo: "/brand-logos/codebuddy.svg" },
  { id: "codex", label: "Codex", logo: "/brand-logos/codex-dark.svg" },
  {
    id: "command-code",
    label: "Command Code",
    logo: "/brand-logos/commandcode.svg",
  },
  { id: "copilot", label: "Copilot", logo: "/brand-logos/copilot-dark.svg" },
  { id: "craft", label: "Craft Agents", logo: "/brand-logos/craft-agents.png" },
  { id: "cursor", label: "Cursor", logo: "/brand-logos/cursor-dark.svg" },
  { id: "deepai", label: "DeepAI Code", logo: "/brand-logos/deepai-dark.svg" },
  { id: "dsh", label: "DeepSeek Harness", logo: "/brand-logos/deepseek.svg" },
  {
    id: "deveco",
    label: "DevEco Code",
    logo: "/brand-logos/deveco-dark.svg",
  },
  { id: "devin", label: "Devin", logo: "/brand-logos/devin-dark.svg" },
  { id: "droid", label: "Droid", logo: "/brand-logos/droid.svg" },
  {
    id: "every-code",
    label: "Every Code",
    logo: "/brand-logos/every-code.svg",
  },
  { id: "free-pi", label: "Free Pi", logo: "/brand-logos/free-pi.svg" },
  { id: "freebuff", label: "Freebuff", logo: "/brand-logos/freebuff.png" },
  { id: "freecode", label: "Freecode", logo: "/brand-logos/freecode.png" },
  { id: "gemini", label: "Gemini", logo: "/brand-logos/gemini.svg" },
  { id: "goose", label: "Goose", logo: "/brand-logos/goose-dark.png" },
  { id: "grok", label: "Grok", logo: "/brand-logos/grok-dark.svg" },
  { id: "hermes", label: "Hermes", logo: "/brand-logos/hermes-dark.svg" },
  { id: "joycode", label: "JoyCode", logo: "/brand-logos/joycode.png" },
  { id: "kilo", label: "Kilo", logo: "/brand-logos/kilo.svg" },
  { id: "kimi", label: "Kimi", logo: "/brand-logos/kimi.svg" },
  { id: "kimi-code", label: "Kimi Code", logo: "/brand-logos/kimi.svg" },
  { id: "kiro", label: "Kiro", logo: "/brand-logos/kiro.svg" },
  { id: "lmstudio", label: "LM Studio", logo: "/brand-logos/lmstudio.svg" },
  { id: "loomy", label: "Loomy", logo: "/brand-logos/loomy.png" },
  { id: "mimo", label: "Mimo", logo: "/brand-logos/mimo-dark.svg" },
  {
    id: "minimax-code",
    label: "MiniMax Code",
    logo: "/brand-logos/minimax-code.png",
  },
  { id: "muse", label: "Muse", logo: "/brand-logos/muse.svg" },
  {
    id: "office-raccoon",
    label: "Office Raccoon",
    logo: "/brand-logos/office-raccoon.svg",
  },
  { id: "omp", label: "Oh My Pi", logo: "/brand-logos/omp.svg" },
  { id: "omo", label: "OmO", logo: "/brand-logos/omo.svg" },
  { id: "openclaw", label: "OpenClaw", logo: "/brand-logos/openclaw.svg" },
  { id: "opencode", label: "OpenCode", logo: "/brand-logos/opencode.png" },
  {
    id: "phanthy-code",
    label: "Phanthy Code",
    logo: "/brand-logos/phanthy-code.png",
  },
  { id: "pi", label: "Pi", logo: "/brand-logos/pi.svg" },
  {
    id: "pi-desktop",
    label: "PI-Desktop",
    logo: "/brand-logos/pi-desktop.png",
  },
  {
    id: "prime-agent",
    label: "Prime Agent",
    logo: "/brand-logos/prime-agent.png",
  },
  { id: "dumate", label: "DuMate", logo: "/brand-logos/dumate.svg" },
  { id: "qoder", label: "Qoder", logo: "/brand-logos/qoder.svg" },
  { id: "qwen", label: "Qwen Code", logo: "/brand-logos/qwen-code.png" },
  { id: "qwenwork", label: "Qwen Work", logo: "/brand-logos/qwenwork.png" },
  { id: "quwork", label: "QuWork", logo: "/brand-logos/quwork-dark.png" },
  { id: "reasonix", label: "Reasonix", logo: "/brand-logos/reasonix.png" },
  { id: "roocode", label: "Roo Code", logo: "/brand-logos/roocode.png" },
  { id: "scix", label: "Scix", logo: "/brand-logos/scix.png" },
  { id: "sclaw", label: "SClaw", logo: "/brand-logos/sclaw.png" },
  { id: "stepcode", label: "StepCode", logo: "/brand-logos/stepfun-dark.svg" },
  { id: "trae", label: "Trae", logo: "/brand-logos/trae.svg" },
  { id: "unsloth", label: "Unsloth", logo: "/brand-logos/unsloth.png" },
  { id: "warp", label: "Warp Agent", logo: "/brand-logos/warp.png" },
  { id: "workbuddy", label: "WorkBuddy", logo: "/brand-logos/workbuddy.svg" },
  {
    id: "workbuddy-ai",
    label: "WorkBuddy AI",
    logo: "/brand-logos/workbuddy.svg",
  },
  {
    id: "wps-comate",
    label: "WPS Comate",
    logo: "/brand-logos/wps-comate.svg",
  },
  { id: "zcode", label: "ZCode", logo: "/brand-logos/zcode-dark.svg" },
  { id: "zed", label: "Zed", logo: "/brand-logos/zed-dark.svg" },
  // 2026-12 additions (CLI 0.12): Huawei CodeArts Agent, KinetAios,
  // OpenSquilla and China Telecom's TeleAgent.
  {
    id: "codearts-agent",
    label: "CodeArts Agent",
    logo: "/brand-logos/codearts-agent.png",
  },
  { id: "kinetaios", label: "KinetAios", logo: "/brand-logos/kinetaios.svg" },
  {
    id: "opensquilla",
    label: "OpenSquilla",
    logo: "/brand-logos/opensquilla.png",
  },
  { id: "teleagent", label: "TeleAgent", logo: "/brand-logos/teleagent.png" },
  { id: "lobsterai", label: "LobsterAI", logo: "/brand-logos/lobsterai.png" },
];

// 与 apps/web / monitor-ui 的 source-logos 字母色块同一算法与色板。
const TILE_COLORS = [
  "#2563eb",
  "#0891b2",
  "#16a34a",
  "#ca8a04",
  "#ea580c",
  "#dc2626",
  "#9333ea",
  "#0f766e",
] as const;

export function tileColorFor(label: string): string {
  let hash = 0;

  for (let index = 0; index < label.length; index += 1) {
    hash = (hash * 31 + label.charCodeAt(index)) >>> 0;
  }

  return TILE_COLORS[hash % TILE_COLORS.length];
}
