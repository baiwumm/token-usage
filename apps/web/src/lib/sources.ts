// Collector source identity (docs/ui-spec.md 来源/模型图标): raw collector
// ids → canonical id → display label + logo, following juejin-usage's
// canonicalSource/SOURCE_LABELS pattern. Display-level only — the wire and
// the database keep the collector-reported source strings.

const CANONICAL_RULES: Array<[test: string, id: string]> = [
  // Claude Science is its own product id — the generic `claude` prefix rule
  // below would otherwise swallow it. It shares the Claude mark.
  ["claude-science", "claude-science"],
  // Legacy spelling of the AStudio integration; the collector id is `acode`.
  ["astudio", "acode"],
  ["pi-desktop-app", "pi-desktop"],
  ["pi-desktop", "pi-desktop"],
  ["pidesktop", "pi-desktop"],
  ["pi-zai-coding-cn", "pi"],
  ["pi-stepfun", "pi"],
  ["pi", "pi"],
  ["dsh", "dsh"],
  ["claude-code", "claude"],
  ["claude", "claude"],
  ["trae-cn", "trae"],
  ["trae", "trae"],
  ["qoder-cn", "qoder"],
  ["qoder", "qoder"],
  ["gemini-cli", "gemini"],
  ["gemini", "gemini"],
  ["command_code", "command-code"],
  ["command-code", "command-code"],
  // Qwen Work CN (千问办公 desktop) is its own product id — the generic `qwen`
  // prefix rule below would otherwise swallow it. It ships Qwen's green mark.
  ["qwen-work", "qwenwork"],
  ["qwenwork", "qwenwork"],
  ["qwen", "qwen"],
  ["phanthycode", "phanthy-code"],
  ["phanthy-code", "phanthy-code"],
  // DevEco Code (Huawei's OpenCode fork, CLI `deveco`).
  ["deveco-code", "deveco"],
  ["deveco-cli", "deveco"],
  ["deveco", "deveco"],
  // Loomy desktop (the agent shell itself, not a harness it embeds).
  ["loomy-desktop", "loomy"],
  ["loomy", "loomy"],
  // Scix desktop (玻尔·科学空间; the Bohrium brand alias matches the CLI-side
  // alias table).
  ["bohrium", "scix"],
  ["scix", "scix"],
  // JoyCode desktop (Codex-compatible rollout format).
  ["joycode-desktop", "joycode"],
  ["joycode", "joycode"],
  // Free Pi, SClaw, Office Raccoon and CatPaw are independent local agents.
  ["free-pi", "free-pi"],
  ["sclaw", "sclaw"],
  ["office-raccoon", "office-raccoon"],
  ["catpaw", "catpaw"],
  ["deepai-code", "deepai"],
  ["deepai", "deepai"],
  ["wps-comate", "wps-comate"],
  ["wpscomate", "wps-comate"],
  ["autoclaw", "autoclaw"],
  ["amp", "amp"],
  ["warp", "warp"],
  ["step-code", "stepcode"],
  ["stepcode", "stepcode"],
  // 2026-12 additions: Huawei CodeArts Agent, KinetAios, OpenSquilla and
  // China Telecom's TeleAgent. All four are passive local readers.
  ["codearts-agent", "codearts-agent"],
  ["codearts", "codearts-agent"],
  ["kinetaios", "kinetaios"],
  ["opensquilla", "opensquilla"],
  ["teleagent", "teleagent"],
  // Freecode desktop (OpenCode v2 kernel) and QuWork desktop (bundled DSH
  // harness) keep independent local logs and their own product marks.
  ["free-code", "freecode"],
  ["freecode-desktop", "freecode"],
  ["freecode", "freecode"],
  ["qurwork-desktop", "quwork"],
  ["qurwork", "quwork"],
  ["quwork-desktop", "quwork"],
  ["quwork", "quwork"],
  // LobsterAI desktop (bundled DSH harness in the Electron userData home).
  ["lobster-ai", "lobsterai"],
  ["lobsterai", "lobsterai"],
  ["deepseek", "deepseek"],
  // Kilo Code ships as a VS Code extension (kilocode) and a CLI (kilo-cli);
  // both collect the same product, so both fold into the existing "kilo"
  // label + logo (the CLI-side alias table normalizes kilo→kilo-cli and
  // kilo-code→kilocode).
  ["kilo-cli", "kilo"],
  ["kilocode", "kilo"],
  // MiniMax Code desktop has its own product mark; MiniMax models keep the
  // vendor mark (`minimax.svg`). Keep the specific rule before the generic
  // minimax prefix.
  ["minimax-code", "minimax-code"],
  ["minimax", "minimax"],
];

