export interface LimitWindow {
  used_percent?: unknown;
  reset_at?: unknown;
  limit_window_seconds?: unknown;
  [key: string]: unknown;
}

export interface LimitProvider {
  configured?: unknown;
  error?: unknown;
  plan_label?: unknown;
  plan_name?: unknown;
  plan_type?: unknown;
  primary_window?: LimitWindow | null;
  secondary_window?: LimitWindow | null;
  tertiary_window?: LimitWindow | null;
  quaternary_window?: LimitWindow | null;
  [key: string]: unknown;
}

export interface UsageLimitsPayload {
  fetched_at?: unknown;
  [key: string]: unknown;
}

export interface LimitSample {
  usedPercent: number;
  observedAtMs: number;
  resetAt: string | null;
}

export interface LimitPace {
  usedPercent: number;
  remainingPercent: number;
  ratePerHour: number | null;
  etaAt: string | null;
  resetAt: string | null;
}

export interface NormalizedLimitWindow {
  key: string;
  label: string;
  pace: LimitPace;
}

export interface NormalizedLimitProvider {
  key: string;
  label: string;
  plan: string | null;
  error: string | null;
  windows: NormalizedLimitWindow[];
}

const WINDOW_LABELS: Array<[string, string]> = [
  ["primary_window", "主限额"],
  ["secondary_window", "次限额"],
  ["tertiary_window", "附加限额"],
  ["quaternary_window", "其他限额"],
];

const PROVIDER_LABELS: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  cursor: "Cursor",
  grok: "Grok",
  kimi: "Kimi",
  opencode: "OpenCode",
  commandcode: "Command Code",
  devin: "Devin",
  workbuddy: "WorkBuddy",
  workbuddyAi: "WorkBuddy AI",
  deepseek: "DeepSeek",
  qoder: "Qoder",
  qoderCn: "Qoder CN",
  ark: "Ark",
  antigravity: "Antigravity",
  gemini: "Gemini",
  kiro: "Kiro",
  copilot: "GitHub Copilot",
};

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);

  return Number.isFinite(number) ? number : null;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const timestamp = Date.parse(value);

  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

export function computeLimitPace(
  window: LimitWindow,
  previous: LimitSample | null = null,
  nowMs = Date.now(),
): LimitPace | null {
  const rawUsed = finiteNumber(window.used_percent);

  if (rawUsed === null) return null;
  const usedPercent = Math.min(100, Math.max(0, rawUsed));
  const remainingPercent = 100 - usedPercent;
  const resetAt = isoOrNull(window.reset_at);
  const windowSeconds = finiteNumber(window.limit_window_seconds);
  let ratePerHour: number | null = null;

  if (
    previous &&
    previous.resetAt === resetAt &&
    previous.observedAtMs < nowMs &&
    usedPercent >= previous.usedPercent
  ) {
    const elapsedHours = (nowMs - previous.observedAtMs) / 3_600_000;
    const delta = usedPercent - previous.usedPercent;

    if (elapsedHours > 0 && delta > 0) ratePerHour = delta / elapsedHours;
  }

  if (
    ratePerHour === null &&
    windowSeconds !== null &&
    windowSeconds > 0 &&
    resetAt
  ) {
    const resetMs = Date.parse(resetAt);
    const remainingSeconds = Math.max(0, (resetMs - nowMs) / 1000);
    const elapsedSeconds = Math.max(0, windowSeconds - remainingSeconds);

    if (elapsedSeconds > 0 && usedPercent > 0) {
      ratePerHour = (usedPercent / elapsedSeconds) * 3600;
    }
  }

  let etaAt: string | null = null;

  if (usedPercent >= 100) etaAt = new Date(nowMs).toISOString();
  else if (ratePerHour !== null && ratePerHour > 0) {
    const candidateMs = nowMs + (remainingPercent / ratePerHour) * 3_600_000;
    const resetMs = resetAt ? Date.parse(resetAt) : null;

    if (resetMs === null || candidateMs <= resetMs)
      etaAt = new Date(candidateMs).toISOString();
  }

  return { usedPercent, remainingPercent, ratePerHour, etaAt, resetAt };
}

export function normalizeUsageLimits(
  payload: UsageLimitsPayload | null,
  previous: Record<string, LimitSample> = {},
  nowMs = Date.now(),
): NormalizedLimitProvider[] {
  if (!payload || typeof payload !== "object") return [];
  const providers: NormalizedLimitProvider[] = [];

  for (const [key, raw] of Object.entries(payload)) {
    if (
      key === "fetched_at" ||
      !raw ||
      typeof raw !== "object" ||
      Array.isArray(raw)
    )
      continue;
    const provider = raw as LimitProvider;

    if (provider.configured === false) continue;
    const windows: NormalizedLimitWindow[] = [];

    for (const [windowKey, label] of WINDOW_LABELS) {
      const window = provider[windowKey];

      if (!window || typeof window !== "object" || Array.isArray(window))
        continue;
      const pace = computeLimitPace(
        window as LimitWindow,
        previous[`${key}:${windowKey}`] ?? null,
        nowMs,
      );

      if (pace) windows.push({ key: windowKey, label, pace });
    }
    const error =
      typeof provider.error === "string" && provider.error
        ? provider.error
        : null;

    if (windows.length === 0 && !error) continue;
    const planValue =
      provider.plan_label ?? provider.plan_name ?? provider.plan_type;

    providers.push({
      key,
      label: PROVIDER_LABELS[key] ?? key,
      plan: typeof planValue === "string" && planValue ? planValue : null,
      error,
      windows,
    });
  }

  return providers;
}

export function limitSamples(
  payload: UsageLimitsPayload | null,
  nowMs = Date.now(),
): Record<string, LimitSample> {
  const samples: Record<string, LimitSample> = {};

  if (!payload || typeof payload !== "object") return samples;
  for (const [key, raw] of Object.entries(payload)) {
    if (
      key === "fetched_at" ||
      !raw ||
      typeof raw !== "object" ||
      Array.isArray(raw)
    )
      continue;
    const provider = raw as LimitProvider;

    if (provider.configured === false) continue;
    for (const [windowKey] of WINDOW_LABELS) {
      const window = provider[windowKey];

      if (!window || typeof window !== "object" || Array.isArray(window))
        continue;
      const used = finiteNumber((window as LimitWindow).used_percent);

      if (used === null) continue;
      samples[`${key}:${windowKey}`] = {
        usedPercent: Math.min(100, Math.max(0, used)),
        observedAtMs: nowMs,
        resetAt: isoOrNull((window as LimitWindow).reset_at),
      };
    }
  }

  return samples;
}
