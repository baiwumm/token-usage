import { defineDocs } from "fumadocs-mdx/macro";
import { loader } from "fumadocs-core/source";
import { pageSchema } from "fumadocs-core/source/schema";

// 文档路由源：/docs 下单层 slug（一篇文档一页），静态导出期由
// generateStaticParams 枚举。fumadocs-mdx 16 起集合在 Macro API 里定义
// （原 source.config.ts + .source/server 的写法已移除）；pageSchema 让
// title / description 进入页面数据的类型。
const docs = defineDocs({
  dir: "src/content/docs",
  docs: { schema: pageSchema },
});

export const source = loader(docs.toFumadocsSource(), {
  baseUrl: "/docs",
});
