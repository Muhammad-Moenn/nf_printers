import { apiFetch } from "@/lib/api/client";
import { apiEndpoints } from "@/lib/api/endpoints";
import type {
  RequirementAnalysisRequest,
  RequirementAnalysisResponse,
} from "@/lib/ai/requirements/schema";

export function analyzePrintingRequirement(
  input: RequirementAnalysisRequest,
  signal?: AbortSignal,
) {
  return apiFetch<RequirementAnalysisResponse>(
    input.mode === "start"
      ? apiEndpoints.ai.analyzePrintingRequirement
      : apiEndpoints.ai.clarifyPrintingRequirement,
    {
      method: "POST",
      body: input,
      signal,
      timeout: 60_000,
    },
  );
}

export function getPrintingRequirementAnalysis(id: string, signal?: AbortSignal) {
  return apiFetch<RequirementAnalysisResponse>(
    apiEndpoints.ai.printingRequirementAnalysis(id),
    { method: "GET", signal },
  );
}

export function researchLocalMarketRates(analysisId: string) {
  return apiFetch<{ count: number }>(apiEndpoints.ai.marketResearch, {
    method: "POST",
    body: { analysisId },
    timeout: 60_000,
  });
}
