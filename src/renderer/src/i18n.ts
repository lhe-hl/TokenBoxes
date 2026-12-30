export type Locale = "zh-CN" | "en";

export const LOCALE_STORAGE_KEY = "tokenboxes-lang";

export interface LocaleOption {
  id: Locale;
  label: string;
  short: string;
}

export const LOCALE_OPTIONS: readonly LocaleOption[] = [
  { id: "zh-CN", label: "简体中文", short: "中文" },
  { id: "en", label: "English", short: "EN" }
] as const;

const EN_MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
] as const;

export function normalizeLocale(value: unknown): Locale {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "en" || normalized.startsWith("en-")) return "en";
    if (normalized === "zh" || normalized.startsWith("zh-")) return "zh-CN";
  }
  return "zh-CN";
}

export function readInitialLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === "zh-CN" || saved === "en") return saved;
  } catch {
    /* ignore storage error */
  }
  const browserLang =
    (typeof navigator !== "undefined" && (navigator.language || navigator.languages?.[0])) ||
    "zh-CN";
  return /^zh\b/i.test(browserLang) ? "zh-CN" : "en";
}

let currentLocale: Locale = readInitialLocale();

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(next: Locale, persist: boolean): Locale {
  currentLocale = normalizeLocale(next);
  if (typeof document !== "undefined") {
    document.documentElement.lang = currentLocale;
  }
  if (persist) {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, currentLocale);
    } catch {
      /* ignore storage error */
    }
  }
  return currentLocale;
}

export interface TranslationCatalog {
  viewSwitcherAria: string;
  sourceSwitcherAria: string;
  sourceAllLabel: string;
  views: {
    stats: { label: string; subtitle: string };
    quota: { label: string; subtitle: string };
  };
  window: {
    minimize: string;
    close: string;
    switchToLight: string;
    switchToDark: string;
    languageMenuAria: string;
    languageHeading: string;
  };
  toolbar: {
    selectModel: string;
    allModels: string;
    noModelsForSource: string;
    refreshNowTitle: string;
    refreshNowAria: string;
    refreshManualShort: string;
    refreshAutoSettings: string;
    refreshHeading: string;
    refreshManualOnly: string;
    refreshEverySeconds: (seconds: number) => string;
    selectDateRange: string;
    selectDateRangeDialog: string;
    datePresets: Record<"all" | "today" | "7d" | "14d" | "30d", string>;
    dateToday: string;
    dateStart: string;
    dateEnd: string;
    dateTo: string;
    dateFollowToday: string;
    dateLocalBounds: (start: string, end: string) => string;
    dateSelectEndHint: (start: string) => string;
    dateSummarySingle: (start: string) => string;
    dateSummaryRange: (start: string, end: string, days: number) => string;
    cancel: string;
    confirm: string;
    prevMonth: string;
    nextMonth: string;
    calendarMonthTitle: (year: number, monthIndex: number) => string;
    weekdaysShort: readonly [string, string, string, string, string, string, string];
  };
  board: {
    loadFailed: string;
    heroKicker: string;
    allTimeTotal: string;
    sinceDay: (day: string) => string;
    noLocalRecords: string;
    freshInput: string;
    output: string;
    totalCost: string;
    unpriced: string;
    cacheRead: string;
    cacheHitRate: string;
    pastYear: string;
    hourlyUsage: string;
    dailyUsage: string;
    modelUsage: string;
    hourlyByModel: string;
    dailyByModel: string;
    heatmapLegendTitle: string;
    heatmapLegendAria: string;
    heatmapLow: string;
    heatmapHigh: string;
    heatmapMonthNameMap: "ZH" | "EN";
    noUsage: string;
    moreModels: (count: number) => string;
    noModelUsageInPeriod: string;
    toggleModelLinesAria: string;
    collapse: string;
    expandAllCount: (count: number) => string;
    expandAllTotal: (count: number) => string;
    sourceReadFailed: (name: string) => string;
    sourceMissingDir: (name: string) => string;
    sourceArchivedNotice: (name: string) => string;
    partialSourceFailed: (detail: string) => string;
    listJoiner: string;
    parenWrap: (text: string) => string;
  };
  quota: {
    syncingAll: string;
    syncingOne: (name: string) => string;
    lastUpdatedWithAuto: (time: string) => string;
    autoRefreshHint: string;
    forceRefreshTitle: string;
    refreshing: string;
    refreshNow: string;
    queryFailedRetry: (name: string) => string;
    liveRefreshFailedCached: string;
    codexLoadingHint: string;
    codexMissingHint: string;
    agyLoadingHint: string;
    agyMissingHint: string;
    todayAt: (hm: string) => string;
    tomorrowAt: (hm: string) => string;
    yesterdayAt: (hm: string) => string;
    resettingSoon: string;
    countdownDaysHours: (days: number, hours: number) => string;
    countdownDays: (days: number) => string;
    countdownHoursMins: (hours: number, minutes: number) => string;
    countdownHours: (hours: number) => string;
    countdownMins: (minutes: number) => string;
    fullQuota: string;
    noResetTime: string;
    resetPassed: (clock: string) => string;
    refreshingSoon: (clock: string) => string;
    resetsAtCountdown: (clock: string, countdown: string) => string;
    originSnapshotAt: (clock: string) => string;
    originSnapshot: string;
    originCached: string;
    originLive: string;
    querying: string;
    updatedAt: (clock: string) => string;
    refreshSourceTitle: (name: string) => string;
    recheck: string;
    retryQuery: string;
    resetDone: string;
    remainingSuffix: string;
    bucketTooltip: (remaining: number, used: number) => string;
    lastUsed: (pct: string) => string;
    usedPct: (pct: string) => string;
    extraUnlimited: string;
    extraCredits: (balance: string) => string;
    extraResetCredits: (count: number) => string;
  };
}

