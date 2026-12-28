import { createFromSource } from "fumadocs-core/search/server";

import { source } from "@/lib/source";

// 站内搜索索引（静态导出链路，同 better-admin/apps/website）：
// `force-static` + `staticGET` 让 `next build` 把索引原样写到 out/api/search
// 静态文件，前端 StaticSearchDialog 的 useStaticSearch 在浏览器里拉取后本地
// 搜索——本站没有服务端运行时，这也不是真 Route Handler。
export const dynamic = "force-static";

export const { staticGET: GET } = createFromSource(source);