const SOURCE_LABELS: Record<string, string> = {
  zcode: "ZCode",
  codex: "Codex",
  // Claude Code is the highest-volume source for most installs; without these
  // entries its rows rendered the raw id on a letter tile.
  claude: "Claude Code",
  "claude-science": "Claude Science",
  opencode: "OpenCode",
  cursor: "Cursor",
  trae: "Trae",
  qoder: "Qoder",
  reasonix: "Reasonix",
  antigravity: "Antigravity",
  mimo: "Mimo",
  kimi: "Kimi",
  "kimi-code": "Kimi Code",
  gemini: "Gemini",
  grok: "Grok",
  copilot: "Copilot",
  cline: "Cline",
  deepseek: "DeepSeek",
  dsh: "DeepSeek Harness",
  pi: "Pi",
  workbuddy: "WorkBuddy",
  codebuddy: "CodeBuddy",
  "command-code": "Command Code",
  qwen: "Qwen Code",
  qwenwork: "Qwen Work",
  "phanthy-code": "Phanthy Code",
  deveco: "DevEco Code",
  loomy: "Loomy",
  scix: "Scix",
  joycode: "JoyCode",
  "free-pi": "Free Pi",
  sclaw: "SClaw",
  "office-raccoon": "Office Raccoon",
  catpaw: "CatPaw",
  deepai: "DeepAI Code",
  "wps-comate": "WPS Comate",
  "pi-desktop": "PI-Desktop",
  autoclaw: "AutoClaw",
  amp: "Amp",
  warp: "Warp Agent",
  stepcode: "StepCode",
  "codearts-agent": "CodeArts Agent",
  kinetaios: "KinetAios",
  opensquilla: "OpenSquilla",
  teleagent: "TeleAgent",
  freecode: "Freecode",
  quwork: "QuWork",
  lobsterai: "LobsterAI",
  "workbuddy-ai": "WorkBuddy AI",
  craft: "Craft Agents",
  roocode: "Roo Code",
  "prime-agent": "Prime Agent",
  kiro: "Kiro",
  devin: "Devin",
  droid: "Droid",
  dumate: "DuMate",
  "every-code": "Every Code",
  goose: "Goose",
  lmstudio: "LM Studio",
  muse: "Muse",
  omo: "OmO",
  omp: "Oh My Pi",
  openclaw: "OpenClaw",
  hermes: "Hermes",
  kilo: "Kilo",
  // The CLI (init/status/SUPPORTED_PROVIDERS) calls this integration AStudio;
  // `acode` is only the collector id. Display copy follows the CLI.
  acode: "AStudio",
  anythingllm: "AnythingLLM",
  unsloth: "Unsloth",
  zed: "Zed",
  minimax: "MiniMax",
  "minimax-code": "MiniMax Code",
  freebuff: "Freebuff",
};

