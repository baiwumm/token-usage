import type { Preferences } from "../../lib/preferences";

import { Button, Card, Skeleton, Typography } from "@heroui/react";

/**
 * Loading / error / empty states for the monitor window (no-CLI → pairing wizard).
 *
 * The skeleton mirrors the loaded stack block for block (same `mx-auto
 * max-w-6xl` column, same card shells and grids as MonitorBody's ready view),
 * so first paint settles into place without a layout jump — the web
 * dashboard's skeleton discipline (docs/ui-spec.md 状态与可访问性：形状对齐
 * 最终布局). Card visibility follows the stored preferences, which load
 * synchronously before the first render, so a hidden rhythm card never
 * reserves space. Placeholder counts pick a representative populated state
 * (models 6 / sources 5 / projects 5) the way the web skeleton does — the
 * exact row count is unknowable before the data lands.
 */
export function MonitorSkeleton({ prefs }: { prefs: Preferences }) {
  const mixPanelsVisible = prefs.showSources || prefs.showModels;

  return (
    <div
      aria-hidden="true"
      className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-4 p-4"
    >
      {/* 页头：周期筛选 + 右侧图标按钮组（4 枚 CLI/分享 <640px 隐藏）。 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-8 w-52 rounded-full" />
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          <Skeleton className="hidden size-8 rounded-full sm:block" />
          <Skeleton className="hidden size-8 rounded-full sm:block" />
          <Skeleton className="hidden size-8 rounded-full sm:block" />
          <Skeleton className="hidden size-8 rounded-full sm:block" />
          <Skeleton className="hidden size-8 rounded-full sm:block" />
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="size-8 rounded-full" />
        </div>
      </div>

      {/* 四张统计卡：标签行 + 数值 + 迷你趋势。 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Card key={index} className="gap-1 border-border p-3">
            <Card.Header>
              <div className="flex w-full items-center justify-between gap-2">
                <Skeleton className="h-3.5 w-14 rounded-full" />
                <Skeleton className="h-5 w-12 rounded-full" />
              </div>
            </Card.Header>
            <Card.Content className="gap-0.5">
              <Skeleton className="h-6 w-24 rounded-full" />
              <Skeleton className="mt-1 h-8 w-full rounded-lg" />
            </Card.Content>
          </Card>
        ))}
      </div>

      {prefs.showHeatmap ? (
        <Card className="border-border">
          <Card.Header className="flex-row! items-center justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-1">
              <Skeleton className="h-6 w-24 rounded-full" />
              <Skeleton className="h-4 w-40 rounded-full" />
            </div>
            <Skeleton className="h-8 w-32 rounded-full" />
          </Card.Header>
          <Card.Content className="gap-3">
            <Skeleton className="h-44 w-full rounded-3xl" />
            <div className="flex items-center justify-end gap-2">
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} className="size-3.5 rounded-sm" />
              ))}
              <Skeleton className="h-3 w-16 rounded-full" />
            </div>
          </Card.Content>
        </Card>
      ) : null}

      {prefs.showTrend ? (
        <Card className="border-border">
          <Card.Header className="flex-row! items-center justify-between gap-3">
            <Skeleton className="h-6 w-20 rounded-full" />
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-7 w-20 rounded-full" />
              <Skeleton className="h-7 w-20 rounded-full" />
            </div>
          </Card.Header>
          <Card.Content>
            <Skeleton className="h-56 w-full rounded-3xl" />
          </Card.Content>
        </Card>
      ) : null}

      {mixPanelsVisible ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {prefs.showModels ? (
            <Card className="border-border">
              <Card.Header className="flex-row! items-start justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <Skeleton className="h-6 w-20 rounded-full" />
                  <Skeleton className="h-4 w-44 rounded-full" />
                </div>
                <Skeleton className="h-8 w-16 rounded-full" />
              </Card.Header>
              <Card.Content className="flex flex-col gap-3">
                {Array.from({ length: 6 }, (_, index) => (
                  <div key={index} className="flex flex-col gap-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Skeleton className="size-3.5 shrink-0 rounded-full" />
                        <Skeleton className="h-4 w-32 rounded-full" />
                      </span>
                      <Skeleton className="h-3 w-28 rounded-full" />
                    </div>
                    <Skeleton className="h-1.5 w-full rounded-full" />
                  </div>
                ))}
              </Card.Content>
            </Card>
          ) : null}
          {prefs.showSources ? (
            <Card className="border-border">
              <Card.Header>
                <Skeleton className="h-6 w-20 rounded-full" />
                <Skeleton className="h-4 w-52 rounded-full" />
              </Card.Header>
              <Card.Content className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
                <Skeleton className="size-44 shrink-0 rounded-full" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  {Array.from({ length: 5 }, (_, index) => (
                    <div key={index} className="flex flex-col gap-1">
                      <div className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <Skeleton className="size-3.5 shrink-0 rounded-full" />
                          <Skeleton className="h-4 w-24 rounded-full" />
                        </span>
                        <Skeleton className="h-3 w-16 rounded-full" />
                        <Skeleton className="h-3 w-12 rounded-full" />
                      </div>
                      <Skeleton className="h-1.5 w-full rounded-full" />
                    </div>
                  ))}
                </div>
              </Card.Content>
            </Card>
          ) : null}
        </div>
      ) : null}

      {prefs.showProjects ? (
        <Card className="border-border">
          <Card.Header>
            <Skeleton className="h-6 w-28 rounded-full" />
          </Card.Header>
          <Card.Content className="flex flex-col gap-1">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="rounded-2xl px-3 py-2.5">
                <div className="flex items-start justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <Skeleton className="size-8 shrink-0 rounded-[8px]" />
                    <span className="flex min-w-0 flex-col gap-1">
                      <Skeleton className="h-4 w-44 rounded-full" />
                      <Skeleton className="h-3 w-28 rounded-full" />
                    </span>
                  </span>
                  <span className="flex w-24 shrink-0 flex-col items-end gap-2">
                    <Skeleton className="h-4 w-16 rounded-full" />
                    <Skeleton className="h-1 w-full rounded-full" />
                  </span>
                </div>
                <div className="border-border/60 mt-1.5 flex gap-3 border-t pt-1.5">
                  <Skeleton className="h-3 w-20 rounded-full" />
                  <Skeleton className="h-3 w-24 rounded-full" />
                </div>
              </div>
            ))}
          </Card.Content>
        </Card>
      ) : null}

      {/* 采集与同步：标题/描述 + 右侧开关组，正文两行；<640px 有按钮兜底行。 */}
      <Card className="border-border">
        <Card.Header className="flex-row! items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-1">
            <Skeleton className="h-6 w-24 rounded-full" />
            <Skeleton className="h-4 w-56 rounded-full" />
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Skeleton className="h-8 w-24 rounded-full" />
            <Skeleton className="size-8 rounded-full" />
          </div>
        </Card.Header>
        <Card.Content className="gap-1">
          <Skeleton className="h-4 w-3/4 rounded-full" />
          <Skeleton className="h-4 w-1/2 rounded-full" />
          <div className="flex flex-wrap gap-2 pt-1 sm:hidden">
            <Skeleton className="h-7 w-20 rounded-full" />
            <Skeleton className="h-7 w-20 rounded-full" />
            <Skeleton className="h-7 w-20 rounded-full" />
          </div>
        </Card.Content>
      </Card>

      {/* DeviceRow：居中的设备身份行。 */}
      <Skeleton className="mx-auto h-4 w-64 rounded-full" />
    </div>
  );
}

export function MonitorErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6">
      <Typography type="h6" weight="semibold">
        本地数据读取失败
      </Typography>
      <Typography className="text-muted" type="body">
        {message}
      </Typography>
      <Button variant="secondary" onPress={onRetry}>
        重试
      </Button>
    </main>
  );
}

export function MonitorEmptyState({ cliAvailable }: { cliAvailable: boolean }) {
  return (
    <Card className="border-border">
      <Card.Header>
        <Card.Title>尚无采集数据</Card.Title>
        <Card.Description>
          {cliAvailable
            ? "CLI 已就绪但本地还没有用量记录——等待第一轮采集，或在终端跑一次 `tokenusage sync`。"
            : "未检测到 tokenusage-cli，本地也还没有用量记录——重新安装 CLI 后会继续采集。"}
        </Card.Description>
      </Card.Header>
    </Card>
  );
}
