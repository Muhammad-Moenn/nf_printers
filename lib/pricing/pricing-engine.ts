import "server-only";
import { z } from "zod";

import { GeminiServiceError } from "@/lib/ai/gemini/errors";
import { estimateTotalPrice, type TotalPriceEstimate } from "@/lib/ai/pricing/total-price-estimation";
import { getOwnedRequirementAnalysis } from "@/lib/data/printing-requirement-analyses";
import { isActiveOrderDraftAnalysisStale } from "@/lib/data/order-drafts";
import { requirementAnalysisInputSchema, requirementAnalysisResultSchema } from "@/lib/ai/requirements/schema";

function confirmedFieldValue(input: {
  submission: z.infer<typeof requirementAnalysisInputSchema>;
  result: z.infer<typeof requirementAnalysisResultSchema>;
}, fieldKey: string) {
  const submitted = input.submission.values[fieldKey];
  if (submitted !== undefined) return submitted;
  return input.result.fieldSources[fieldKey] === "customer"
    ? input.result.normalizedValues[fieldKey]
    : undefined;
}

export type RequirementPricingResult = {
  requirementsComplete: boolean;
  status: "CALCULATED" | "NEEDS_REVIEW";
  pricingReady: boolean;
  adminReviewRequired: boolean;
  amount: number | null;
  lowAmount: number | null;
  highAmount: number | null;
  uncertaintyPercent: number | null;
  uncertaintyLevel: "low" | "medium" | "high" | "incomplete";
  uncertaintyDrivers: string[];
  currency: string | null;
  confidence: "low" | "medium" | "high";
  analysisId: string;
  formulaVersion: string;
  retryable?: boolean;
  components: Array<{
    componentKey: string;
    label: string;
    description: string;
    basis: string;
    category?: string;
    origin?: string;
    requirement?: string;
    productionProcess?: string;
    quantity: number | null;
    quantityUnit: string | null;
    specifications?: unknown[];
    dependencies?: string[];
    status: "CALCULATED" | "NEEDS_REVIEW";
    amount: number | null;
    lowAmount: number | null;
    highAmount: number | null;
    currency: string | null;
    calculationMethod?: string;
    formulaKey?: string;
    formulaVersion?: number;
    formulaId?: string;
    formulaSnapshot?: unknown;
    calculationDetails?: { expression: unknown; inputs: Record<string, unknown> };
    marketRateSources: Array<{
      sourceName: string; sourceUrl: string | null; amount: number; currency: string;
      unit: string; verificationStatus: string; locationMatch: string;
      researchedAt: string; confidence: string; specifications: unknown;
    }>;
    formulaSources: Array<{ name: string; url: string; evidence: string }>;
    assumptions: string[];
    uncertainties: string[];
  }>;
  unresolved: Array<{ componentKey: string; reason: string }>;
};

function logPricingAiFailure(stage: string, analysisId: string, error: GeminiServiceError) {
  console.warn("Validated pricing AI step unavailable.", {
    stage,
    analysisId,
    failureKind: error.kind,
    providerStatus: error.cause && typeof error.cause === "object" && "status" in error.cause
      ? (error.cause as { status?: unknown }).status
      : undefined,
  });
}

async function unavailablePricingResult(input: {
  analysisId: string;
  reason: string;
  retryable?: boolean;
}): Promise<RequirementPricingResult> {
  const componentKey = "component_discovery";
  const result: RequirementPricingResult = {
    requirementsComplete: true,
    status: "NEEDS_REVIEW",
    pricingReady: false,
    adminReviewRequired: !input.retryable,
    amount: null,
    lowAmount: null,
    highAmount: null,
    uncertaintyPercent: null,
    uncertaintyLevel: "incomplete",
    uncertaintyDrivers: [input.reason],
    currency: null,
    confidence: "low",
    analysisId: input.analysisId,
    formulaVersion: "ai-itemized-estimate-v1",
    retryable: Boolean(input.retryable),
    components: [{
      componentKey,
      label: "Estimate temporarily unavailable",
      description: input.reason.slice(0, 500),
      basis: "Your confirmed requirements are saved. Retry the estimate to continue.",
      status: "NEEDS_REVIEW",
      amount: null,
      lowAmount: null,
      highAmount: null,
      quantity: null,
      quantityUnit: null,
      currency: null,
      marketRateSources: [],
      formulaSources: [],
      assumptions: [],
      uncertainties: [input.reason],
    }],
    unresolved: [{ componentKey, reason: input.reason }],
  };
  return result;
}

