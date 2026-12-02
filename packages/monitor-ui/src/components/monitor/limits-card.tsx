import type { NormalizedLimitProvider } from "../../lib/limit-pace";

import {
  Alert,
  Button,
  Card,
  Meter,
  Skeleton,
  Typography,
} from "@heroui/react";

import { formatPercent } from "../../lib/format-tokens";

const ETA_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatEta(iso: string | null): string {
  if (!iso) return "样本不足";
  const timestamp = Date.parse(iso);

  if (!Number.isFinite(timestamp)) return "样本不足";

  return ETA_FORMATTER.format(new Date(timestamp));
}

export function LimitsCard({
  error,
  loading,
  providers,
  onRefresh,
}: {
  error: string | null;
  loading: boolean;
  providers: NormalizedLimitProvider[];
  onRefresh: () => void;
}) {
  return (
    <Card className="gap-3 border-border p-4">
      <Card.Header className="flex-row! items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <Card.Title>订阅限额</Card.Title>
          <Card.Description>
            来自 tokenusage status --limits，仅本机读取，不写入用量队列。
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
        {loading && providers.length === 0 ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-40 rounded-full" />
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
        {!loading && !error && providers.length === 0 ? (
          <Typography className="text-muted" type="body-sm">
            没有已配置的订阅限额。请确认本机工具已登录后重试。
          </Typography>
        ) : null}
        {providers.map((provider) => (
          <div
            key={provider.key}
            className="flex flex-col gap-2 border-border border-t pt-3 first:border-t-0 first:pt-0"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Typography type="body-sm" weight="semibold">
                {provider.label}
                {provider.plan ? (
                  <span className="text-muted break-words">
                    {" "}
                    · {provider.plan}
                  </span>
                ) : null}
              </Typography>
            </div>
            {provider.error ? (
              <Typography
                className="text-danger break-words text-xs"
                type="body-sm"
              >
                {provider.error}
              </Typography>
            ) : null}
            {provider.windows.map((window) => (
              <div key={window.key} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-muted">{window.label}</span>
                  <span className="tabular-nums">
                    {formatPercent(window.pace.usedPercent / 100)} 已用
                  </span>
                </div>
                <Meter
                  aria-label={`${provider.label} ${window.label}`}
                  color={window.pace.usedPercent >= 90 ? "danger" : "accent"}
                  value={window.pace.usedPercent}
                >
                  <Meter.Track className="h-1.5">
                    <Meter.Fill />
                  </Meter.Track>
                </Meter>
                <div className="text-muted flex flex-wrap justify-between gap-2 text-xs">
                  <span>
                    {window.pace.ratePerHour === null
                      ? "速率样本不足"
                      : `${formatPercent(window.pace.ratePerHour / 100)} / 小时`}
                  </span>
                  <span>
                    {window.pace.ratePerHour === null
                      ? "预计耗尽 样本不足"
                      : window.pace.etaAt === null
                        ? "预计重置前不会耗尽"
                        : `预计耗尽 ${formatEta(window.pace.etaAt)}`}
                  </span>
                  {window.pace.resetAt ? (
                    <span>重置 {formatEta(window.pace.resetAt)}</span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ))}
      </Card.Content>
    </Card>
  );
}