/** Logo file under public/brand-logos per canonical id. */
const SOURCE_LOGOS: Record<string, string> = {
  zcode: "zcode.svg",
  codex: "codex.svg",
  claude: "claude-code.svg",
  "claude-science": "claude-code.svg",
  "workbuddy-ai": "workbuddy.svg",
  opencode: "opencode.png",
  cursor: "cursor.svg",
  trae: "trae.svg",
  qoder: "qoder.svg",
  reasonix: "reasonix.png",
  antigravity: "antigravity.svg",
  mimo: "mimo.svg",
  kimi: "kimi.svg",
  "kimi-code": "kimi.svg",
  gemini: "gemini.svg",
  grok: "grok.svg",
  copilot: "copilot.svg",
  cline: "cline.png",
  deepseek: "deepseek.svg",
  dsh: "deepseek.svg",
  pi: "pi.svg",
  workbuddy: "workbuddy.svg",
  codebuddy: "codebuddy.svg",
  "command-code": "commandcode.svg",
  qwen: "qwen-code.png",
  qwenwork: "qwenwork.png",
  "phanthy-code": "phanthy-code.png",
  deveco: "deveco.svg",
  loomy: "loomy.png",
  scix: "scix.png",
  joycode: "joycode.png",
  "free-pi": "free-pi.svg",
  sclaw: "sclaw.png",
  "office-raccoon": "office-raccoon.svg",
  catpaw: "catpaw.png",
  deepai: "deepai.svg",
  "wps-comate": "wps-comate.svg",
  "pi-desktop": "pi-desktop.png",
  autoclaw: "autoclaw.png",
  amp: "amp.svg",
  "codearts-agent": "codearts-agent.png",
  kinetaios: "kinetaios.svg",
  opensquilla: "opensquilla.png",
  teleagent: "teleagent.png",
  freecode: "freecode.png",
  quwork: "quwork.png",
  lobsterai: "lobsterai.png",
  craft: "craft-agents.png",
  droid: "droid.svg",
  dumate: "dumate.svg",
  "every-code": "every-code.svg",
  goose: "goose.png",
  muse: "muse.svg",
  omo: "omo.svg",
  "prime-agent": "prime-agent.png",
  roocode: "roocode.png",
  warp: "warp.png",
  kiro: "kiro.svg",
  devin: "devin.svg",
  lmstudio: "lmstudio.svg",
  omp: "omp.svg",
  openclaw: "openclaw.svg",
  hermes: "hermes.svg",
  freebuff: "freebuff.png",
  kilo: "kilo.svg",
  acode: "acode.png",
  anythingllm: "anythingllm.svg",
  unsloth: "unsloth.png",
  zed: "zed.svg",
  stepfun: "stepfun.svg",
  stepcode: "stepfun.svg",
  minimax: "minimax.svg",
  "minimax-code": "minimax-code.png",
};

/**
 * Every current canonical source ships a brand logo. Unknown raw ids still
 * fall back to the deterministic letter tile in SourceIcon.
 */

/** White-on-transparent marks that need a backdrop to read on light cards. */
const WHITE_LOGOS = new Set<string>([]);

/**
 * Light-theme logo files that ship a dark-theme twin: the twin lives next to
 * the light file as `<name>-dark.<same ext>` under public/brand-logos, and
 * the light file name goes in this set to activate it. Registration is the
 * switch — an unregistered (or not-yet-dropped) twin would render a broken
 * image in dark mode. Example: codex.svg + codex-dark.svg → add "codex.svg".
 */
const DARK_LOGO_FILES = new Set<string>([
  "acode.png",
  "anythingllm.svg",
  "codex.svg",
  "copilot.svg",
  "cursor.svg",
  "deepai.svg",
  "deveco.svg",
  "devin.svg",
  "goose.png",
  "grok.svg",
  "hermes.svg",
  "mimo.svg",
  "quwork.png",
  "stepfun.svg",
  "zcode.svg",
  "zed.svg",
]);

