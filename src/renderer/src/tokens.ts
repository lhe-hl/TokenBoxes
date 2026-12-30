import { getLocale, type Locale } from "./i18n";

export interface TokenCounts {
  freshInput: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  requests?: number;
  hours?: Record<string, TokenCounts>;
}

export interface ModelUsage {
  id: string;
  counts: TokenCounts;
}

export interface ProductUsage {
  id: string;
  name: string;
  status: "ready" | "missing" | "error";
  models: ModelUsage[];
}

export interface ModelPrice {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion: number;
  cacheWritePerMillion: number;
}

export interface UsageReport {
  rangeStart: string;
  rangeEnd: string;
  pricing?: Record<string, ModelPrice>;
  products: Array<{
    id: string;
    name: string;
    status: ProductUsage["status"];
    sourcePresent?: boolean;
    errorMessage?: string;
    days: Record<string, ModelUsage[]>;
  }>;
}

function mergeHours(
  left: TokenCounts["hours"],
  right: TokenCounts["hours"]
): TokenCounts["hours"] {
  if (!left && !right) return undefined;
  const hours: Record<string, TokenCounts> = {};
  for (const key of new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})])) {
    const first = left?.[key];
    const second = right?.[key];
    hours[key] = {
      freshInput: (first?.freshInput ?? 0) + (second?.freshInput ?? 0),
      cacheRead: (first?.cacheRead ?? 0) + (second?.cacheRead ?? 0),
      cacheWrite: (first?.cacheWrite ?? 0) + (second?.cacheWrite ?? 0),
      output: (first?.output ?? 0) + (second?.output ?? 0),
      requests: (first?.requests ?? 0) + (second?.requests ?? 0)
    };
  }
  return hours;
}

export function addCounts(left: TokenCounts, right: TokenCounts): TokenCounts {
  const hours = mergeHours(left.hours, right.hours);
  return {
    freshInput: left.freshInput + right.freshInput,
    cacheRead: left.cacheRead + right.cacheRead,
    cacheWrite: left.cacheWrite + right.cacheWrite,
    output: left.output + right.output,
    requests: (left.requests ?? 0) + (right.requests ?? 0),
    ...(hours ? { hours } : {})
  };
}

export function sumModels(lists: ModelUsage[][]): ModelUsage[] {
  const totals = new Map<string, TokenCounts>();
  for (const list of lists) {
    for (const model of list) {
      totals.set(model.id, addCounts(totals.get(model.id) ?? emptyCounts(), model.counts));
    }
  }
  return [...totals.entries()].map(([id, counts]) => ({ id, counts }));
}

export function productCounts(product: ProductUsage): TokenCounts {
  return product.models
    .map((model) => model.counts)
    .reduce(addCounts, emptyCounts());
}

export function totalTokens(counts: TokenCounts): number {
  return counts.freshInput + counts.cacheRead + counts.cacheWrite + counts.output;
}

export function hitRate(counts: TokenCounts): number | null {
  const prompt = counts.freshInput + counts.cacheRead + counts.cacheWrite;
  if (prompt === 0) return null;
  return counts.cacheRead / prompt;
}

export function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${trim(value / 1_000_000)}M`;
  if (value >= 1_000) return `${trim(value / 1_000)}K`;
  return String(value);
}

export function formatHitRate(rate: number | null): string {
  if (rate === null) return "—";
  return `${Math.round(rate * 100)}%`;
}

export function emptyCounts(): TokenCounts {
  return { freshInput: 0, cacheRead: 0, cacheWrite: 0, output: 0, requests: 0 };
}

export function formatExact(value: number, locale: Locale = getLocale()): string {
  return new Intl.NumberFormat(locale === "en" ? "en-US" : "zh-CN").format(value);
}

import { canonicalModelId } from "../../../scripts/pricing-rules.mjs";

export { canonicalModelId, findModelPrice, modelCost, normalizeModelId } from "../../../scripts/pricing-rules.mjs";

export function normalizeReportModels(report: UsageReport): UsageReport {
  return {
    ...report,
    products: report.products.map((product) => {
      const days: Record<string, ModelUsage[]> = {};
      for (const [day, list] of Object.entries(product.days)) {
        days[day] = sumModels([
          list.map((model) => ({
            id: canonicalModelId(model.id, report.pricing),
            counts: model.counts
          }))
        ]);
      }
      return { ...product, days };
    })
  };
}

export function formatUsd(value: number): string {
  const digits = value >= 100 ? 0 : 2;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(value);
}

function trimFixed(value: number, digits: number): string {
  return value.toFixed(digits).replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
}

export function formatWan(value: number, locale: Locale = getLocale()): string {
  if (locale === "en") {
    if (value < 1_000) return formatExact(value, "en");
    if (value < 1_000_000) {
      return `${trimFixed(value / 1_000, value >= 100_000 ? 1 : 2)}K`;
    }
    if (value < 1_000_000_000) return `${trimFixed(value / 1_000_000, 2)}M`;
    return `${trimFixed(value / 1_000_000_000, 2)}B`;
  }
  if (value < 10_000) return formatExact(value, "zh-CN");
  if (value < 100_000_000) return `${(value / 10_000).toFixed(2)} 万`;
  return `${(value / 100_000_000).toFixed(2)} 亿`;
}

export const formatCompactNumber = formatWan;

function trim(value: number): string {
  const digits = value >= 10 ? 0 : 1;
  return value.toFixed(digits).replace(/\.0$/, "");
}
