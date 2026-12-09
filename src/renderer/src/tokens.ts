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

export function formatExact(value: number): string {
  return new Intl.NumberFormat("zh-CN").format(value);
}

const PRICE_SUFFIXES = ["-thinking", "-tiered", "-fast", "-low", "-medium", "-high", "-xhigh", "-max", "-minimal", "-none"];

export function normalizeModelId(modelId: string): string {
  const afterSlash = modelId.slice(modelId.lastIndexOf("/") + 1);
  const beforeColon = afterSlash.split(":")[0] ?? "";
  let normalized = beforeColon.trim().replaceAll("@", "-").toLowerCase();
  if (normalized.endsWith("[1m]")) normalized = normalized.slice(0, -"[1m]".length).trim();
  return normalized.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/u, "");
}

export function findModelPrice(modelId: string, pricing: Record<string, ModelPrice> | undefined): ModelPrice | null {
  if (!pricing) return null;
  const normalized = normalizeModelId(modelId);
  const candidates = new Set<string>([normalized, normalized.replaceAll(".", "-")]);
  let current = normalized;
  for (let index = 0; index < 4; index += 1) {
    const suffix = PRICE_SUFFIXES.find((item) => current.endsWith(item));
    if (!suffix) break;
    current = current.slice(0, -suffix.length);
    candidates.add(current);
    candidates.add(current.replaceAll(".", "-"));
  }
  for (const candidate of candidates) {
    const price = pricing[candidate];
    if (price) return price;
  }
  return null;
}

export function modelCost(counts: TokenCounts, price: ModelPrice): number {
  return (
    counts.freshInput * price.inputPerMillion +
    counts.output * price.outputPerMillion +
    counts.cacheRead * price.cacheReadPerMillion +
    counts.cacheWrite * price.cacheWritePerMillion
  ) / 1_000_000;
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

export function formatWan(value: number): string {
  if (value < 10_000) return formatExact(value);
  if (value < 100_000_000) return `${(value / 10_000).toFixed(2)} 万`;
  return `${(value / 100_000_000).toFixed(2)} 亿`;
}

function trim(value: number): string {
  const digits = value >= 10 ? 0 : 1;
  return value.toFixed(digits).replace(/\.0$/, "");
}