const CATALOGS: Record<Locale, TranslationCatalog> = {
  "zh-CN": {
    viewSwitcherAria: "切换主视图",
    sourceSwitcherAria: "来源筛选",
    sourceAllLabel: "全部",
    views: {
      stats: {
        label: "使用统计",
        subtitle: "查看各来源和模型的 token 用量"
      },
      quota: {
        label: "用量情况",
        subtitle: "查看各账户的实时配额与重置时间"
      }
    },
    window: {
      minimize: "最小化",
      close: "关闭",
      switchToLight: "切换浅色玻璃",
      switchToDark: "切换深色玻璃",
      languageMenuAria: "切换界面语言",
      languageHeading: "界面语言"
    },
    toolbar: {
      selectModel: "选择模型",
      allModels: "全部模型",
      noModelsForSource: "当前来源暂无模型记录",
      refreshNowTitle: "点击立即刷新",
      refreshNowAria: "立即刷新",
      refreshManualShort: "手动",
      refreshAutoSettings: "设置自动刷新频率",
      refreshHeading: "自动刷新频率",
      refreshManualOnly: "仅手动刷新",
      refreshEverySeconds: (seconds) => `每 ${seconds} 秒`,
      selectDateRange: "选择日期范围",
      selectDateRangeDialog: "选择统计日期范围",
      datePresets: {
        all: "全部",
        today: "今天",
        "7d": "近 7 天",
        "14d": "近 14 天",
        "30d": "近 30 天"
      },
      dateToday: "今天",
      dateStart: "开始",
      dateEnd: "结束",
      dateTo: "至",
      dateFollowToday: "结束日期自动跟随今天",
      dateLocalBounds: (start, end) => `本地记录范围：${start} – ${end}`,
      dateSelectEndHint: (start) => `${start} · 请选择结束日期`,
      dateSummarySingle: (start) => `${start} · 共 1 天`,
      dateSummaryRange: (start, end, days) => `${start} – ${end} · 共 ${days} 天`,
      cancel: "取消",
      confirm: "确定",
      prevMonth: "上个月",
      nextMonth: "下个月",
      calendarMonthTitle: (year, monthIndex) => `${year} 年 ${monthIndex + 1} 月`,
      weekdaysShort: ["日", "一", "二", "三", "四", "五", "六"]
    },
    board: {
      loadFailed: "用量读取失败",
      heroKicker: "真实消耗 Tokens",
      allTimeTotal: "全部累计",
      sinceDay: (day) => `${day} 至今`,
      noLocalRecords: "暂无本地记录",
      freshInput: "新输入",
      output: "输出",
      totalCost: "总成本",
      unpriced: "未定价",
      cacheRead: "缓存命中",
      cacheHitRate: "缓存命中率",
      pastYear: "近一年",
      hourlyUsage: "每小时用量",
      dailyUsage: "每日用量",
      modelUsage: "模型用量",
      hourlyByModel: "各模型每小时用量",
      dailyByModel: "各模型每日用量",
      heatmapLegendTitle: "青蓝色按当前视图有用量日期的四分位分级",
      heatmapLegendAria: "每日用量分级，0 表示无用量，青蓝色由浅到深表示低到高",
      heatmapLow: "低",
      heatmapHigh: "高",
      heatmapMonthNameMap: "ZH",
      noUsage: "无用量",
      moreModels: (count) => `+ 其余 ${count} 个模型`,
      noModelUsageInPeriod: "当前时间段暂无模型用量",
      toggleModelLinesAria: "切换模型折线显隐",
      collapse: "收起",
      expandAllCount: (count) => `展开全部 (${count})`,
      expandAllTotal: (count) => `展开全部（共 ${count} 个）`,
      sourceReadFailed: (name) => `${name} 本地记录读取失败`,
      sourceMissingDir: (name) => `未检测到 ${name} 的本地记录目录`,
      sourceArchivedNotice: (name) => `${name} 原日志目录不存在，当前展示本地归档历史`,
      partialSourceFailed: (detail) => `部分来源读取失败：${detail}`,
      listJoiner: "、",
      parenWrap: (text) => `（${text}）`
    },
    quota: {
      syncingAll: "正在同步 Codex 与 Antigravity 配额…",
      syncingOne: (name) => `正在同步 ${name} 配额…`,
      lastUpdatedWithAuto: (time) => `最近更新 ${time} · 每 5 分钟自动刷新`,
      autoRefreshHint: "Codex · Antigravity · 每 5 分钟自动刷新",
      forceRefreshTitle: "强制刷新所有账户实时配额",
      refreshing: "刷新中…",
      refreshNow: "立即刷新",
      queryFailedRetry: (name) => `${name} 配额查询失败，请稍后重试`,
      liveRefreshFailedCached: "实时刷新失败，当前展示上次缓存",
      codexLoadingHint: "正在通过 Codex 本地服务查询实时配额…",
      codexMissingHint: "未检测到 Codex 客户端或本地会话记录",
      agyLoadingHint: "正在通过 agy CLI 查询实时配额（首次冷启动约需 15 秒）…",
      agyMissingHint: "未检测到 agy CLI，安装并登录 Antigravity CLI 后可查看实时配额",
      todayAt: (hm) => `今天 ${hm}`,
      tomorrowAt: (hm) => `明天 ${hm}`,
      yesterdayAt: (hm) => `昨天 ${hm}`,
      resettingSoon: "即将重置",
      countdownDaysHours: (days, hours) => `${days} 天 ${hours} 小时后`,
      countdownDays: (days) => `${days} 天后`,
      countdownHoursMins: (hours, minutes) => `${hours} 小时 ${minutes} 分后`,
      countdownHours: (hours) => `${hours} 小时后`,
      countdownMins: (minutes) => `${minutes} 分钟后`,
      fullQuota: "满额可用",
      noResetTime: "暂无重置时间",
      resetPassed: (clock) => `${clock} · 已过重置时间`,
      refreshingSoon: (clock) => `${clock} · 即将刷新`,
      resetsAtCountdown: (clock, countdown) => `${clock} 重置 · ${countdown}`,
      originSnapshotAt: (clock) => `本地快照 · ${clock}`,
      originSnapshot: "本地快照",
      originCached: "实时缓存",
      originLive: "实时",
      querying: "查询中",
      updatedAt: (clock) => `更新于 ${clock}`,
      refreshSourceTitle: (name) => `刷新 ${name} 配额`,
      recheck: "重新检测",
      retryQuery: "重新查询",
      resetDone: "已重置",
      remainingSuffix: "剩余",
      bucketTooltip: (remaining, used) => `剩余 ${remaining}% · 已用 ${used}%`,
      lastUsed: (pct) => `上次已用 ${pct}`,
      usedPct: (pct) => `已用 ${pct}`,
      extraUnlimited: "额外额度：无限制",
      extraCredits: (balance) => `额外 Credits：${balance}`,
      extraResetCredits: (count) => `可用重置券：${count}`
    }
  },
  en: {
    viewSwitcherAria: "Switch main view",
    sourceSwitcherAria: "Filter by source",
    sourceAllLabel: "All",
    views: {
      stats: {
        label: "Usage",
        subtitle: "Token usage across local tools and models"
      },
      quota: {
        label: "Quota",
        subtitle: "Live account quotas and reset windows"
      }
    },
    window: {
      minimize: "Minimize",
      close: "Close",
      switchToLight: "Switch to Light Glass",
      switchToDark: "Switch to Dark Glass",
      languageMenuAria: "Switch display language",
      languageHeading: "Language"
    },
    toolbar: {
      selectModel: "Select model",
      allModels: "All models",
      noModelsForSource: "No models recorded for this source",
      refreshNowTitle: "Refresh now",
      refreshNowAria: "Refresh now",
      refreshManualShort: "Manual",
      refreshAutoSettings: "Auto-refresh interval",
      refreshHeading: "Auto-refresh",
      refreshManualOnly: "Manual only",
      refreshEverySeconds: (seconds) => `Every ${seconds}s`,
      selectDateRange: "Select date range",
      selectDateRangeDialog: "Select statistics date range",
      datePresets: {
        all: "All",
        today: "Today",
        "7d": "Last 7d",
        "14d": "Last 14d",
        "30d": "Last 30d"
      },
      dateToday: "Today",
      dateStart: "Start",
      dateEnd: "End",
      dateTo: "to",
      dateFollowToday: "Keep end date synced to today",
      dateLocalBounds: (start, end) => `Local records: ${start} – ${end}`,
      dateSelectEndHint: (start) => `${start} · Select end date`,
      dateSummarySingle: (start) => `${start} · 1 day`,
      dateSummaryRange: (start, end, days) => `${start} – ${end} · ${days} days`,
      cancel: "Cancel",
      confirm: "Apply",
      prevMonth: "Previous month",
      nextMonth: "Next month",
      calendarMonthTitle: (year, monthIndex) => `${EN_MONTHS_SHORT[monthIndex]} ${year}`,
      weekdaysShort: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    },
    board: {
      loadFailed: "Failed to load usage data",
      heroKicker: "Actual Tokens",
      allTimeTotal: "All-Time Total",
      sinceDay: (day) => `Since ${day}`,
      noLocalRecords: "No local records",
      freshInput: "Fresh Input",
      output: "Output",
      totalCost: "Est. Cost",
      unpriced: "Unpriced",
      cacheRead: "Cache Read",
      cacheHitRate: "Cache Hit Rate",
      pastYear: "Past Year",
      hourlyUsage: "Hourly Usage",
      dailyUsage: "Daily Usage",
      modelUsage: "Model Usage",
      hourlyByModel: "Hourly Usage by Model",
      dailyByModel: "Daily Usage by Model",
      heatmapLegendTitle: "Teal intensity represents quartiles across active days",
      heatmapLegendAria: "Daily usage scale, 0 means no usage, light to dark means less to more",
      heatmapLow: "Less",
      heatmapHigh: "More",
      heatmapMonthNameMap: "EN",
      noUsage: "No usage",
      moreModels: (count) => `+ ${count} more`,
      noModelUsageInPeriod: "No model usage in this period",
      toggleModelLinesAria: "Toggle model trend lines",
      collapse: "Collapse",
      expandAllCount: (count) => `Show all (${count})`,
      expandAllTotal: (count) => `Show all (${count})`,
      sourceReadFailed: (name) => `Failed to read local records for ${name}`,
      sourceMissingDir: (name) => `No local record directory found for ${name}`,
      sourceArchivedNotice: (name) =>
        `${name} log directory is unavailable; showing archived local history`,
      partialSourceFailed: (detail) => `Some sources failed to load: ${detail}`,
      listJoiner: ", ",
      parenWrap: (text) => ` (${text})`
    },
    quota: {
      syncingAll: "Syncing Codex & Antigravity quotas…",
      syncingOne: (name) => `Syncing ${name} quota…`,
      lastUpdatedWithAuto: (time) => `Updated ${time} · Auto-refresh every 5m`,
      autoRefreshHint: "Codex · Antigravity · Auto-refresh every 5m",
      forceRefreshTitle: "Force refresh all live account quotas",
      refreshing: "Refreshing…",
      refreshNow: "Refresh",
      queryFailedRetry: (name) => `Failed to query ${name} quota. Please retry later.`,
      liveRefreshFailedCached: "Live refresh failed; showing last cached result",
      codexLoadingHint: "Querying live quota via local Codex service…",
      codexMissingHint: "Codex client or local session records not detected",
      agyLoadingHint: "Querying live quota via agy CLI (cold start takes ~15s)…",
      agyMissingHint: "agy CLI not detected. Install and sign in to view live quotas.",
      todayAt: (hm) => `Today ${hm}`,
      tomorrowAt: (hm) => `Tomorrow ${hm}`,
      yesterdayAt: (hm) => `Yesterday ${hm}`,
      resettingSoon: "Resetting soon",
      countdownDaysHours: (days, hours) => `in ${days}d ${hours}h`,
      countdownDays: (days) => `in ${days}d`,
      countdownHoursMins: (hours, minutes) => `in ${hours}h ${minutes}m`,
      countdownHours: (hours) => `in ${hours}h`,
      countdownMins: (minutes) => `in ${minutes}m`,
      fullQuota: "Full quota",
      noResetTime: "No reset time",
      resetPassed: (clock) => `${clock} · Reset passed`,
      refreshingSoon: (clock) => `${clock} · Refreshing soon`,
      resetsAtCountdown: (clock, countdown) => `Resets ${clock} · ${countdown}`,
      originSnapshotAt: (clock) => `Snapshot · ${clock}`,
      originSnapshot: "Snapshot",
      originCached: "Cached",
      originLive: "Live",
      querying: "Syncing",
      updatedAt: (clock) => `Updated ${clock}`,
      refreshSourceTitle: (name) => `Refresh ${name} quota`,
      recheck: "Re-check",
      retryQuery: "Retry",
      resetDone: "Reset",
      remainingSuffix: "left",
      bucketTooltip: (remaining, used) => `${remaining}% left · ${used}% used`,
      lastUsed: (pct) => `Last used ${pct}`,
      usedPct: (pct) => `Used ${pct}`,
      extraUnlimited: "Extra credits: Unlimited",
      extraCredits: (balance) => `Extra credits: ${balance}`,
      extraResetCredits: (count) => `Reset credits: ${count}`
    }
  }
};

