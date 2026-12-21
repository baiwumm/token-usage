"use client";

// 下载段（2026-12-21）：Windows 桌面端安装包入口 + macOS / Linux
// 的 CLI 本地查看器入口，hairline 三列网格与功能网格同一视觉语言。
// 桌面端目前只出 Windows 包（desktop-plan §10），macOS / Linux 只给 CLI
// 文档入口，不放不存在的桌面安装包按钮。Windows 按钮指向滚动 Release
// `desktop-latest` 的固定名称安装包镜像（release-desktop-latest.yml 维护）。
// 下载链接不加 target="_blank"：GitHub Release 资产带
// Content-Disposition: attachment，浏览器在当前页直接触发下载而不跳走，
// 跨域链接的 download 属性会被忽略，不需要 JS fetch/Blob 兜底。
// 点击后给按钮短暂加载态（跨域直链无法监听下载完成，用固定时长反馈）；
// 按钮保持真实 <a>，不拦截默认行为。

import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  BookOpen,
  LogoApple,
  LogoLinux,
  LogoWindows,
  Terminal,
} from "@gravity-ui/icons";
import { buttonVariants, Spinner, Typography } from "@heroui/react";
import Link from "next/link";

import { SectionHeader } from "./section-header";

import { LANDING_COPY } from "@/lib/copy";
import { DESKTOP_DOWNLOAD_URL, NPM_CLI_URL } from "@/lib/repo-links";

const PLATFORM_ICONS = {
  windows: LogoWindows,
  macos: LogoApple,
  linux: LogoLinux,
} as const;

const PLATFORM_LINKS = {
  windows: DESKTOP_DOWNLOAD_URL,
  macos: "/docs/cli/",
  linux: "/docs/cli/",
} as const;

const DOWNLOAD_FEEDBACK_MS = 2500;

export function Download() {
  const copy = LANDING_COPY.zh;
  const [downloading, setDownloading] = useState(false);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    };
  }, []);

  function startDownloadFeedback() {
    setDownloading(true);
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => {
      setDownloading(false);
      feedbackTimer.current = null;
    }, DOWNLOAD_FEEDBACK_MS);
  }

  return (
    <section className="border-t border-default/50" id="download">
      <div className="mx-auto w-full max-w-6xl px-6 py-20 sm:py-24">
        <SectionHeader
          eyebrow={copy.download.eyebrow}
          sub={copy.download.sub}
          title={copy.download.title}
        />

        <div className="mt-10 grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-default/50 bg-default/40 md:grid-cols-3">
          {copy.download.platforms.map((platform) => {
            const Icon = PLATFORM_ICONS[platform.id];
            const href = PLATFORM_LINKS[platform.id];
            const CtaIcon =
              platform.id === "windows" ? ArrowDownToLine : BookOpen;
            const variant = platform.id === "windows" ? "primary" : "outline";
            const isDownloading = platform.id === "windows" && downloading;

            return (
              <div
                key={platform.id}
                className="flex flex-col gap-3 bg-background px-6 py-7"
              >
                <div className="flex items-center gap-2.5">
                  <Icon
                    aria-hidden="true"
                    className="size-5"
                    style={{ color: "var(--accent)" }}
                  />
                  <Typography type="body-sm" weight="semibold">
                    {platform.name}
                  </Typography>
                </div>
                <Typography color="muted" type="body-xs">
                  {platform.body}
                </Typography>
                <Typography
                  className="mt-auto pt-2 font-mono text-[11px]"
                  color="muted"
                  type="body-xs"
                >
                  {platform.meta}
                </Typography>
                <Link
                  aria-busy={isDownloading || undefined}
                  className={`${buttonVariants({ variant })} mt-1 w-full justify-center${
                    isDownloading ? " pointer-events-none opacity-80" : ""
                  }`}
                  href={href}
                  onClick={
                    platform.id === "windows"
                      ? startDownloadFeedback
                      : undefined
                  }
                >
                  {isDownloading ? (
                    <>
                      <Spinner aria-hidden="true" color="current" size="sm" />
                      {copy.download.downloading}
                    </>
                  ) : (
                    <>
                      {platform.cta}
                      <CtaIcon className="size-4" />
                    </>
                  )}
                </Link>
              </div>
            );
          })}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <Terminal aria-hidden="true" className="size-4 text-muted" />
          <Typography color="muted" type="body-xs">
            {copy.download.cliNote}
          </Typography>
          <code className="rounded-md border border-default/50 bg-surface-secondary px-2 py-0.5 font-mono text-xs text-foreground">
            {copy.download.cliCommand}
          </code>
          <Link
            className="text-xs text-accent hover:underline"
            href={NPM_CLI_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            npm
          </Link>
        </div>
      </div>
    </section>
  );
}
