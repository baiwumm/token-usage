// 来源墙：把全部采集来源按工具品牌合并展示成 Logo + 名称卡片网格，
// 作为「覆盖 66 个采集来源」的可扫描信任信号；Hero 的 Logo Loop 保留为
// 轻量动态装饰，两者共用同一套 canonical 来源数据（lib/sources.ts）。
// 当前 63 项均有品牌图；未知/未来无图来源回退到确定性字母色块（与 web / monitor-ui 一致）。

import { ArrowUpRight } from "@gravity-ui/icons";
import { Typography } from "@heroui/react";
import Link from "next/link";

import { SectionHeader } from "./section-header";

import { LANDING_COPY } from "@/lib/copy";
import { LANDING_SOURCES, tileColorFor } from "@/lib/sources";

export function SourceWall() {
  const copy = LANDING_COPY.zh;

  return (
    <section className="border-t border-default/50" id="sources">
      <div className="mx-auto w-full max-w-6xl px-6 py-20 sm:py-24">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <SectionHeader
            eyebrow={copy.sources.eyebrow}
            sub={copy.sources.sub}
            title={copy.sources.title}
          />
          <Link
            className="inline-flex shrink-0 items-center gap-1.5 text-xs text-accent transition-colors hover:opacity-80 motion-reduce:transition-none"
            href="/docs/sources/"
          >
            {copy.sources.docsCta}
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </Link>
        </div>

        <ul className="mt-10 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {LANDING_SOURCES.map((source) => (
            <li
              key={source.id}
              className="flex min-w-0 items-center gap-2.5 rounded-xl border border-default/50 bg-default/30 px-3 py-2.5 transition-colors hover:border-accent/50 hover:bg-default/50 motion-reduce:transition-none"
            >
              {source.logo ? (
                <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-default/40 p-1.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    alt={`${source.label} logo`}
                    className="size-full object-contain"
                    height={32}
                    loading="lazy"
                    src={source.logo}
                    width={32}
                  />
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white"
                  style={{ backgroundColor: tileColorFor(source.label) }}
                >
                  {source.label.slice(0, 1).toUpperCase()}
                </span>
              )}
              <Typography className="truncate" type="body-xs" weight="medium">
                {source.label}
              </Typography>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
