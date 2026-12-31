// Dashboard copy at / (docs/ui-spec.md 仪表盘). The M5.5 dashboard follows the
// official core information architecture: filters, KPI + rolling, trend,
// models/heatmap, sources/devices, detail tabs and the cost modal.

export interface DashboardCopy {
  pageTitle: string;
  rangeLabel: string;
  tzLabel: string;
  tzBrowser: string;
  deviceLabel: string;
  allDevices: string;
  sourceLabel: string;
  allSources: string;
  popDelta: string;
  clearFilters: string;
  refresh: string;
  lastUpdated: string;
  lastUpdatedNone: string;
  exportActions: {
    label: string;
    exporting: string;
    hourlyCsv: string;
    dailyCsv: string;
    hourlyJson: string;
    dailyJson: string;
    success: string;
    truncated: string;
    rangeClamped: string;
    error: string;
  };
  ranges: Record<"today" | "7d" | "30d" | "all", string>;
  cards: {
    totalTokens: string;
    billableTokens: string;
    conversations: string;
    activeDays: string;
    avgPerActiveDay: string;
    peakDay: string;
    allTimeSuffix: string;
    heroAll: string;
    heroSourcesTitle: string;
    heroSourcesCount: string;
    heroModelsCount: string;
    heroCostApprox: string;
    heroCostNote: string;
  };
  charts: {
    trendTitle: string;
    daily: string;
    monthly: string;
    tokens: string;
    cost: string;
    inputTokens: string;
    cachedTokens: string;
    outputTokens: string;
    heatmapTitle: string;
    heatmapMonths: string;
    heatmapActiveDays: string;
    heatmapLess: string;
    heatmapMore: string;
    heatmapAllPlatforms: string;
    heatmapAll: string;
    heatmapClear: string;
    heatmapPickOne: string;
    heatmapFiltered: string;
    heatmapSelectedCount: string;
    noData: string;
    clipOutliers: string;
    clippedOutliers: string;
    ariaLabel: string;
  };
  panels: {
    modelsTitle: string;
    modelsHint: string;
    viewAll: string;
    noModels: string;
    sourcesTitle: string;
    sourcesHint: string;
    sourcesViewAll: string;
    resetHidden: string;
    devicesTitle: string;
    devicesHint: string;
    sharedNote: string;
    lastReport: string;
    never: string;
    selected: string;
    columnTokens: string;
    columnCost: string;
    columnShare: string;
    creditsTitle: string;
    creditsHint: string;
    creditsTotal: string;
    creditsUnit: string;
  };
  detail: {
    title: string;
    daily: string;
    hourly: string;
    monthly: string;
    dayLabel: string;
    columnTime: string;
    columnTokens: string;
    columnInput: string;
    columnCached: string;
    columnOutput: string;
    columnCost: string;
    columnConversations: string;
    columnModels: string;
    columnCredits: string;
    viewModels: string;
    empty: string;
    loadError: string;
    retry: string;
    pageSummary: string;
    pageSize: string;
    pageSizeItem: string;
    previous: string;
    next: string;
  };
  cost: {
    title: string;
    description: string;
    byModel: string;
    bySource: string;
    total: string;
    dailyTrend: string;
    unpriced: string;
    unpricedHint: string;
    noData: string;
    columnName: string;
    columnTokens: string;
    columnShare: string;
    columnCost: string;
    close: string;
  };
  states: {
    loadError: string;
    refreshError: string;
    retry: string;
    emptyTitle: string;
    emptyBody: string;
    emptyPipelineHint: string;
    emptyPipelineCta: string;
    filterEmptyTitle: string;
    filterEmptyBody: string;
  };
  budget: {
    exceeded: string;
  };
  achievements: {
    title: string;
    hint: string;
    viewAll: string;
    recent: string;
    nearest: string;
  };
}

