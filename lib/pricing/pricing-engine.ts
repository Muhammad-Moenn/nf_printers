import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";

import { GeminiServiceError } from "@/lib/ai/gemini/errors";
import { estimateTotalPrice, type TotalPriceEstimate } from "@/lib/ai/pricing/total-price-estimation";
import { getOwnedRequirementAnalysis } from "@/lib/data/printing-requirement-analyses";
import { isActiveOrderDraftAnalysisStale } from "@/lib/data/order-drafts";
import { requirementAnalysisInputSchema, requirementAnalysisResultSchema } from "@/lib/ai/requirements/schema";
import { getCurrentServiceKnowledge } from "@/lib/ai/requirements/service-knowledge-service";
import { prisma } from "@/lib/prisma";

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
  estimateId?: string;
  estimateVersion?: number;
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
  marketResearchRunId: string | null;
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

async function persistEstimate(input: {
  analysisId: string;
  orderId: string | null;
  createdById: string;
  result: RequirementPricingResult;
  status: "COMPLETE" | "PARTIAL";
  pricingReady: boolean;
  adminReviewRequired: boolean;
  currency: string | null;
  subtotal: number | null;
  grandTotal: number | null;
  lowTotal: number | null;
  highTotal: number | null;
  uncertaintyPercent: number | null;
  uncertaintyLevel: RequirementPricingResult["uncertaintyLevel"];
}) {
  const previous = await prisma.pricingEstimate.findFirst({
    where: { analysisId: input.analysisId },
    orderBy: { version: "desc" },
    select: { version: true, orderId: true },
  });
  const version = (previous?.version ?? 0) + 1;
  const calculationSignature = createHash("sha256")
    .update(JSON.stringify({ analysisId: input.analysisId, result: input.result, version }))
    .digest("hex");
  return prisma.pricingEstimate.create({
    data: {
      analysisId: input.analysisId,
      orderId: previous?.orderId ?? input.orderId,
      createdById: input.createdById,
      version,
      status: input.status,
      pricingReady: input.pricingReady,
      adminReviewRequired: input.adminReviewRequired,
      currency: input.currency,
      subtotal: input.subtotal,
      grandTotal: input.grandTotal,
      lowTotal: input.lowTotal,
      highTotal: input.highTotal,
      uncertaintyPercent: input.uncertaintyPercent,
      uncertaintyLevel: input.uncertaintyLevel,
      calculationSignature,
      result: input.result as unknown as import("@prisma/client").Prisma.InputJsonValue,
      formulaSnapshots: [],
      rateSnapshots: [],
      unresolved: input.result.unresolved as unknown as import("@prisma/client").Prisma.InputJsonValue,
    },
    select: { id: true, version: true },
  });
}

async function unavailablePricingResult(input: {
  analysisId: string;
  reason: string;
  createdById: string;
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
    formulaVersion: "ai-total-estimate-v1",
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
    marketResearchRunId: null,
  };
  const saved = await persistEstimate({
    analysisId: input.analysisId,
    orderId: null,
    createdById: input.createdById,
    result,
    status: "PARTIAL",
    pricingReady: false,
    adminReviewRequired: !input.retryable,
    currency: null,
    subtotal: null,
    grandTotal: null,
    lowTotal: null,
    highTotal: null,
    uncertaintyPercent: null,
    uncertaintyLevel: "incomplete",
  });
  return { ...result, estimateId: saved.id, estimateVersion: saved.version };
}

export async function calculateRequirementPrice(input: { analysisId: string; userId: string }): Promise<RequirementPricingResult> {
  const stored = await getOwnedRequirementAnalysis(input.analysisId, input.userId);
  if (!stored) throw new Error("Analysis not found.");
  const submission = requirementAnalysisInputSchema.parse(stored.currentSubmission);
  const analysisResult = requirementAnalysisResultSchema.parse(stored.analysisResult);
  const requirementsComplete = analysisResult.requirementsComplete ?? analysisResult.readyForNextPhase;
  if (!requirementsComplete) throw new Error("Requirements are not ready for pricing.");
  if (stored.orderDraftId && await isActiveOrderDraftAnalysisStale(stored.orderDraftId, input.userId)) {
    throw new Error("Requirements changed. Run the analysis again before pricing.");
  }

  const city = String(confirmedFieldValue({ submission, result: analysisResult }, "city") ?? "").trim();
  const country = String(confirmedFieldValue({ submission, result: analysisResult }, "country") ?? "").trim();
  if (!city || !country) throw new Error("A country and city are required for pricing.");

  const confirmedValues = Object.fromEntries(
    Object.keys(analysisResult.fieldSources)
      .filter((key) => analysisResult.fieldSources[key] === "customer")
      .flatMap((key) => {
        const value = confirmedFieldValue({ submission, result: analysisResult }, key);
        return value === undefined ? [] : [[key, value] as const];
      }),
  );

  let serviceKnowledge: Awaited<ReturnType<typeof getCurrentServiceKnowledge>> | null = null;
  try {
    serviceKnowledge = await getCurrentServiceKnowledge(stored.serviceKey, country);
  } catch (error) {
    console.warn("Cached service knowledge could not be loaded for pricing.", {
      analysisId: stored.id,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }

  let estimate: TotalPriceEstimate;
  try {
    estimate = await estimateTotalPrice({
      submission,
      result: analysisResult,
      confirmedValues,
      serviceKnowledge: serviceKnowledge?.knowledge ?? null,
      city,
      country,
    });
  } catch (error) {
    if (!(error instanceof GeminiServiceError)) throw error;
    logPricingAiFailure("total_price_estimation", stored.id, error);
    return unavailablePricingResult({
      analysisId: stored.id,
      reason: "The estimate is temporarily unavailable. Retry the estimate to continue.",
      createdById: input.userId,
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
    calculationMethod: "ai-total-estimate-v1",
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
    analysisId: stored.id,
    formulaVersion: "ai-total-estimate-v1",
    retryable: false,
    components: [component],
    unresolved: [],
    marketResearchRunId: null,
  };

  const saved = await persistEstimate({
    analysisId: stored.id,
    orderId: null,
    createdById: input.userId,
    result,
    status: "COMPLETE",
    pricingReady: true,
    adminReviewRequired: false,
    currency: estimate.currency,
    subtotal: estimate.amount,
    grandTotal: estimate.amount,
    lowTotal: estimate.lowAmount,
    highTotal: estimate.highAmount,
    uncertaintyPercent: estimate.uncertaintyPercent,
    uncertaintyLevel,
  });
  return { ...result, estimateId: saved.id, estimateVersion: saved.version };
}
