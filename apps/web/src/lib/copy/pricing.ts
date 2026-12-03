export interface PricingCopy {
  title: string;
  hint: string;
  searchLabel: string;
  searchPlaceholder: string;
  columnModel: string;
  columnSource: string;
  columnStatus: string;
  columnInput: string;
  columnOutput: string;
  columnCacheRead: string;
  columnCacheWrite: string;
  statusPriced: string;
  statusFree: string;
  statusUnpriced: string;
  /** Card-header count chip; {count} is already group-formatted. */
  modelCount: string;
  empty: string;
  error: string;
  retry: string;
  pageSummary: string;
  pageSize: string;
  pageSizeItem: string;
  previous: string;
  next: string;
}

export const PRICING_COPY: Record<"zh" | "en", PricingCopy> = {
  zh: {
    title: "模型定价目录",
    hint: "读取时定价使用的 bundled curated + LiteLLM 快照；单位为 USD / 100 万 tokens，未知模型按 0 计。",
    searchLabel: "搜索模型",
    searchPlaceholder: "搜索模型或来源…",
    columnModel: "模型",
    columnSource: "来源",
    columnStatus: "状态",
    columnInput: "输入",
    columnOutput: "输出",
    columnCacheRead: "缓存读取",
    columnCacheWrite: "缓存写入",
    statusPriced: "已定价",
    statusFree: "免费",
    statusUnpriced: "未定价",
    modelCount: "{count} 个模型",
    empty: "没有匹配的模型。",
    error: "定价目录加载失败。",
    retry: "重试",
    pageSummary: "第 {start} - {end} 条，共 {total} 条",
    pageSize: "每页条数",
    pageSizeItem: "每页 {count} 条",
    previous: "上一页",
    next: "下一页",
  },
  en: {
    title: "Model pricing catalog",
    hint: "The bundled curated + LiteLLM snapshot used for read-time pricing. Rates are USD per 1M tokens; unknown models count as 0.",
    searchLabel: "Search models",
    searchPlaceholder: "Search models or sources…",
    columnModel: "Model",
    columnSource: "Source",
    columnStatus: "Status",
    columnInput: "Input",
    columnOutput: "Output",
    columnCacheRead: "Cache read",
    columnCacheWrite: "Cache write",
    statusPriced: "Priced",
    statusFree: "Free",
    statusUnpriced: "Unpriced",
    modelCount: "{count} models",
    empty: "No matching models.",
    error: "Failed to load the pricing catalog.",
    retry: "Retry",
    pageSummary: "{start} - {end} of {total}",
    pageSize: "Rows per page",
    pageSizeItem: "{count} rows",
    previous: "Previous",
    next: "Next",
  },
};
