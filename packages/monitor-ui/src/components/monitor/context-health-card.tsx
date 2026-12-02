import type { ContextHealthReport } from "../../lib/context-health";

import { Alert, Button, Card, Chip, Skeleton, Typography } from "@heroui/react";

import {
  formatBytes,
  formatNumber,
  formatTokens,
} from "../../lib/format-tokens";

export function ContextHealthCard({
  error,
  loading,
  report,
  onRefresh,
}: {
  error: string | null;
  loading: boolean;
  report: ContextHealthReport | null;
  onRefresh: () => void;
}) {
  return (
    <Card className="gap-3 border-border p-4">
      <Card.Header className="flex-row! items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <Card.Title>上下文固定开销</Card.Title>
          <Card.Description>
            仅本机测量 CLAUDE.md、AGENTS.md、SKILL.md 与 MCP
            配置；不返回或上传文件正文。
          </Card.Description>
        </div>
        <Button
          isDisabled={loading}
          size="sm"
          variant="secondary"
          onPress={onRefresh}
        >
          刷新
        </Button>
      </Card.Header>
      <Card.Content aria-live="polite" className="flex flex-col gap-3">
        {loading && !report ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-8 w-56 rounded-full" />
            <Skeleton className="h-4 w-full rounded-full" />
            <Skeleton className="h-4 w-3/4 rounded-full" />
          </div>
        ) : null}
        {error ? (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description>{error}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}
        {!loading && !error && !report ? (
          <Typography className="text-muted" type="body-sm">
            没有可用的上下文诊断结果。请确认本机已安装 Claude Code
            或兼容工具后重试。
          </Typography>
        ) : null}
        {report ? (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-1">
                <Typography className="text-muted text-xs" type="body-sm">
                  预计每轮固定开销
                </Typography>
                <Typography className="text-2xl tabular-nums" weight="semibold">
                  {formatTokens(report.fixed_tokens_per_round)} tokens
                </Typography>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Chip size="sm" variant="soft">
                  记忆 {formatNumber(report.totals.memory_files)}
                </Chip>
                <Chip size="sm" variant="soft">
                  技能 {formatNumber(report.totals.skills)}
                </Chip>
                <Chip size="sm" variant="soft">
                  MCP {formatNumber(report.totals.mcp_servers)}
                </Chip>
              </div>
            </div>
            <div className="text-muted grid grid-cols-3 gap-2 text-xs">
              <span>记忆 {formatTokens(report.totals.memory_tokens)}</span>
              <span>技能 {formatTokens(report.totals.skill_tokens)}</span>
              <span>MCP {formatTokens(report.totals.mcp_tokens)}</span>
            </div>
            {report.truncated ? (
              <Alert status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>
                    扫描达到安全上限，结果可能偏低；请减少本地规则或技能文件后重试。
                  </Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}
            {report.totals.invalid_mcp_configs > 0 ? (
              <Typography className="text-warning text-xs" type="body-sm">
                {formatNumber(report.totals.invalid_mcp_configs)} 个 MCP
                配置无法解析，已跳过。
              </Typography>
            ) : null}
            <div className="flex flex-col gap-2">
              <Typography type="body-sm" weight="semibold">
                Top 10 大文件
              </Typography>
              {report.top_files.length === 0 ? (
                <Typography className="text-muted text-xs" type="body-sm">
                  未扫描到规则或技能文件。
                </Typography>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {report.top_files.map((file) => (
                    <li
                      key={`${file.kind}:${file.path}`}
                      className="flex items-start justify-between gap-3 text-xs"
                    >
                      <span className="min-w-0 break-all">{file.path}</span>
                      <span className="text-muted shrink-0 tabular-nums">
                        {formatBytes(file.bytes)} ·{" "}
                        {formatTokens(file.estimated_tokens)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {report.notes.length > 0 ? (
              <Typography className="text-muted text-xs" type="body-sm">
                {report.notes.join(" ")}
              </Typography>
            ) : null}
          </>
        ) : null}
      </Card.Content>
    </Card>
  );
}
