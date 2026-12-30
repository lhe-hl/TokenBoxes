import { getLocale, t, type Locale } from "./i18n";
import { formatExact, totalTokens, type ModelUsage } from "./tokens";

export const DEFAULT_VISIBLE_LEGEND = 6;
export const DEFAULT_VISIBLE_SHARE_MODELS = 5;

const LIGHT_PALETTE = [
  "#1677ff",
  "#1f9d4c",
  "#9b6ef3",
  "#e53945",
  "#eb7d16",
  "#12a4a4",
  "#e04f96",
  "#4f46e5",
  "#65a30d",
  "#0284c7",
  "#d97706",
  "#c026d3"
] as const;

const DARK_PALETTE = [
  "#3b82f6",
  "#34d399",
  "#a78bfa",
  "#f87171",
  "#fb923c",
  "#2dd4bf",
  "#f472b6",
  "#818cf8",
  "#a3e635",
  "#38bdf8",
  "#fbbf24",
  "#e879f9"
] as const;

export interface ModelTrendSeries {
  id: string;
  color: string;
  values: number[];
  total: number;
}

export interface ModelTrendSpec {
  kind: "model-line";
  title: string;
  labels: string[];
  series: ModelTrendSeries[];
}

export interface ModelShareItem {
  id: string;
  color: string;
  tokens: number;
  share: number;
  shareLabel: string;
  tokensLabel: string;
}

export interface ModelShareSpec {
  kind: "model-pie";
  title: string;
  total: number;
  totalLabel: string;
  items: ModelShareItem[];
}

export interface ModelChartsBundle {
  trend: ModelTrendSpec | null;
  share: ModelShareSpec;
}

export interface BuildModelChartsInput {
  preset: string;
  start: string;
  end: string;
  activeDays: string[];
  calendarDays: string[];
  labelDay: (day: string) => string;
  getModelsForDays: (days: string[]) => ModelUsage[];
  dark: boolean;
  locale?: Locale;
}

export function getModelColor(index: number, dark: boolean): string {
  const palette = dark ? DARK_PALETTE : LIGHT_PALETTE;
  if (index >= 0 && index < palette.length) return palette[index];
  const hue = Math.round((index * 137.508) % 360);
  const saturation = dark ? 74 : 68;
  const lightness = dark ? 64 : 46;
  return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
}

export function formatSharePercent(share: number): string {
  const pct = share * 100;
  if (!Number.isFinite(pct) || pct <= 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  if (pct < 10) return `${pct.toFixed(1).replace(/\.0$/, "")}%`;
  return `${Math.round(pct)}%`;
}

export function formatCompactTokens(value: number, locale: Locale = getLocale()): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (locale === "en") {
    if (value < 1_000) return formatExact(value, "en");
    if (value < 1_000_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
    if (value < 1_000_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
    return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
  }
  if (value < 10_000) return formatExact(value, "zh-CN");
  if (value < 100_000_000) return `${(value / 10_000).toFixed(1).replace(/\.0$/, "")}万`;
  return `${(value / 100_000_000).toFixed(1).replace(/\.0$/, "")}亿`;
}

export function buildModelChartsData(input: BuildModelChartsInput): ModelChartsBundle {
  const locale = input.locale ?? getLocale();
  const catalog = t(locale);
  const periodModels = input.getModelsForDays(input.activeDays);
  const ranked = periodModels
    .map((model) => ({ model, tokens: totalTokens(model.counts) }))
    .filter((entry) => entry.tokens > 0)
    .sort((left, right) => {
      if (right.tokens !== left.tokens) return right.tokens - left.tokens;
      return left.model.id.localeCompare(right.model.id);
    });

  const total = ranked.reduce((sum, entry) => sum + entry.tokens, 0);

  const items: ModelShareItem[] = ranked.map((entry, index) => {
    const color = getModelColor(index, input.dark);
    const share = total > 0 ? entry.tokens / total : 0;
    return {
      id: entry.model.id,
      color,
      tokens: entry.tokens,
      share,
      shareLabel: formatSharePercent(share),
      tokensLabel: `${formatCompactTokens(entry.tokens, locale)} tokens`
    };
  });

  const share: ModelShareSpec = {
    kind: "model-pie",
    title: catalog.board.modelUsage,
    total,
    totalLabel: formatCompactTokens(total, locale),
    items
  };

  if (input.preset === "all") {
    return { trend: null, share };
  }

  if (input.start === input.end) {
    const labels = Array.from({ length: 24 }, (_, hour) => String(hour));
    const series: ModelTrendSeries[] = ranked.map((entry, index) => {
      const hours = entry.model.counts.hours;
      const values = Array.from({ length: 24 }, (_, hour) => {
        const bucket = hours?.[String(hour)];
        return bucket ? totalTokens(bucket) : 0;
      });
      return {
        id: entry.model.id,
        color: getModelColor(index, input.dark),
        values,
        total: entry.tokens
      };
    });

    return {
      trend: {
        kind: "model-line",
        title: catalog.board.hourlyByModel,
        labels,
        series
      },
      share
    };
  }

  const dailyMaps = input.calendarDays.map((day) => {
    const map = new Map<string, number>();
    for (const model of input.getModelsForDays([day])) {
      map.set(model.id, totalTokens(model.counts));
    }
    return map;
  });

  const series: ModelTrendSeries[] = ranked.map((entry, index) => ({
    id: entry.model.id,
    color: getModelColor(index, input.dark),
    values: dailyMaps.map((dayMap) => dayMap.get(entry.model.id) ?? 0),
    total: entry.tokens
  }));

  return {
    trend: {
      kind: "model-line",
      title: catalog.board.dailyByModel,
      labels: input.calendarDays.map(input.labelDay),
      series
    },
    share
  };
}