export function t(locale: Locale = currentLocale): TranslationCatalog {
  return CATALOGS[locale];
}

export function localizeQuotaWindowLabel(
  bucket: { label: string; window: "5h" | "weekly" | "other"; windowMinutes?: number | null },
  locale: Locale = currentLocale
): string {
  const mins = bucket.windowMinutes;
  if (typeof mins === "number" && Number.isFinite(mins) && mins > 0) {
    if (mins === 300) return locale === "en" ? "5-Hour Window" : "5 小时窗口";
    if (mins === 10_080) return locale === "en" ? "7-Day Window" : "7 天周窗口";
    if (mins >= 1440 && mins % 1440 === 0) {
      const days = mins / 1440;
      return locale === "en" ? `${days}-Day Window` : `${days} 天窗口`;
    }
    if (mins >= 60 && mins % 60 === 0) {
      const hours = mins / 60;
      return locale === "en" ? `${hours}-Hour Window` : `${hours} 小时窗口`;
    }
    return locale === "en" ? `${mins}-Min Window` : `${mins} 分钟窗口`;
  }

  const raw = bucket.label.trim();
  if (raw === "短周期窗口" || raw === "Short Window") {
    return locale === "en" ? "Short Window" : "短周期窗口";
  }
  if (raw === "长周期窗口" || raw === "Long Window") {
    return locale === "en" ? "Long Window" : "长周期窗口";
  }
  if (raw === "7 天周窗口" || raw === "7-Day Window") {
    return locale === "en" ? "7-Day Window" : "7 天周窗口";
  }
  if (bucket.window === "5h") return locale === "en" ? "5-Hour Window" : "5 小时窗口";
  if (bucket.window === "weekly") return locale === "en" ? "Weekly Window" : "每周窗口";
  if (!raw || raw === "配额窗口" || raw === "Quota Window") {
    return locale === "en" ? "Quota Window" : "配额窗口";
  }
  return raw;
}

