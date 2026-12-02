import { describe, expect, it } from "vitest";

import { normalizeContextHealth } from "./context-health";

describe("normalizeContextHealth", () => {
  it("keeps only metadata needed by the local card", () => {
    const report = normalizeContextHealth({
      generated_at: "2026-12-02T12:00:00.000Z",
      fixed_tokens_per_round: 1200,
      totals: {
        memory_tokens: 400,
        skill_tokens: 600,
        mcp_tokens: 200,
        files_scanned: 3,
        memory_files: 1,
        skills: 1,
        mcp_servers: 1,
        invalid_mcp_configs: 0,
      },
      top_files: [
        {
          path: "~/.claude/skills/one/SKILL.md",
          kind: "skill",
          bytes: 2400,
          estimated_tokens: 600,
          content: "must not survive",
        },
      ],
      truncated: false,
      notes: ["Token counts are estimates."],
      secret: "must not survive",
    });

    expect(report).toEqual({
      generated_at: "2026-12-02T12:00:00.000Z",
      fixed_tokens_per_round: 1200,
      totals: {
        memory_tokens: 400,
        skill_tokens: 600,
        mcp_tokens: 200,
        files_scanned: 3,
        memory_files: 1,
        skills: 1,
        mcp_servers: 1,
        invalid_mcp_configs: 0,
      },
      top_files: [
        {
          path: "~/.claude/skills/one/SKILL.md",
          kind: "skill",
          bytes: 2400,
          estimated_tokens: 600,
        },
      ],
      truncated: false,
      notes: ["Token counts are estimates."],
    });
    expect(JSON.stringify(report)).not.toContain("must not survive");
  });

  it("rejects malformed payloads and caps the file list at ten", () => {
    expect(normalizeContextHealth(null)).toBeNull();
    expect(
      normalizeContextHealth({ fixed_tokens_per_round: "bad" }),
    ).toBeNull();
    const report = normalizeContextHealth({
      generated_at: "2026-12-02T12:00:00.000Z",
      fixed_tokens_per_round: 10,
      top_files: Array.from({ length: 12 }, (_, index) => ({
        path: `file-${index}.md`,
        kind: "memory",
        bytes: index,
        estimated_tokens: index,
      })),
    });

    expect(report?.top_files).toHaveLength(10);
  });
});
