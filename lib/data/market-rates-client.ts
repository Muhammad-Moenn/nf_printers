import { apiFetch } from "@/lib/api/client";
import { apiEndpoints } from "@/lib/api/endpoints";

export type MarketRateReviewDecision =
  | "VERIFY_INTERNAL_RATE"
  | "ACCEPT_AS_BENCHMARK"
  | "REJECT"
  | "REQUEST_REVERIFICATION";

export type MarketRateItem = {
  id: string;
  sourceType: "INTERNAL_SUPPLIER" | "EXTERNAL_BENCHMARK";
  sourceName: string;
  sourceUrl: string | null;
  category: string;
  item: string;
  specifications: unknown;
  country: string;
  city: string;
  amount: string;
  currency: string;
  sourceUnit: string;
  normalizedAmount: string | null;
  normalizedUnit: string | null;
  normalizationMethod: string;
  locationMatch: string;
  locationNote: string | null;
  evidence: string | null;
  confidence: string | null;
  verificationStatus: string;
  researchedAt: string;
  expiresAt: string | null;
  createdAt: string;
  expired: boolean;
  reviewEvents: Array<{
    decision: string;
    notes: string | null;
    createdAt: string;
    reviewer: { firstName: string | null; lastName: string | null };
  }>;
};

export type MarketRateResearchRunItem = {
  id: string;
  country: string;
  city: string;
  serviceKey: string;
  searchedCategories: string[];
  missingCategories: string[];
  foundRateCount: number;
  searchedAt: string;
};
export type MarketRatesPage = {
  items: MarketRateItem[];
  page: number;
  pageSize: number;
  total: number;
  missingRuns: MarketRateResearchRunItem[];
};

export function getMarketRates(filters: { page: number; status?: string; sourceType?: string; location?: string }, signal?: AbortSignal) {
  const query = new URLSearchParams({ page: String(filters.page) });
  if (filters.status) query.set("status", filters.status);
  if (filters.sourceType) query.set("sourceType", filters.sourceType);
  if (filters.location) query.set("location", filters.location);
  return apiFetch<MarketRatesPage>(`${apiEndpoints.adminMarketRates.list}?${query.toString()}`, { method: "GET", signal });
}

export function createInternalMarketRate(input: Record<string, unknown>) {
  return apiFetch<{ id: string; verificationStatus: string }>(apiEndpoints.adminMarketRates.list, { method: "POST", body: input });
}

export function reviewMarketRate(id: string, decision: MarketRateReviewDecision) {
  return apiFetch<{ success: true; status: string }>(apiEndpoints.adminMarketRates.item(id), {
    method: "PATCH", body: { decision },
  });
}
