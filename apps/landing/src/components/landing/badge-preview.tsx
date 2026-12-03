"use client";

// 外链徽章预览框：徽章 <img> 指向操作者实例（跨境外链），首访网络慢时
// 原本是一块空白。占位框按徽章真实画布 600×176（docs/badge.md §5.2，sparkline
// 同尺寸）预留宽高比 + shimmer 脉冲，图片 onLoad 后淡入——加载期有可见反馈，
// 布局不抖。img 用 h-auto 自然高度渲染，**不做任何裁剪**（首版用 5:1 +
// object-cover 把 176px 画布裁掉了底部，已废弃）。
// 客户端组件的原因：onLoad 驱动淡入需要状态；外层 footer 保持服务端组件。
//
// T3.15（2026-12-01 审计）：缓存命中的图片在 hydration 前就加载完毕，onLoad
// 不再触发 → 永久 opacity-0 隐身；端点报错时 shimmer 无限脉冲；demoUrl 缺失
// 时渲染 href=undefined 的空链接。三处都在下面修掉。

import { useEffect, useRef, useState } from "react";

export function BadgePreview({
  alt,
  ariaLabel,
  href,
  src,
}: {
  alt: string;
  ariaLabel: string;
  href: string | undefined;
  src: string;
}) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">(
    "loading",
  );

  useEffect(() => {
    // Cached images complete BEFORE hydration: onLoad never fires, so the
    // mount-time complete check is the only reliable signal.
    const image = imgRef.current;

    if (image?.complete) {
      setStatus(image.naturalWidth > 0 ? "loaded" : "error");
    }
  }, []);

  const image = (
    <span className="relative block w-full rounded-md">
      {status === "loading" ? (
        <span
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-default/40 motion-reduce:animate-none"
        />
      ) : null}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imgRef}
        alt={alt}
        className={`h-auto w-full rounded-md transition-opacity duration-500 ${
          status === "loaded"
            ? "opacity-100"
            : status === "error"
              ? "opacity-60"
              : "opacity-0"
        }`}
        decoding="async"
        height={176}
        loading="lazy"
        src={src}
        width={600}
        onError={() => setStatus("error")}
        onLoad={() => setStatus("loaded")}
      />
    </span>
  );

  if (!href) {
    return (
      <span aria-label={ariaLabel} className="block w-full">
        {image}
      </span>
    );
  }

  return (
    <a
      aria-label={ariaLabel}
      className="block w-full"
      href={href}
      rel="noopener noreferrer"
      target="_blank"
    >
      {image}
    </a>
  );
}
