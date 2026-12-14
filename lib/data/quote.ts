import { apiClient } from "@/lib/api/client";
import { apiEndpoints } from "@/lib/api/endpoints";
import { formatPriceRange } from "@/lib/format-price";
import type { RequirementPricingResult } from "@/lib/pricing/pricing-engine";

export type PublicQuoteRequest = {
  serviceKey: string;
  values: Record<string, unknown>;
  additionalNotes: string;
  customFieldKeys: string[];
  locale: "en" | "ur";
};

export type PublicQuoteEstimate = RequirementPricingResult & {
  formattedAmount: string | null;
  formattedRange: string | null;
};

export async function estimatePublicQuote(
  input: PublicQuoteRequest,
  signal?: AbortSignal,
): Promise<PublicQuoteEstimate> {
  const result = await apiClient<RequirementPricingResult>(apiEndpoints.quote.estimate, {
    method: "POST",
    body: input,
    signal,
    timeout: 90_000,
  });

  return {
    ...result,
    formattedAmount:
      result.amount === null || !result.currency
        ? null
        : new Intl.NumberFormat(undefined, {
            style: "currency",
            currency: result.currency,
          }).format(result.amount),
    formattedRange: formatPriceRange(result.lowAmount, result.highAmount, result.currency),
  };
}