export const DASHBOARD_COPY: Record<"zh" | "en", DashboardCopy> = {
  zh: {
    pageTitle: "仪表盘",
    rangeLabel: "时间范围",
    tzLabel: "时区",
    tzBrowser: "浏览器时区",
    deviceLabel: "设备",
    allDevices: "全部设备",
    sourceLabel: "来源",
    allSources: "全部来源",
    popDelta: "较上一周期",
    clearFilters: "清除筛选",
    refresh: "刷新",
    lastUpdated: "上次更新 {time}",
    lastUpdatedNone: "尚未加载数据",
    exportActions: {
      label: "导出用量",
      exporting: "导出中…",
      hourlyCsv: "小时明细 CSV",
      dailyCsv: "按日汇总 CSV",
      hourlyJson: "小时明细 JSON",
      dailyJson: "按日汇总 JSON",
      success: "用量导出已开始下载。",
      truncated: "导出达到安全上限，已包含 {exported} / {total} 行。",
      rangeClamped: "导出范围超过 3 年，已按服务端上限截断。",
      error: "用量导出失败，请重试。",
    },
    ranges: {
      today: "今天",
      "7d": "7D",
      "30d": "30D",
      all: "总计",
    },
    cards: {
      totalTokens: "总 Tokens",
      billableTokens: "计费 Tokens",
      conversations: "会话数",
      activeDays: "活跃天数",
      avgPerActiveDay: "日均（30 天）",
      peakDay: "单日峰值",
      allTimeSuffix: "全部时间",
      heroAll: "全部",
      heroSourcesTitle: "来源分布",
      heroSourcesCount: "{count} 个来源",
      heroModelsCount: "{count, plural, other {# 个模型}}",
      heroCostApprox: "≥ 为估算下限：未定价模型按 0 计，实际费用可能更高。",
      heroCostNote:
        "按读取时定价估算；未定价模型计 0，可能与 provider 上报成本存在差异。",
    },
    charts: {
      trendTitle: "用量趋势",
      daily: "按日",
      monthly: "按月",
      tokens: "Token",
      cost: "成本",
      inputTokens: "输入",
      cachedTokens: "缓存",
      outputTokens: "输出",
      heatmapTitle: "活跃热力图",
      heatmapMonths: "近一年",
      heatmapActiveDays: "{count} 个活跃日",
      heatmapLess: "少",
      heatmapMore: "多",
      heatmapAllPlatforms: "全部平台",
      heatmapAll: "全部",
      heatmapClear: "清空",
      heatmapPickOne: "请至少选择一个平台。",
      heatmapFiltered: "筛选后用量",
      heatmapSelectedCount: "已选 {count} 个平台",
      noData: "该时间范围内没有数据",
      clipOutliers: "裁剪离群点",
      clippedOutliers: "已按 IQR 裁剪 {count} 个离群点",
      ariaLabel: "{title}：{from} 至 {to}",
    },
    panels: {
      modelsTitle: "Top 模型",
      modelsHint: "按 Token 用量排序，前 8 个。",
      viewAll: "成本分析",
      noModels: "该时间范围内没有模型数据。",
      sourcesTitle: "来源",
      sourcesHint: "随设备筛选收窄；占比按 Token。点击来源可隐藏/显示。",
      sourcesViewAll: "查看全部（{count}）",
      resetHidden: "恢复显示全部来源",
      devicesTitle: "设备",
      devicesHint: "点击设备可只看该设备的数据。",
      sharedNote: "cursor / trae-cn / freebuff 为账户级来源，跨设备已去重。",
      lastReport: "最后上报",
      never: "从未",
      selected: "已筛选",
      columnTokens: "Tokens",
      columnCost: "成本",
      columnShare: "占比",
      creditsTitle: "积分消耗",
      creditsHint:
        "仅积分制来源上报的 Credits，独立于 Token 与成本口径，永不并入 Token 总量。",
      creditsTotal: "本期合计",
      creditsUnit: "积分",
    },
    detail: {
      title: "用量明细",
      daily: "日",
      hourly: "时",
      monthly: "月",
      dayLabel: "日期",
      columnTime: "时间",
      columnTokens: "Token",
      columnInput: "输入",
      columnCached: "缓存",
      columnOutput: "输出",
      columnCost: "成本",
      columnConversations: "会话",
      columnModels: "模型数",
      columnCredits: "积分",
      viewModels: "查看模型明细",
      empty: "该时间范围内没有明细数据。",
      loadError: "明细加载失败。",
      retry: "重试",
      pageSummary: "第 {start} - {end} 条，共 {total} 条",
      pageSize: "每页条数",
      pageSizeItem: "每页 {count} 条",
      previous: "上一页",
      next: "下一页",
    },
    cost: {
      title: "成本分析",
      description:
        "按读取时定价估算；未知模型计 0，可能与 provider 上报成本存在差异。",
      byModel: "按模型",
      bySource: "按来源",
      total: "总成本",
      dailyTrend: "每日成本",
      unpriced: "未定价模型",
      unpricedHint: "以下模型没有匹配到定价，成本按 0 计：{models}",
      noData: "该时间范围内没有成本数据。",
      columnName: "名称",
      columnTokens: "Token",
      columnShare: "占比",
      columnCost: "成本",
      close: "关闭",
    },
    states: {
      loadError: "仪表盘加载失败。",
      refreshError: "部分数据刷新失败，正在显示上次成功加载的数据。",
      retry: "重试",
      emptyTitle: "该时间范围内没有用量数据",
      emptyBody: "在采集机上完成配对并 sync 后，数据会出现在这里。",
      emptyPipelineHint: "采集链路是否正常，可在采集记录核对各设备的最近运行。",
      emptyPipelineCta: "查看采集记录",
      filterEmptyTitle: "当前筛选没有结果",
      filterEmptyBody: "换一个时间范围或设备，或清除筛选。",
    },
    budget: {
      exceeded: "已超出月度预算 {budget}：本月至今已花费 {spent}。",
    },
    achievements: {
      title: "成就",
      hint: "最近解锁，以及最接近的下一档。",
      viewAll: "查看全部",
      recent: "最近解锁",
      nearest: "最接近解锁",
    },
  },
  en: {
    pageTitle: "Dashboard",
    rangeLabel: "Range",
    tzLabel: "Timezone",
    tzBrowser: "Browser timezone",
    deviceLabel: "Device",
    allDevices: "All devices",
    sourceLabel: "Source",
    allSources: "All sources",
    popDelta: "vs previous period",
    clearFilters: "Clear filters",
    refresh: "Refresh",
    lastUpdated: "Updated {time}",
    lastUpdatedNone: "No data loaded yet",
    exportActions: {
      label: "Export usage",
      exporting: "Exporting…",
      hourlyCsv: "Hourly CSV",
      dailyCsv: "Daily CSV",
      hourlyJson: "Hourly JSON",
      dailyJson: "Daily JSON",
      success: "Your usage export has started downloading.",
      truncated:
        "The export reached its safety cap with {exported} / {total} rows.",
      rangeClamped:
        "The export range exceeded 3 years and was clamped to the server limit.",
      error: "Usage export failed. Please try again.",
    },
    ranges: {
      today: "Today",
      "7d": "7D",
      "30d": "30D",
      all: "All time",
    },
    cards: {
      totalTokens: "Total tokens",
      billableTokens: "Billable tokens",
      conversations: "Conversations",
      activeDays: "Active days",
      avgPerActiveDay: "Daily avg (30d)",
      peakDay: "Peak day",
      allTimeSuffix: "all time",
      heroAll: "All",
      heroSourcesTitle: "Source distribution",
      heroSourcesCount: "{count, plural, one {# source} other {# sources}}",
      heroModelsCount: "{count, plural, one {# model} other {# models}}",
      heroCostApprox:
        "≥ is a lower bound: unpriced models count as 0; actual cost may be higher.",
      heroCostNote:
        "Estimated with read-time pricing; unpriced models count as 0 and may differ from provider-reported cost.",
    },
    charts: {
      trendTitle: "Usage trend",
      daily: "Daily",
      monthly: "Monthly",
      tokens: "Tokens",
      cost: "Cost",
      inputTokens: "Input",
      cachedTokens: "Cache",
      outputTokens: "Output",
      heatmapTitle: "Activity heatmap",
      heatmapMonths: "last 12 months",
      heatmapActiveDays: "{count} active days",
      heatmapLess: "less",
      heatmapMore: "more",
      heatmapAllPlatforms: "All platforms",
      heatmapAll: "All",
      heatmapClear: "Clear",
      heatmapPickOne: "Select at least one platform.",
      heatmapFiltered: "Filtered usage",
      heatmapSelectedCount: "{count} selected",
      noData: "No data in this range",
      clipOutliers: "Clip outliers",
      clippedOutliers: "Clipped {count} outliers with IQR",
      ariaLabel: "{title}: {from} to {to}",
    },
    panels: {
      modelsTitle: "Top models",
      modelsHint: "Ranked by tokens, top 8.",
      viewAll: "Cost analysis",
      noModels: "No model data in this range.",
      sourcesTitle: "Sources",
      sourcesHint:
        "Narrowed by the device filter; share by tokens. Click a source to hide/show it.",
      sourcesViewAll: "View all ({count})",
      resetHidden: "Show all sources",
      devicesTitle: "Devices",
      devicesHint: "Select a device to filter the dashboard.",
      sharedNote:
        "cursor / trae-cn / freebuff are account-level sources, deduped across devices.",
      lastReport: "Last report",
      never: "never",
      selected: "Filtered",
      columnTokens: "Tokens",
      columnCost: "Cost",
      columnShare: "Share",
      creditsTitle: "Credits",
      creditsHint:
        "Reported by credit-based sources only — a separate dimension that is never merged into token totals.",
      creditsTotal: "Total",
      creditsUnit: "credits",
    },
    detail: {
      title: "Usage detail",
      daily: "Daily",
      hourly: "Hourly",
      monthly: "Monthly",
      dayLabel: "Date",
      columnTime: "Time",
      columnTokens: "Tokens",
      columnInput: "Input",
      columnCached: "Cache",
      columnOutput: "Output",
      columnCost: "Cost",
      columnConversations: "Conversations",
      columnModels: "Models",
      columnCredits: "Credits",
      viewModels: "View model breakdown",
      empty: "No detail rows in this range.",
      loadError: "Failed to load detail.",
      retry: "Retry",
      pageSummary: "Rows {start}–{end} of {total}",
      pageSize: "Rows per page",
      pageSizeItem: "{count} / page",
      previous: "Previous",
      next: "Next",
    },
    cost: {
      title: "Cost analysis",
      description:
        "Estimated with read-time pricing; unknown models count as 0 and may differ from provider-reported cost.",
      byModel: "By model",
      bySource: "By source",
      total: "Total cost",
      dailyTrend: "Daily cost",
      unpriced: "Unpriced models",
      unpricedHint: "No pricing matched for: {models}",
      noData: "No cost data in this range.",
      columnName: "Name",
      columnTokens: "Tokens",
      columnShare: "Share",
      columnCost: "Cost",
      close: "Close",
    },
    states: {
      loadError: "Failed to load the dashboard.",
      refreshError:
        "Some data failed to refresh. Showing the last successful load.",
      retry: "Retry",
      emptyTitle: "No usage in this range",
      emptyBody: "Pair a collector and sync — data will show up here.",
      emptyPipelineHint:
        "To verify the capture pipeline, check each device's latest runs under Sync runs.",
      emptyPipelineCta: "Open sync runs",
      filterEmptyTitle: "No results for these filters",
      filterEmptyBody: "Try another range or device, or clear the filters.",
    },
    budget: {
      exceeded: "Monthly budget {budget} exceeded: {spent} spent so far.",
    },
    achievements: {
      title: "Achievements",
      hint: "Recent unlocks and the tiers closest to landing.",
      viewAll: "View all",
      recent: "Recently unlocked",
      nearest: "Closest to unlock",
    },
  },
};