export function localizeQuotaGroupName(name: string, locale: Locale = currentLocale): string {
  const trimmed = name.trim();
  if (trimmed === "Codex 配额" || trimmed === "Codex Quota") {
    return locale === "en" ? "Codex Quota" : "Codex 配额";
  }
  if (trimmed === "模型组" || trimmed === "Model Group") {
    return locale === "en" ? "Model Group" : "模型组";
  }
  return trimmed;
}

const EXACT_BACKEND_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["Zcode 本地数据库读取失败", "Failed to read local Zcode database"],
  [
    "当前 Node.js 版本不支持 node:sqlite（需 >= 22.5）",
    "Current Node.js version does not support node:sqlite (requires >= 22.5)"
  ],
  ["Antigravity CLI 返回格式异常", "Unexpected response format from Antigravity CLI"],
  [
    "Antigravity CLI 未登录或登录已过期，请先运行 agy login",
    "Antigravity CLI is not signed in or session expired. Run `agy login` first."
  ],
  [
    "Antigravity CLI 未登录或会话已过期，请先运行 agy login",
    "Antigravity CLI is not signed in or session expired. Run `agy login` first."
  ],
  ["Antigravity 配额查询失败", "Failed to query Antigravity quota"],
  [
    "当前 Antigravity 账号未返回可展示的分段配额",
    "Current Antigravity account returned no displayable quota buckets"
  ],
  [
    "Antigravity 配额查询超时，请检查网络或代理设置",
    "Antigravity quota query timed out. Check your network or proxy settings."
  ],
  [
    "Antigravity 配额查询失败，请确认网络和登录状态",
    "Antigravity quota query failed. Check your network and sign-in status."
  ],
  ["Antigravity CLI 未返回数据", "Antigravity CLI returned no data"],
  ["未检测到 agy CLI", "agy CLI not detected"],
  [
    "未检测到 agy CLI，安装并登录 Antigravity CLI 后可查看实时配额",
    "agy CLI not detected. Install and sign in to view live quotas."
  ],
  ["无法向 Codex 发送初始化请求", "Failed to send initialization request to Codex"],
  ["Codex 服务未返回配额信息", "Codex service returned no quota data"],
  ["Codex 初始化失败", "Failed to initialize Codex"],
  ["Codex 通信通道已断开", "Codex communication channel closed unexpectedly"],
  ["Codex 配额读取失败", "Failed to read Codex quota"],
  ["Codex 实时配额查询超时", "Codex live quota query timed out"],
  ["未检测到 Codex 可执行程序", "Codex executable not detected"],
  ["当前 Codex 账号未返回订阅配额", "Current Codex account returned no subscription quota"],
  ["Codex 实时配额查询失败", "Codex live quota query failed"],
  [
    "当前为 API Key 按量模式，无 5 小时 / 周订阅配额窗口",
    "API Key pay-as-you-go mode has no 5-hour or weekly subscription quota windows"
  ],
  ["Codex 当前尚未登录 ChatGPT 账号", "Codex is not signed in to a ChatGPT account"],
  [
    "Codex 尚未登录 ChatGPT 账号，登录后可查看实时配额",
    "Codex is not signed in to ChatGPT. Sign in to view live quotas."
  ],
  ["未读取到 Codex 账户配额", "Unable to read Codex account quota"],
  ["未检测到 Codex 客户端或本地记录", "Codex client or local records not detected"],
  ["实时刷新失败，当前展示上次缓存", "Live refresh failed; showing last cached result"]
];