type RequirementSubmission = z.infer<typeof requirementAnalysisInputSchema>;
type RequirementResult = z.infer<typeof requirementAnalysisResultSchema>;

export async function calculatePriceFromRequirementAnalysis(input: {
  analysisId: string;
  submission: RequirementSubmission;
  analysisResult: RequirementResult;
}): Promise<RequirementPricingResult> {
  const { analysisId, submission, analysisResult } = input;
  const requirementsComplete = analysisResult.requirementsComplete ?? analysisResult.readyForNextPhase;
  if (!requirementsComplete) throw new Error("Requirements are not ready for pricing.");

  // Every value the customer submitted is authoritative, including the dynamic
  // category-specific fields stored in the draft `specs`. Union it with the
  // customer-sourced values the analyzer filled from explicit notes evidence so
  // new form fields cannot be dropped from the pricing prompt.
  const confirmedKeys = new Set([
    ...Object.keys(submission.values),
    ...Object.keys(analysisResult.fieldSources)
      .filter((key) => analysisResult.fieldSources[key] === "customer"),
  ]);
  const confirmedValues = Object.fromEntries(
    [...confirmedKeys].flatMap((key) => {
      const value = confirmedFieldValue({ submission, result: analysisResult }, key);
      return value === undefined ? [] : [[key, value] as const];
    }),
  );

  let estimate: TotalPriceEstimate;
  try {
    estimate = await estimateTotalPrice({
      submission,
      result: analysisResult,
      confirmedValues,
    });
  } catch (error) {
    if (!(error instanceof GeminiServiceError)) throw error;
    logPricingAiFailure("total_price_estimation", analysisId, error);
    return unavailablePricingResult({
      analysisId,
      reason: "The estimate is temporarily unavailable. Retry the estimate to continue.",
      retryable: true,
    });
  }

  const uncertaintyLevel: RequirementPricingResult["uncertaintyLevel"] =
    estimate.uncertaintyPercent <= 0.1 ? "low" : estimate.uncertaintyPercent <= 0.25 ? "medium" : "high";
  const component: RequirementPricingResult["components"][number] = {
    componentKey: "total_estimate",
    label: "Total estimated price",
    description: estimate.rationale.slice(0, 500),
    basis: "Total price for the complete printing job",
    quantity: null,
    quantityUnit: null,
    status: "CALCULATED",
    amount: estimate.amount,
    lowAmount: estimate.lowAmount,
    highAmount: estimate.highAmount,
    currency: estimate.currency,
    calculationMethod: "ai-itemized-estimate-v1",
    calculationDetails: {
      expression: {
        formula: "line_item_total + commission",
        commissionRate: estimate.commissionRate,
        productionCost: estimate.productionCost,
        commission: estimate.commission,
      },
      inputs: {
        lineItems: estimate.lineItems,
        physicalAudit: estimate.physicalAudit,
      },
    },
    marketRateSources: [],
    formulaSources: estimate.sources,
    assumptions: estimate.assumptions,
    uncertainties: estimate.assumptions,
  };
  const result: RequirementPricingResult = {
    requirementsComplete: true,
    status: "CALCULATED",
    pricingReady: true,
    adminReviewRequired: false,
    amount: estimate.amount,
    lowAmount: estimate.lowAmount,
    highAmount: estimate.highAmount,
    uncertaintyPercent: estimate.uncertaintyPercent,
    uncertaintyLevel,
    uncertaintyDrivers: estimate.assumptions,
    currency: estimate.currency,
    confidence: estimate.confidence,
    analysisId,
    formulaVersion: "ai-itemized-estimate-v1",
    retryable: false,
    components: [component],
    unresolved: [],
  };

  return result;
}

export async function calculateRequirementPrice(input: { analysisId: string; userId: string }): Promise<RequirementPricingResult> {
  const stored = await getOwnedRequirementAnalysis(input.analysisId, input.userId);
  if (!stored) throw new Error("Analysis not found.");
  const submission = requirementAnalysisInputSchema.parse(stored.currentSubmission);
  const analysisResult = requirementAnalysisResultSchema.parse(stored.analysisResult);
  if (stored.orderDraftId && await isActiveOrderDraftAnalysisStale(stored.orderDraftId, input.userId)) {
    throw new Error("Requirements changed. Run the analysis again before pricing.");
  }

  return calculatePriceFromRequirementAnalysis({
    analysisId: stored.id,
    submission,
    analysisResult,
  });
}
