export interface ContextHealthFile {
  path: string;
  kind: string;
  bytes: number;
  estimated_tokens: number;
}

export interface ContextHealthReport {
  generated_at: string;
  fixed_tokens_per_round: number;
  totals: {
    memory_tokens: number;
    skill_tokens: number;
    mcp_tokens: number;
    files_scanned: number;
    memory_files: number;
    skills: number;
    mcp_servers: number;
    invalid_mcp_configs: number;
  };
  top_files: ContextHealthFile[];
  truncated: boolean;
  notes: string[];
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);

  return Number.isFinite(number) && number >= 0 ? number : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

export function normalizeContextHealth(
  value: unknown,
): ContextHealthReport | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const fixed = finiteNumber(raw.fixed_tokens_per_round);
  const generatedAt = stringValue(raw.generated_at);
  const totalsRaw =
    raw.totals && typeof raw.totals === "object" && !Array.isArray(raw.totals)
      ? (raw.totals as Record<string, unknown>)
      : {};
  const totals = {
    memory_tokens: finiteNumber(totalsRaw.memory_tokens) ?? 0,
    skill_tokens: finiteNumber(totalsRaw.skill_tokens) ?? 0,
    mcp_tokens: finiteNumber(totalsRaw.mcp_tokens) ?? 0,
    files_scanned: finiteNumber(totalsRaw.files_scanned) ?? 0,
    memory_files: finiteNumber(totalsRaw.memory_files) ?? 0,
    skills: finiteNumber(totalsRaw.skills) ?? 0,
    mcp_servers: finiteNumber(totalsRaw.mcp_servers) ?? 0,
    invalid_mcp_configs: finiteNumber(totalsRaw.invalid_mcp_configs) ?? 0,
  };

  if (fixed === null || generatedAt === null) return null;
  const topFiles = Array.isArray(raw.top_files)
    ? raw.top_files.slice(0, 10).flatMap((entry): ContextHealthFile[] => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry))
          return [];
        const file = entry as Record<string, unknown>;
        const filePath = stringValue(file.path);
        const kind = stringValue(file.kind);
        const bytes = finiteNumber(file.bytes);
        const tokens = finiteNumber(file.estimated_tokens);

        if (!filePath || !kind || bytes === null || tokens === null) return [];

        return [{ path: filePath, kind, bytes, estimated_tokens: tokens }];
      })
    : [];

  return {
    generated_at: generatedAt,
    fixed_tokens_per_round: fixed,
    totals,
    top_files: topFiles,
    truncated: raw.truncated === true,
    notes: Array.isArray(raw.notes)
      ? raw.notes
          .filter((note): note is string => typeof note === "string")
          .slice(0, 10)
      : [],
  };
}
