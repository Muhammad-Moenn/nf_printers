"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { estimateValidatedPricing, type PricingPrediction } from "@/lib/data/pricing";
import { queryKeys } from "@/lib/query/query-keys";

const PRICING_STALE_TIME = 5 * 60_000;

export function pricingSignature(draft: Record<string, unknown>) {
  return typeof draft.analysisId === "string" ? draft.analysisId : "idle";
}

export function usePricingEstimate(
  draft: Record<string, unknown>,
  options?: { enabled?: boolean }
) {
  const analysisId = typeof draft.analysisId === "string" && draft.analysisId.length > 0
    ? draft.analysisId
    : null;
  const enabled = (options?.enabled ?? true) && analysisId !== null;
  const signature = enabled ? pricingSignature(draft) : "idle";

  return useQuery<PricingPrediction>({
    queryKey: queryKeys.pricing.estimate(signature),
    queryFn: ({ signal }) => analysisId
      ? estimateValidatedPricing(analysisId, signal)
      : Promise.reject(new Error("Analyze the requirements before requesting an estimate.")),
    enabled,
    staleTime: PRICING_STALE_TIME,
    placeholderData: keepPreviousData,
    retry: false,
  });
}