const ZH_TO_EN_MAP = new Map<string, string>(EXACT_BACKEND_PAIRS);
const EN_TO_ZH_MAP = new Map<string, string>(
  EXACT_BACKEND_PAIRS.map(([zh, en]) => [en, zh])
);

function translateCoreBackendMessage(raw: string, locale: Locale): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  if (locale === "en") {
    const exact = ZH_TO_EN_MAP.get(trimmed);
    if (exact) return exact;

    const startErr = trimmed.match(/^无法启动 Codex 服务：(.+)$/);
    if (startErr) return `Failed to start Codex service: ${startErr[1]}`;

    const procErr = trimmed.match(/^Codex 进程异常：(.+)$/);
    if (procErr) return `Codex process error: ${procErr[1]}`;

    const exitErr = trimmed.match(/^Codex 配额查询失败（退出码 (.+)）$/);
    if (exitErr) return `Codex quota query failed (exit code ${exitErr[1]})`;

    const retryErr = trimmed.match(/^(.+) 配额查询失败，请稍后重试$/);
    if (retryErr) return `Failed to query ${retryErr[1]} quota. Please retry later.`;

    return trimmed;
  }

  const exact = EN_TO_ZH_MAP.get(trimmed);
  if (exact) return exact;

  const startErr = trimmed.match(/^Failed to start Codex service:\s*(.+)$/);
  if (startErr) return `无法启动 Codex 服务：${startErr[1]}`;

  const procErr = trimmed.match(/^Codex process error:\s*(.+)$/);
  if (procErr) return `Codex 进程异常：${procErr[1]}`;

  const exitErr = trimmed.match(/^Codex quota query failed \(exit code (.+)\)$/);
  if (exitErr) return `Codex 配额查询失败（退出码 ${exitErr[1]}）`;

  const retryErr = trimmed.match(/^Failed to query (.+) quota\. Please retry later\.$/);
  if (retryErr) return `${retryErr[1]} 配额查询失败，请稍后重试`;

  return trimmed;
}

