export interface PricingTokenCounts {
  freshInput: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface PricingRate {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion: number;
  cacheWritePerMillion: number;
}

export function normalizeModelId(modelId: string): string;

export function canonicalModelId(
  modelId: string,
  pricing?: Record<string, PricingRate>
): string;

export function findModelPrice(
  modelId: string,
  pricing: Record<string, PricingRate> | undefined
): PricingRate | null;

export function modelCost(counts: PricingTokenCounts, price: PricingRate): number;