/** Dark-theme twin for a registered logo file, if any. */
export function darkLogoFile(file: string): string | null {
  const base = file.replace(/^\/brand-logos\//, "");

  if (!DARK_LOGO_FILES.has(base)) return null;

  const dot = base.lastIndexOf(".");

  return dot === -1
    ? null
    : `/brand-logos/${base.slice(0, dot)}-dark${base.slice(dot)}`;
}

/** Model-name prefixes that carry a recognizable vendor mark. */
const MODEL_PREFIX_LOGOS: Array<[prefix: string, file: string]> = [
  // Zhipu GLM is the ZCode mark (operator call, 2026-10-25).
  ["glm", "zcode.svg"],
  ["z-ai", "zcode.svg"],
  ["zai", "zcode.svg"],
  ["deepseek", "deepseek.svg"],
  ["kimi", "kimi.svg"],
  ["k3", "kimi.svg"], // Kimi Code emits the bare alias "k3" / "k3-256k".
  ["gemini", "gemini.svg"],
  ["grok", "grok.svg"],
  ["mimo", "mimo.svg"],
  ["gpt", "codex.svg"],
  ["composer", "cursor.svg"],
  ["claude", "claude-code.svg"],
  ["step", "stepfun.svg"],
  ["minimax", "minimax.svg"],
  ["hy", "hunyuan.svg"], // Tencent Hunyuan: hy3, hy4-preview.
  ["nemotron", "nvidia.svg"],
  // Ant Ling (百灵) family: Ling-3.2-flash and siblings.
  ["ling-", "bailing.png"],
  // Cline's own gateway routes carry the "cline-free/" prefix.
  ["cline-free/", "cline.png"],
  // OpenCode Zen stealth SKUs have no vendor of their own.
  ["big-pickle", "opencode.png"],
  ["union-alpha", "opencode.png"],
  ["x-preview", "opencode.png"],
  // dsh route behind a renamed MiniMax M3.1 Flash.
  ["space-bunny", "minimax.svg"],
  ["doubao", "volcano-ark.svg"],
];

export function canonicalSource(source: string): string {
  const key = String(source || "")
    .trim()
    .toLowerCase();

  for (const [test, id] of CANONICAL_RULES) {
    if (key === test || key.startsWith(test)) return id;
  }

  return key || "unknown";
}

export function sourceDisplayLabel(source: string): string {
  const id = canonicalSource(source);

  return SOURCE_LABELS[id] ?? source;
}

export function sourceLogoFile(source: string): string | null {
  const file = SOURCE_LOGOS[canonicalSource(source)];

  return file ? `/brand-logos/${file}` : null;
}

export function logoNeedsBackdrop(file: string): boolean {
  return WHITE_LOGOS.has(file.replace(/^\/brand-logos\//, ""));
}

/** Model-name logos bypass canonical sources (vendor marks on model ids). */
export function modelLogoFile(model: string): string | null {
  const key = String(model || "")
    .trim()
    .toLowerCase();

  for (const [prefix, file] of MODEL_PREFIX_LOGOS) {
    if (key.startsWith(prefix)) return `/brand-logos/${file}`;
  }

  return null;
}

export interface SourceVolume {
  source: string;
  total_tokens: number;
  total_cost_usd: number;
  buckets: number;
}

/**
 * Merge raw collector source rows into canonical groups (docs/ui-spec.md
 * 来源/模型图标): pi-stepfun / pi-zai-coding-cn / pi → "Pi", qoder-cn / qoder
 * → "Qoder", … Display-level only — callers pass wire rows through and render
 * the grouped result so aliases never show as duplicate rows.
 */
export function groupCanonicalSources<T extends SourceVolume>(
  sources: readonly T[],
): T[] {
  const byId = new Map<string, T>();

  for (const entry of sources) {
    const id = canonicalSource(entry.source);
    const agg = byId.get(id);

    if (agg) {
      agg.total_tokens += entry.total_tokens;
      agg.total_cost_usd += entry.total_cost_usd;
      agg.buckets += entry.buckets;
    } else {
      byId.set(id, { ...entry, source: id });
    }
  }

  return [...byId.values()].sort((a, b) => b.total_tokens - a.total_tokens);
}