export function localizeBackendMessage(
  message: string | null | undefined,
  locale: Locale = currentLocale
): string | null {
  if (!message) return null;
  const trimmed = message.trim();
  if (!trimmed) return null;

  const cachedZhSuffix = "，当前展示上次缓存";
  const cachedEnSuffix = " (showing last cached result)";
  if (trimmed.endsWith(cachedZhSuffix)) {
    const base = translateCoreBackendMessage(
      trimmed.slice(0, -cachedZhSuffix.length),
      locale
    );
    return locale === "en" ? `${base}${cachedEnSuffix}` : `${base}${cachedZhSuffix}`;
  }
  if (trimmed.endsWith(cachedEnSuffix)) {
    const base = translateCoreBackendMessage(
      trimmed.slice(0, -cachedEnSuffix.length),
      locale
    );
    return locale === "en" ? `${base}${cachedEnSuffix}` : `${base}${cachedZhSuffix}`;
  }

  const snapZhSuffix = "，已回退本地会话快照";
  const snapEnSuffix = " (fell back to local session snapshot)";
  if (trimmed.endsWith(snapZhSuffix)) {
    const base = translateCoreBackendMessage(
      trimmed.slice(0, -snapZhSuffix.length),
      locale
    );
    return locale === "en" ? `${base}${snapEnSuffix}` : `${base}${snapZhSuffix}`;
  }
  if (trimmed.endsWith(snapEnSuffix)) {
    const base = translateCoreBackendMessage(
      trimmed.slice(0, -snapEnSuffix.length),
      locale
    );
    return locale === "en" ? `${base}${snapEnSuffix}` : `${base}${snapZhSuffix}`;
  }

  return translateCoreBackendMessage(trimmed, locale);
}
