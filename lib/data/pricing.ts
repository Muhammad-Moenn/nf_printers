import { apiClient } from "@/lib/api/client";
import { apiEndpoints } from "@/lib/api/endpoints";
import type { RequirementPricingResult } from "@/lib/pricing/pricing-engine";

export type PricingPrediction = Partial<RequirementPricingResult> & {
  formattedAmount: string | null;
  predictedAmount: number | null;
};

export function predictPricing(
  draft: Record<string, unknown>,
  signal?: AbortSignal
) {
  return apiClient<PricingPrediction>(apiEndpoints.pricing.predict, {
    method: "POST",
    body: draft,
    signal,
  });
}

export function estimateValidatedPricing(analysisId: string, signal?: AbortSignal) {
  return apiClient<RequirementPricingResult & { formattedAmount: string | null; predictedAmount: number | null }>(apiEndpoints.pricing.estimate, {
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
  }));
}
