import { apiClient } from "@/lib/api/client";
import { apiEndpoints } from "@/lib/api/endpoints";
import { formatPriceRange } from "@/lib/format-price";
import type { RequirementPricingResult } from "@/lib/pricing/pricing-engine";

export type PricingPrediction = Partial<RequirementPricingResult> & {
  formattedAmount: string | null;
  formattedRange: string | null;
  predictedAmount: number | null;
};

export function estimateValidatedPricing(analysisId: string, signal?: AbortSignal) {
  return apiClient<RequirementPricingResult & { formattedAmount: string | null; formattedRange: string | null; predictedAmount: number | null }>(apiEndpoints.pricing.estimate, {
    method: "POST",
    body: { analysisId },
    signal,
    timeout: 90_000,
  }).then((result) => ({
    ...result,
    predictedAmount: result.amount,
    formattedAmount: result.amount === null || !result.currency
      ? null
      : new Intl.NumberFormat(undefined, { style: "currency", currency: result.currency }).format(result.amount),
    formattedRange: formatPriceRange(result.lowAmount, result.highAmount, result.currency),
  }));
}
