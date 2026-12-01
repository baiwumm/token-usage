"use client";

// 自部署段（设计定稿 07 段）：三步摘要 + 部署指南入口（2026-11-11：
// 移除 Vercel 一键与 GitHub 按钮；2026-11-16 起指南指本站文档区 /docs/start/）。

import { BookOpen } from "@gravity-ui/icons";
import { buttonVariants, Typography } from "@heroui/react";
import Link from "next/link";

import { SectionHeader } from "./section-header";

import { LANDING_COPY } from "@/lib/copy";
import { DEPLOY_GUIDE_URL } from "@/lib/repo-links";

export function Deploy() {
  const copy = LANDING_COPY.zh;

  return (
    <section className="border-t border-default/50" id="deploy">
      <div className="mx-auto w-full max-w-6xl px-6 py-20 sm:py-24">
        <SectionHeader
          eyebrow={copy.deploy.eyebrow}
          sub={copy.deploy.sub}
          title={copy.deploy.title}
        />

        <div className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-3">
          {copy.deploy.steps.map((step, index) => (
            <div
              key={step.title}
              className="flex flex-col gap-2.5 border-t border-default/50 pt-6"
            >
              <Typography
                className="font-mono text-xs text-accent"
                weight="semibold"
              >
                {String(index + 1).padStart(2, "0")}
              </Typography>
              <Typography type="body-sm" weight="semibold">
                {step.title}
              </Typography>
              <Typography color="muted" type="body-xs">
                {step.body}
              </Typography>
            </div>
          ))}
        </div>

        <div className="mt-10 flex flex-wrap items-center gap-3">
          <Link
            className={buttonVariants({ size: "lg", variant: "outline" })}
            href={DEPLOY_GUIDE_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            <BookOpen className="size-4" />
            {copy.deploy.guideCta}
          </Link>
        </div>
      </div>
    </section>
  );
}
