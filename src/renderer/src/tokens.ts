export interface TokenCounts {
  freshInput: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  requests?: number;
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

export interface UsageReport {
  rangeStart: string;
  rangeEnd: string;
  products: Array<{
    id: string;
    name: string;
    status: ProductUsage["status"];
    sourcePresent?: boolean;
    errorMessage?: string;
    days: Record<string, ModelUsage[]>;
  }>;
}

export function addCounts(left: TokenCounts, right: TokenCounts): TokenCounts {
  return {
    freshInput: left.freshInput + right.freshInput,
    cacheRead: left.cacheRead + right.cacheRead,
    cacheWrite: left.cacheWrite + right.cacheWrite,
    output: left.output + right.output,
    requests: (left.requests ?? 0) + (right.requests ?? 0)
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

export function formatWan(value: number): string {
  if (value < 10_000) return formatExact(value);
  if (value < 100_000_000) return `${(value / 10_000).toFixed(2)} 万`;
  return `${(value / 100_000_000).toFixed(2)} 亿`;
}

function trim(value: number): string {
  const digits = value >= 10 ? 0 : 1;
  return value.toFixed(digits).replace(/\.0$/, "");
}
