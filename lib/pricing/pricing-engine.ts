import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";

import { GeminiServiceError } from "@/lib/ai/gemini/errors";
import { generateProductionPlan } from "@/lib/ai/requirements/production-plan";
import { getPrintingServiceConfig } from "@/lib/printing/requirement-config";
import { getOwnedRequirementAnalysis, saveProductionPlan } from "@/lib/data/printing-requirement-analyses";
import { isActiveOrderDraftAnalysisStale } from "@/lib/data/order-drafts";
import { recordPricingCalculationAudits, recordPricingFormulaToolAudit, type PricingCalculationAuditRow } from "@/lib/data/pricing-audit";
import {
  listPricingRateCandidates,
  listFormulaPatternCandidates,
  incrementFormulaWaitingOrders,
  parseStoredFormula,
  saveGeneratedFormula,
} from "@/lib/data/pricing-formulas";
import { requirementAnalysisInputSchema, requirementAnalysisResultSchema } from "@/lib/ai/requirements/schema";
import { researchAndStoreMarketRates } from "@/lib/ai/requirements/market-research-service";
import { getCurrentServiceKnowledge, researchServiceKnowledge } from "@/lib/ai/requirements/service-knowledge-service";
import { discoverPricingComponents, generateMissingPricingFormulas } from "@/lib/ai/pricing/formula-generation";
import { executePricingFormula, type FormulaInputValue, type FormulaRateValue } from "@/lib/pricing/formula-engine";
import { formulaDefinitionSchema, type FormulaDefinition, type FormulaUnit } from "@/lib/pricing/formula-contract";
import { evaluateFormulaApplicability } from "@/lib/pricing/applicability";
import { strictNumeric } from "@/lib/pricing/numeric";
import { summarizePricingTotals } from "@/lib/pricing/pricing-totals";
import { formulaProcessSignature } from "@/lib/pricing/formula-signatures";
import { getFormulaSignatures } from "@/lib/pricing/formula-signatures";
import { validateFormulaDefinition } from "@/lib/pricing/formula-validation";
import { getPricingPolicy } from "@/lib/pricing/policy";
import { prisma } from "@/lib/prisma";
import { sendOrderEmail } from "@/lib/email-notifications";

const categoryMap: Record<FormulaDefinition["rateRequirements"][number]["category"], string> = {
  PAPER: "PAPER", PRINTING: "PRINTING", BINDING: "BINDING", LAMINATION: "LAMINATION",
  CUTTING: "CUTTING", OTHER_FINISHING: "OTHER_FINISHING",
};
const marketUnitToFormula: Record<string, FormulaUnit> = {
  KG: "kg", REAM: "ream", SHEET: "sheet", COPY: "copy", PAGE: "page",
  SQUARE_METER: "m2", JOB: "job", METER: "meter", PACK: "pack", SET: "set",
};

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

function quantityUnit(value: unknown): FormulaUnit | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");
  const aliases: Record<string, FormulaUnit> = {
    copy: "copy", copies: "copy", sheet: "sheet", sheets: "sheet",
    page: "page", pages: "page", ream: "ream", reams: "ream",
    kg: "kg", kilogram: "kg", kilograms: "kg", meter: "meter", meters: "meter",
    job: "job", jobs: "job", pack: "pack", packs: "pack", set: "set", sets: "set",
  };
  return aliases[normalized] ?? null;
}

function extractConfirmedInputs(input: {
  submission: z.infer<typeof requirementAnalysisInputSchema>;
  result: z.infer<typeof requirementAnalysisResultSchema>;
}): Record<string, FormulaInputValue> {
  const values = Object.fromEntries(
    new Set([...Object.keys(input.submission.values), ...Object.keys(input.result.fieldSources)])
      .values()
      .flatMap((key) => {
        const value = confirmedFieldValue(input, key);
        return value === undefined ? [] : [[key, value] as const];
      }),
  );
  const result: Record<string, FormulaInputValue> = {};
  const add = (fieldKey: string, raw: unknown, unit: FormulaUnit) => {
    if (input.result.fieldSources[fieldKey] !== "customer") return;
    const numeric = strictNumeric(raw);
    if (numeric !== null && numeric >= 0) result[fieldKey] = { value: numeric, unit };
  };

  const quantity = quantityUnit(values.quantityUnit);
  if (quantity) add("quantity", values.quantity, quantity);
  add("pageCount", values.pageCount, "page");
  add("colorCount", values.colorCount, "scalar");

  const sizeUnit = String(values.sizeUnit ?? "");
  const factor = sizeUnit === "mm" ? 0.001 : sizeUnit === "cm" ? 0.01 : sizeUnit === "in" ? 0.0254 : null;
  if (factor && input.result.fieldSources.width === "customer" && input.result.fieldSources.height === "customer") {
    const width = strictNumeric(values.width);
    const height = strictNumeric(values.height);
    if (width !== null && height !== null && width > 0 && height > 0) {
      result.width = { value: width * factor, unit: "meter" };
      result.height = { value: height * factor, unit: "meter" };
    }
  }
  return result;
}

function availableFieldDescriptors(inputs: Record<string, FormulaInputValue>) {
  return Object.entries(inputs).map(([fieldKey, item]) => ({ fieldKey, value: item.value, unit: item.unit }));
}

function mapStoredRate(rate: Awaited<ReturnType<typeof listPricingRateCandidates>>[number]) {
  const unit = marketUnitToFormula[rate.unit];
  return unit ? { ...rate, unit } : null;
}

function rateDescription(rate: MappedRate) {
  const specifications = rate.specifications && typeof rate.specifications === "object" && !Array.isArray(rate.specifications)
    ? Object.entries(rate.specifications as Record<string, unknown>).map(([key, value]) => `${key} ${String(value)}`).join(" ")
    : "";
  return `${rate.item} ${specifications}`;
}

function normalizedTokens(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter((token) => token.length > 1);
}

function itemMatchScore(expected: string, actual: string) {
  const left = new Set(normalizedTokens(expected));
  const right = new Set(normalizedTokens(actual));
  if (!left.size || !right.size) return 0;
  const overlap = [...left].filter((token) => right.has(token)).length;
  return overlap / Math.min(left.size, right.size);
}

type MappedRate = NonNullable<ReturnType<typeof mapStoredRate>>;

type RateResolution =
  | { kind: "selected"; rate: MappedRate; comparableRates: MappedRate[] }
  | { kind: "conflict"; reason: string }
  | { kind: "missing" };

function resolveRate(
  requirement: FormulaDefinition["rateRequirements"][number],
  availableRates: ReturnType<typeof mapStoredRate>[],
): RateResolution {
  const unit = requirement.unit;
  const candidates = availableRates
    .filter((rate): rate is MappedRate => Boolean(rate))
    .filter((rate) => rate.category === categoryMap[requirement.category] && rate.unit === unit)
    .map((rate) => ({
      rate,
      score: itemMatchScore(requirement.itemDescription, rateDescription(rate)),
      locationRank: rate.locationMatch === "CITY" ? 3 : rate.locationMatch === "COUNTRY" ? 2 : 1,
    }))
    .filter((item) => item.score >= 0.5);
  if (candidates.length === 0) return { kind: "missing" };

  const verifiedInternal = candidates.filter((item) => item.rate.sourceType === "INTERNAL_SUPPLIER" && item.rate.verificationStatus === "VERIFIED");
  const preferred = verifiedInternal.length > 0 ? verifiedInternal : candidates;
  const bestScore = Math.max(...preferred.map((item) => item.score));
  const bestLocationRank = Math.max(
    ...preferred.filter((item) => item.score === bestScore).map((item) => item.locationRank),
  );
  const bestMatches = preferred.filter(
    (item) => item.score === bestScore && item.locationRank === bestLocationRank,
  );
  const currencies = new Set(bestMatches.map((item) => item.rate.currency));
  if (currencies.size > 1) {
    return {
      kind: "conflict",
      reason: `Conflicting trusted rates match '${requirement.itemDescription}' per ${requirement.unit}; staff review is required.`,
    };
  }
  const matchingRates = bestMatches.map((item) => item.rate).sort((left, right) => left.amount - right.amount || right.researchedAt.localeCompare(left.researchedAt));
  const selected = matchingRates[Math.floor((matchingRates.length - 1) / 2)];
  return { kind: "selected", rate: selected, comparableRates: matchingRates };
}

function parseFormulaRecord(record: {
  componentKey: string;
  componentLabel: string;
  formula: unknown;
  inputSchema: unknown;
  rateRequirements: unknown;
  assumptions: unknown;
  sources: unknown;
  applicability: unknown;
  outputUnit: string;
}) {
  return formulaDefinitionSchema.parse({
    componentKey: record.componentKey,
    componentLabel: record.componentLabel,
    description: record.componentLabel,
    inputs: record.inputSchema,
    rateRequirements: record.rateRequirements,
    expression: record.formula,
    assumptions: record.assumptions,
    sources: record.sources,
    applicability: record.applicability,
    outputUnit: record.outputUnit,
  });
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
  formulaVersion: "dynamic-formula-v1";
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
    calculationDetails?: { expression: unknown; inputs: Record<string, FormulaInputValue> };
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

async function persistAuditRows(rows: PricingCalculationAuditRow[], analysisId: string) {
  try {
    await recordPricingCalculationAudits(rows);
  } catch (error) {
    console.error("Pricing calculation audit write failed.", {
      analysisId,
      componentCount: rows.length,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

async function notifyAdminsOfPendingFormula(input: { label: string; formulaId: string; version: number }) {
  try {
    const admins = await prisma.user.findMany({ where: { role: "ADMIN", emailNotifications: true }, select: { email: true, emailNotifications: true } });
    await Promise.all(admins.map((admin) => sendOrderEmail({
      enabled: admin.emailNotifications,
      to: admin.email,
      subject: "NF Printers formula needs review",
      message: `A new AI formula for ${input.label} is waiting for approval (formula ${input.formulaId}, version ${input.version}). Review it in the admin pricing formulas page.`,
    })));
  } catch (error) {
    console.error("Pending formula admin notification failed.", { errorName: error instanceof Error ? error.name : "UnknownError" });
  }
}

async function unavailablePricingResult(input: {
  analysisId: string;
  marketResearchRunId: string | null;
  reason: string;
  createdById: string;
  retryable?: boolean;
}): Promise<RequirementPricingResult> {
  const componentKey = "component_discovery";
  await persistAuditRows([{
    analysisId: input.analysisId,
    formulaKey: componentKey,
    formulaVersion: 0,
    componentKey,
    status: "NEEDS_REVIEW",
    amount: null,
    currency: null,
    inputs: {},
    rates: [],
    unresolved: [input.reason],
    createdById: input.createdById,
  }], input.analysisId);
  const result = {
    requirementsComplete: true,
    status: "NEEDS_REVIEW" as const,
    pricingReady: false,
    adminReviewRequired: !input.retryable,
    amount: null,
    lowAmount: null,
    highAmount: null,
    uncertaintyPercent: null,
    uncertaintyLevel: "incomplete" as const,
    uncertaintyDrivers: [input.reason],
    currency: null,
    confidence: "low" as const,
    analysisId: input.analysisId,
    formulaVersion: "dynamic-formula-v1" as const,
    retryable: Boolean(input.retryable),
    components: [{
      componentKey,
      label: "Estimate temporarily unavailable",
      description: input.reason,
      basis: "Your confirmed requirements are saved. Retry the estimate to continue.",
      status: "NEEDS_REVIEW" as const,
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
    marketResearchRunId: input.marketResearchRunId,
  };
  const prior = await prisma.pricingEstimate.findFirst({ where: { analysisId: input.analysisId }, orderBy: { version: "desc" }, select: { version: true } });
  const version = (prior?.version ?? 0) + 1;
  const calculationSignature = createHash("sha256").update(JSON.stringify({ analysisId: input.analysisId, reason: input.reason, version })).digest("hex");
  const saved = await prisma.pricingEstimate.create({
    data: {
      analysisId: input.analysisId, createdById: input.createdById, version,
      status: "PARTIAL", pricingReady: false, adminReviewRequired: !input.retryable,
      uncertaintyLevel: "incomplete", calculationSignature,
      result: result as unknown as import("@prisma/client").Prisma.InputJsonValue,
      formulaSnapshots: [], rateSnapshots: [], unresolved: result.unresolved as unknown as import("@prisma/client").Prisma.InputJsonValue,
    },
    select: { id: true, version: true },
  });
  return { ...result, estimateId: saved.id, estimateVersion: saved.version };
}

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

type StoredAnalysis = NonNullable<Awaited<ReturnType<typeof getOwnedRequirementAnalysis>>>;

async function backfillProductionPlan(input: {
  stored: StoredAnalysis;
  submission: z.infer<typeof requirementAnalysisInputSchema>;
  result: z.infer<typeof requirementAnalysisResultSchema>;
}): Promise<z.infer<typeof requirementAnalysisResultSchema>> {
  const service = getPrintingServiceConfig(input.stored.serviceKey);
  if (!service) return input.result;
  try {
    const knowledgeContext = await researchServiceKnowledge({
      serviceKey: input.stored.serviceKey,
      createdById: input.stored.userId,
      country: String(input.submission.values.country ?? "").trim() || undefined,
    });
    const knowledge = knowledgeContext.knowledge;
    const plan = await generateProductionPlan({
      service,
      submission: input.submission,
      result: input.result,
      knowledge: knowledge ?? null,
      planVersion: (input.result.productionPlan?.planVersion ?? 0) + 1,
    });
    if (!plan) return input.result;
    const next = {
      ...input.result,
      productionPlan: plan,
      serviceKnowledgeSnapshot: {
        version: knowledgeContext.version,
        status: knowledgeContext.status === "VERIFIED" ? "VERIFIED" as const : "RESEARCHED" as const,
        researchedAt: knowledgeContext.researchedAt.toISOString(),
        expiresAt: knowledgeContext.expiresAt.toISOString(),
        freshness: knowledgeContext.freshness,
        fallbackUsed: knowledgeContext.fallbackUsed,
      },
      adminReviewRequired: plan.status !== "COMPLETE" || plan.missingInputs.length > 0,
    };
    try {
      await saveProductionPlan({
        analysisId: input.stored.id,
        userId: input.stored.userId,
        expectedUpdatedAt: input.stored.updatedAt,
        result: next,
      });
    } catch (error) {
      console.warn("Production plan could not be persisted.", {
        analysisId: input.stored.id,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
    return next;
  } catch (error) {
    if (!(error instanceof GeminiServiceError)) throw error;
    logPricingAiFailure("production_plan_backfill", input.stored.id, error);
    return input.result;
  }
}

export async function calculateRequirementPrice(input: { analysisId: string; userId: string }): Promise<RequirementPricingResult> {
  const stored = await getOwnedRequirementAnalysis(input.analysisId, input.userId);
  if (!stored) throw new Error("Analysis not found.");
  const submission = requirementAnalysisInputSchema.parse(stored.currentSubmission);
  let analysisResult = requirementAnalysisResultSchema.parse(stored.analysisResult);
  const requirementsComplete = analysisResult.requirementsComplete ?? analysisResult.readyForNextPhase;
  if (!requirementsComplete) throw new Error("Requirements are not ready for pricing.");
  if (stored.orderDraftId && await isActiveOrderDraftAnalysisStale(stored.orderDraftId, input.userId)) {
    throw new Error("Requirements changed. Run the analysis again before pricing.");
  }
  if (!analysisResult.productionPlan) {
    analysisResult = await backfillProductionPlan({ stored, submission, result: analysisResult });
  }
  if (!analysisResult.productionPlan || analysisResult.productionPlan.status !== "COMPLETE" || analysisResult.productionPlan.missingInputs.length > 0) {
    return unavailablePricingResult({
      analysisId: stored.id,
      marketResearchRunId: null,
      reason: !analysisResult.productionPlan
        ? "The estimate is temporarily unavailable because the production plan could not be generated on this attempt. Retry the estimate to continue."
        : "The estimate is temporarily unavailable because the production plan has unresolved inputs. Update the requirements and retry.",
      createdById: input.userId,
      retryable: true,
    });
  }
  const city = String(confirmedFieldValue({ submission, result: analysisResult }, "city") ?? "").trim();
  const country = String(confirmedFieldValue({ submission, result: analysisResult }, "country") ?? "").trim();
  if (!city || !country) throw new Error("A country and city are required for pricing.");

  const latestMarketResearch = await prisma.marketRateResearchRun.findFirst({
    where: { analysisId: stored.id },
    orderBy: { searchedAt: "desc" },
    select: { id: true, searchedAt: true },
  });
  const marketResearchIsFresh = Boolean(
    latestMarketResearch &&
    Date.now() - latestMarketResearch.searchedAt.getTime() <= 30 * 24 * 60 * 60 * 1000,
  );
  const planGeneratedAt = analysisResult.productionPlan?.generatedAt
    ? Date.parse(analysisResult.productionPlan.generatedAt)
    : null;
  const planNeedsMarketResearch = planGeneratedAt !== null &&
    Number.isFinite(planGeneratedAt) &&
    (!latestMarketResearch || latestMarketResearch.searchedAt.getTime() < planGeneratedAt);
  let marketResearchRunId: string | null = null;
  if (!marketResearchIsFresh || planNeedsMarketResearch) {
    try {
      const run = await researchAndStoreMarketRates({
        analysisId: stored.id,
        userId: input.userId,
        serviceKey: stored.serviceKey,
        submission,
        analysisResult,
      });
      marketResearchRunId = run.runId;
    } catch (error) {
      if (!(error instanceof GeminiServiceError)) throw error;
      logPricingAiFailure("market_research", stored.id, error);
      // Continue using existing internal or previously researched rates. Missing
      // rates will keep affected components unresolved for staff review.
    }
  } else {
    marketResearchRunId = latestMarketResearch?.id ?? null;
  }
  let rateRows = await listPricingRateCandidates({ city, country });
  const policy = await getPricingPolicy();
  const knowledgeSnapshot = analysisResult.serviceKnowledgeSnapshot;
  const knowledgeAgeDays = knowledgeSnapshot?.freshness === "stale"
    ? Math.max(0, Math.floor((Date.now() - Date.parse(knowledgeSnapshot.researchedAt)) / 86_400_000))
    : null;
  const staleReasons: string[] = knowledgeAgeDays !== null
    ? [`The requirement analysis used a stale cached service-knowledge version researched ${knowledgeAgeDays} day${knowledgeAgeDays === 1 ? "" : "s"} ago.`]
    : [];
  const knowledgeStaleMargin = knowledgeAgeDays === null ? 0 : policy.uncertaintyMargins.staleRate;
  const requiredRateNeedsRefresh = (analysisResult.productionPlan?.components ?? []).some((component) => {
    const requirement = component.rateRequirement;
    if (!requirement) return false;
    const matches = rateRows.filter((rate) => rate.category === requirement.category && marketUnitToFormula[rate.normalizedUnit ?? rate.sourceUnit] === requirement.unit && itemMatchScore(requirement.itemDescription, `${rate.item} ${JSON.stringify(rate.specifications)}`) >= 0.5);
    if (!matches.length) return false;
    const category = requirement.category as keyof typeof policy.freshnessDays;
    return matches.every((rate) => (Date.now() - Date.parse(rate.researchedAt)) / 86_400_000 > (policy.freshnessDays[category] ?? 30) || Boolean(rate.expiresAt && Date.parse(rate.expiresAt) <= Date.now()));
  });
  if (requiredRateNeedsRefresh && marketResearchRunId) {
    try {
      const refreshed = await researchAndStoreMarketRates({ analysisId: stored.id, userId: input.userId, serviceKey: stored.serviceKey, submission, analysisResult });
      marketResearchRunId = refreshed.runId;
      rateRows = await listPricingRateCandidates({ city, country });
    } catch (error) {
      if (!(error instanceof GeminiServiceError)) throw error;
      logPricingAiFailure("stale_market_rate_refresh", stored.id, error);
    }
  }
  const usableRates = rateRows.map(mapStoredRate).map((rate) => {
    if (!rate) return null;
    const category = rate.category as keyof typeof policy.freshnessDays;
    const windowDays = policy.freshnessDays[category] ?? 30;
    const ageDays = (Date.now() - Date.parse(rate.researchedAt)) / 86_400_000;
    const reviewByExpired = Boolean(rate.expiresAt && Date.parse(rate.expiresAt) <= Date.now());
    if (ageDays > windowDays || reviewByExpired) {
      const reason = `${rate.item} rate is ${Math.floor(ageDays)} days old (freshness window ${windowDays} days).`;
      staleReasons.push(reason);
      return policy.onStaleResearchFailure === "USE_STALE_WITH_WARNING" ? rate : null;
    }
    return rate;
  });
  const confirmedInputs = extractConfirmedInputs({ submission, result: analysisResult });
  let discovered: Awaited<ReturnType<typeof discoverPricingComponents>>;
  const plannedComponents = analysisResult.productionPlan?.components ?? [];
  if (plannedComponents.length > 0) {
    discovered = {
      components: plannedComponents.map((component) => ({
        componentKey: component.componentKey,
        componentLabel: component.componentLabel,
        description: component.description,
        basis: component.quantity.basis || component.description,
      })),
    };
  } else {
    try {
      discovered = await discoverPricingComponents({ submission, result: analysisResult });
    } catch (error) {
      if (!(error instanceof GeminiServiceError)) throw error;
      logPricingAiFailure("component_discovery", stored.id, error);
      return unavailablePricingResult({
        analysisId: stored.id,
        marketResearchRunId,
        reason: "The estimate is temporarily unavailable because cost-component discovery failed. Retry the estimate to continue.",
        createdById: input.userId,
        retryable: true,
      });
    }
  }
  type FormulaCandidate = Awaited<ReturnType<typeof generateMissingPricingFormulas>>[number] & { temporary?: boolean; temporaryHash?: string };
  let generatedCandidates: FormulaCandidate[] = [];
  const candidateMatchesOrder = (row: Awaited<ReturnType<typeof listFormulaPatternCandidates>>[number]) => {
    try {
      const definition = parseStoredFormula(row);
      const inputsMatch = definition.inputs.every((item) => confirmedInputs[item.fieldKey]?.unit === item.unit);
      const ratesMatch = definition.rateRequirements.every((requirement) => resolveRate(requirement, usableRates).kind === "selected");
      const applicabilityMatches = evaluateFormulaApplicability(definition.applicability?.conditions ?? [],
        (key) => confirmedFieldValue({ submission, result: analysisResult }, key)).length === 0;
      return inputsMatch && ratesMatch && applicabilityMatches;
    } catch { return false; }
  };
  const patternLookups = await Promise.all(plannedComponents.map(async (component) => {
    const kindToPattern: Record<string, FormulaDefinition["calculationPattern"]> = {
      per_unit: "per_piece", per_sheet: "per_sheet", per_area: "per_area",
      per_weight: "per_piece", per_length: "per_length", per_job: "fixed_charge",
    };
    const pattern = kindToPattern[component.calculationMethod.kind];
    if (!pattern) return { componentKey: component.componentKey, candidates: [] as Awaited<ReturnType<typeof listFormulaPatternCandidates>> };
    const processCharacteristics = [component.productionProcess];
    const candidates = await listFormulaPatternCandidates({
      calculationPattern: pattern,
      processSignature: formulaProcessSignature(pattern, processCharacteristics),
    });
    return { componentKey: component.componentKey, candidates };
  }));
  const approvedPatternCandidates = patternLookups.flatMap(({ componentKey, candidates }) => {
    const component = plannedComponents.find((item) => item.componentKey === componentKey);
    if (!component) return [];
    const row = candidates.find((candidate) => candidate.status === "VALIDATED" && (!candidate.expiresAt || candidate.expiresAt > new Date()) && candidateMatchesOrder(candidate)) ??
      candidates.find((candidate) => candidate.status === "NEEDS_REVIEW" && candidate.sourceAnalysisId === stored.id && candidateMatchesOrder(candidate));
    if (!row) return [];
    try {
      return [{ definition: formulaDefinitionSchema.parse({ ...parseStoredFormula(row), componentKey, componentLabel: component.componentLabel }), formulaRecord: row, calculationRequested: true }];
    } catch { return []; }
  });
  generatedCandidates = approvedPatternCandidates;
  const pendingPatternByComponent = new Map(patternLookups.flatMap(({ componentKey, candidates }) => {
    const pending = candidates.find((candidate) => candidate.status === "NEEDS_REVIEW" && candidate.sourceAnalysisId !== stored.id);
    return pending ? [[componentKey, pending] as const] : [];
  }));
  const rejectedPatternByComponent = new Map(patternLookups.flatMap(({ componentKey, candidates }) => {
    const rejected = candidates.find((candidate) => candidate.status === "REJECTED");
    return rejected ? [[componentKey, rejected] as const] : [];
  }));
  const previousEstimate = await prisma.pricingEstimate.findFirst({
    where: { analysisId: stored.id }, orderBy: { version: "desc" }, select: { formulaSnapshots: true },
  });
  const previouslyWaitingFormulaIds = new Set(Array.isArray(previousEstimate?.formulaSnapshots)
    ? previousEstimate.formulaSnapshots.flatMap((saved) => saved && typeof saved === "object" && !Array.isArray(saved) && typeof (saved as Record<string, unknown>).formulaId === "string"
      ? [(saved as Record<string, unknown>).formulaId as string] : [])
    : []);
  if (Array.isArray(previousEstimate?.formulaSnapshots)) {
    for (const saved of previousEstimate.formulaSnapshots) {
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) continue;
      const savedItem = saved as Record<string, unknown>;
      const snapshot = savedItem.snapshot && typeof savedItem.snapshot === "object" && !Array.isArray(savedItem.snapshot)
        ? savedItem.snapshot as Record<string, unknown> : null;
      const savedDefinition = snapshot ? formulaDefinitionSchema.safeParse(snapshot.formula) : null;
      if (!snapshot || !savedDefinition?.success || typeof snapshot.temporaryHash !== "string" || typeof snapshot.referencedFormulaId !== "string") continue;
      const definition = savedDefinition.data;
      const componentKey = typeof savedItem.componentKey === "string" ? savedItem.componentKey : definition.componentKey;
      const referencedPending = pendingPatternByComponent.get(componentKey);
      if (!referencedPending || referencedPending.id !== snapshot.referencedFormulaId) continue;
      if (!validateFormulaDefinition(definition).result.valid) continue;
      const formulaInputs: Record<string, FormulaInputValue> = {};
      let compatible = true;
      for (const inputDefinition of definition.inputs) {
        const value = confirmedInputs[inputDefinition.fieldKey];
        if (!value || value.unit !== inputDefinition.unit) { compatible = false; break; }
        formulaInputs[inputDefinition.key] = value;
      }
      if (!compatible) continue;
      const rateValues: Record<string, FormulaRateValue> = {};
      for (const requirement of definition.rateRequirements) {
        const resolution = resolveRate(requirement, usableRates);
        if (resolution.kind !== "selected" || resolution.rate.unit === "scalar" || resolution.rate.currency !== (snapshot.rates as Record<string, { currency?: string }> | undefined)?.[requirement.key]?.currency) { compatible = false; break; }
        rateValues[requirement.key] = { amount: resolution.rate.amount, currency: resolution.rate.currency, unit: resolution.rate.unit };
      }
      if (!compatible) continue;
      const currentHash = createHash("sha256").update(JSON.stringify({ formula: definition, formulaInputs, rateValues })).digest("hex");
      if (currentHash !== snapshot.temporaryHash) continue;
      generatedCandidates.push({ definition, formulaRecord: referencedPending, calculationRequested: true, temporary: true, temporaryHash: currentHash });
    }
  }
  const componentsWithoutApprovedPattern = discovered.components.filter((component) =>
    !generatedCandidates.some((candidate) => candidate.definition.componentKey === component.componentKey),
  );
  let serviceKnowledge = componentsWithoutApprovedPattern.length > 0
    ? await getCurrentServiceKnowledge(stored.serviceKey, country)
    : null;
  if (!serviceKnowledge && componentsWithoutApprovedPattern.length > 0) {
    try {
      serviceKnowledge = await researchServiceKnowledge({ serviceKey: stored.serviceKey, createdById: input.userId, country });
    } catch (error) {
      if (!(error instanceof GeminiServiceError)) throw error;
      logPricingAiFailure("service_knowledge_research", stored.id, error);
    }
  }
  if (serviceKnowledge?.freshness === "stale" && !staleReasons.some((reason) => reason.includes("service-knowledge"))) {
    staleReasons.push("Formula generation uses a stale cached service-knowledge version.");
  }
  if (serviceKnowledge && componentsWithoutApprovedPattern.length > 0) {
    try {
      const generated = await generateMissingPricingFormulas({
        analysisId: stored.id,
        userId: input.userId,
        submission,
        result: analysisResult,
        components: componentsWithoutApprovedPattern.map((component) => {
          const plan = plannedComponents.find((planned) => planned.componentKey === component.componentKey);
          const pending = pendingPatternByComponent.get(component.componentKey);
          const rejected = rejectedPatternByComponent.get(component.componentKey);
          return {
            ...component,
            ...(plan ? { productionProcess: plan.productionProcess } : {}),
            ...(pending ? { pendingReference: { pattern: pending.calculationPattern, inputs: pending.inputSchema, steps: pending.steps, tests: pending.testCases } } : {}),
            ...(rejected?.rejectionReason ? { rejectionReason: rejected.rejectionReason } : {}),
          };
        }),
        availableRates: usableRates.flatMap((rate) => rate ? [{
          id: rate.id,
          category: rate.category,
          item: rate.item,
          unit: rate.unit,
          amount: rate.amount,
          currency: rate.currency,
          sourceName: rate.sourceName,
          sourceUrl: rate.sourceUrl,
          verificationStatus: rate.verificationStatus,
          locationMatch: rate.locationMatch,
          researchedAt: rate.researchedAt,
        }] : []),
        availableFields: availableFieldDescriptors(confirmedInputs),
        confirmedValues: Object.fromEntries(
          Object.keys(analysisResult.fieldSources)
            .filter((key) => analysisResult.fieldSources[key] === "customer")
            .flatMap((key) => {
              const value = confirmedFieldValue({ submission, result: analysisResult }, key);
              return value === undefined ? [] : [[key, value] as const];
            }),
        ),
        serviceKnowledge: serviceKnowledge.knowledge,
      });
      generatedCandidates.push(...generated.filter((candidate) => validateFormulaDefinition(candidate.definition).result.valid).map((candidate) => {
        const pending = pendingPatternByComponent.get(candidate.definition.componentKey);
        if (!pending) return candidate;
        const validation = validateFormulaDefinition(candidate.definition);
        return validation.result.valid
          ? { ...candidate, formulaRecord: pending, temporary: true }
          : candidate;
      }));
    } catch (error) {
      if (!(error instanceof GeminiServiceError)) throw error;
      logPricingAiFailure("pricing_tool_or_formula_generation", stored.id, error);
    }
  }
  const generatedByComponent = new Map(generatedCandidates.map((candidate) => [candidate.definition.componentKey, candidate]));
  const existing = discovered.components.map((component) => {
    const candidate = generatedByComponent.get(component.componentKey);
    const row = candidate?.formulaRecord ?? null;
    return {
      component,
      active: row?.status === "VALIDATED" ? row : null,
      pending: row?.status === "NEEDS_REVIEW" && row.sourceAnalysisId === stored.id ? row : null,
      candidate,
    };
  });

  const unresolved: RequirementPricingResult["unresolved"] = [];
  const calculatedComponents: RequirementPricingResult["components"] = [];
  const componentCurrencies = new Set<string>();
  const uncertaintyDrivers: string[] = [...staleReasons];
  const componentStates: boolean[] = [];
  const auditRows: PricingCalculationAuditRow[] = [];

  for (const entry of existing) {
    let formulaRecord = entry.active ?? entry.pending ?? entry.candidate?.formulaRecord;
    let formula: FormulaDefinition | null = entry.candidate?.definition ?? null;
    let formulaStatus: "VALIDATED" | "NEEDS_REVIEW" = entry.active ? "VALIDATED" : "NEEDS_REVIEW";
    if (formulaRecord && !formula) {
      try { formula = parseStoredFormula(formulaRecord); }
      catch { formula = null; }
    }
    if (!formulaRecord && entry.candidate?.definition) {
      const candidate = entry.candidate.definition;
      const signatures = getFormulaSignatures(candidate);
      const formulaKey = `pattern:${candidate.calculationPattern}:${signatures.processSignature}`.slice(0, 180);
      const linkedRates = candidate.rateRequirements
        .map((requirement) => resolveRate(requirement, usableRates))
        .flatMap((resolution) => resolution.kind === "selected" ? [resolution.rate] : []);
      formulaRecord = await saveGeneratedFormula({
        formulaKey,
        serviceKey: stored.serviceKey,
        definition: candidate,
        sourceAnalysisId: stored.id,
        createdById: input.userId,
        linkedRateIds: linkedRates.map((rate) => rate.id),
      });
      await recordPricingFormulaToolAudit({
        analysisId: stored.id,
        userId: input.userId,
        formulaId: formulaRecord.id,
        toolName: "submit_formula_proposal",
        outcome: "PERSISTED_PENDING_REVIEW",
        input: { componentKey: entry.component.componentKey, source: "validated_model_response" },
        result: { formulaId: formulaRecord.id, version: formulaRecord.version },
      });
      formulaStatus = "NEEDS_REVIEW";
      formula = candidate;
      await notifyAdminsOfPendingFormula({ label: candidate.componentLabel, formulaId: formulaRecord.id, version: formulaRecord.version });
    }

    if (!formula || !formulaRecord) {
      const reason = formulaRecord
        ? "The stored formula failed backend validation."
        : "Gemini did not return a validated formula for this component.";
      unresolved.push({ componentKey: entry.component.componentKey, reason });
      auditRows.push({
        analysisId: stored.id,
        formulaId: formulaRecord?.id ?? null,
        formulaKey: formulaRecord?.formulaKey ?? `${stored.serviceKey.slice(0, 70)}:${entry.component.componentKey}`.slice(0, 180),
        formulaVersion: formulaRecord?.version ?? 0,
        componentKey: entry.component.componentKey,
        status: "NEEDS_REVIEW",
        amount: null,
        currency: null,
        inputs: {},
        rates: [],
        unresolved: [reason],
        createdById: input.userId,
      });
      calculatedComponents.push({
        componentKey: entry.component.componentKey, label: entry.component.componentLabel,
        description: entry.component.description, basis: entry.component.basis,
        quantity: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)?.quantity.value ?? null,
        quantityUnit: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)?.quantity.unit ?? null,
        status: "NEEDS_REVIEW", amount: null, lowAmount: null, highAmount: null, currency: null,
        marketRateSources: [], formulaSources: [], assumptions: [], uncertainties: [reason],
      });
      componentStates.push(false);
      continue;
    }

    const reasons: string[] = [];
    const isCurrentOrderPending = formulaStatus === "NEEDS_REVIEW" && formulaRecord.sourceAnalysisId === stored.id;
    const isTemporaryFormula = entry.candidate?.temporary === true;
    if (formulaStatus !== "VALIDATED" && !isCurrentOrderPending && !isTemporaryFormula) reasons.push("Formula requires admin review before reuse on another order.");
    if (!entry.active && !isTemporaryFormula && formula.assumptions.length > 0) reasons.push(...formula.assumptions);
    if (!entry.active && formula.sources.length === 0) reasons.push("The production formula has no verified process-source citation.");
    reasons.push(...evaluateFormulaApplicability(
      formula.applicability?.conditions ?? [],
      (fieldKey) => confirmedFieldValue({ submission, result: analysisResult }, fieldKey),
    ));
    const formulaInputs: Record<string, FormulaInputValue> = {};
    for (const definition of formula.inputs) {
      const provided = confirmedInputs[definition.fieldKey];
      if (!provided) reasons.push(`Required customer-confirmed input '${definition.fieldKey}' is missing.`);
      else if (provided.unit !== definition.unit) reasons.push(`Input '${definition.fieldKey}' unit does not match the formula.`);
      else formulaInputs[definition.key] = provided;
    }
    const selectedRates = new Map<string, MappedRate>();
    const comparableRateSets = new Map<string, MappedRate[]>();
    for (const requirement of formula.rateRequirements) {
      const resolution = resolveRate(requirement, usableRates);
      if (resolution.kind === "conflict") reasons.push(resolution.reason);
      else if (resolution.kind === "missing") reasons.push(`No current verified rate matches '${requirement.itemDescription}' per ${requirement.unit}.`);
      else {
        const rank = { LOW: 1, MEDIUM: 2, HIGH: 3 } as const;
        if (rank[resolution.rate.confidence ?? "LOW"] < rank[policy.minimumConfidence]) {
          reasons.push(`Rate for '${requirement.itemDescription}' is below the configured confidence threshold.`);
        }
        selectedRates.set(requirement.key, resolution.rate);
        comparableRateSets.set(requirement.key, resolution.comparableRates);
      }
    }
    const rateValues: Record<string, FormulaRateValue> = {};
    const lowRateValues: Record<string, FormulaRateValue> = {};
    const highRateValues: Record<string, FormulaRateValue> = {};
    for (const [key, rate] of selectedRates) {
      const unit = marketUnitToFormula[rate.unit];
      if (!unit || unit !== formula.rateRequirements.find((item) => item.key === key)?.unit) {
        reasons.push(`Rate unit for '${key}' is unsupported or mismatched.`);
      } else {
        rateValues[key] = { amount: rate.amount, currency: rate.currency, unit };
        const comparable = comparableRateSets.get(key) ?? [rate];
        lowRateValues[key] = { amount: Math.min(...comparable.map((item) => item.amount)), currency: rate.currency, unit };
        highRateValues[key] = { amount: Math.max(...comparable.map((item) => item.amount)), currency: rate.currency, unit };
        componentCurrencies.add(rate.currency);
      }
    }
    let amount: number | null = null;
    let currency: string | null = null;
    if (reasons.length === 0) {
      try {
        const calculation = executePricingFormula({ formula, inputs: formulaInputs, rates: rateValues });
        amount = Math.round((calculation.amount + Number.EPSILON) * 100) / 100;
        currency = calculation.currency;
        componentCurrencies.add(currency);
      } catch (error) {
        reasons.push(error instanceof Error ? error.message : "The formula could not be evaluated safely.");
      }
    }
    if (amount !== null && amount > policy.maximumComponentCost) {
      reasons.push("Calculated component cost exceeds the configured sanity limit and needs staff review.");
      amount = null;
      currency = null;
    }
    const isCalculated = reasons.length === 0 && amount !== null && currency !== null;
    const methodNeedsReview = formulaStatus !== "VALIDATED";
    const temporaryHash = isTemporaryFormula
      ? entry.candidate?.temporaryHash ?? createHash("sha256").update(JSON.stringify({ formula, formulaInputs, rateValues })).digest("hex")
      : undefined;
    if ((isTemporaryFormula || isCurrentOrderPending) && formulaRecord && !previouslyWaitingFormulaIds.has(formulaRecord.id)) {
      await incrementFormulaWaitingOrders(formulaRecord.id);
    }
    const uncertaintyMargins = [
      ...(selectedRates.size ? [...selectedRates.values()].map((rate) => {
        const confidenceMargin = rate.confidence === "HIGH" ? policy.uncertaintyMargins.confidenceHigh : rate.confidence === "MEDIUM" ? policy.uncertaintyMargins.confidenceMedium : policy.uncertaintyMargins.confidenceLow;
        const verificationMargin = rate.verificationStatus === "VERIFIED" ? 0 : policy.uncertaintyMargins.unverifiedRate;
        const locationMargin = rate.locationMatch === "CITY" ? 0 : policy.uncertaintyMargins.locationFallback;
        const staleMargin = staleReasons.some((reason) => reason.includes(rate.item)) ? policy.uncertaintyMargins.staleRate : 0;
        return confidenceMargin + verificationMargin + locationMargin + staleMargin;
      }) : [policy.uncertaintyMargins.confidenceLow]),
      isTemporaryFormula || formulaStatus !== "VALIDATED" ? policy.uncertaintyMargins.unapprovedFormula : 0,
      formula.assumptions.length ? policy.uncertaintyMargins.assumptions : 0,
    ];
    const uncertaintyMargin = Math.min(2, Math.max(...uncertaintyMargins) + knowledgeStaleMargin);
    let sourceLow: number | null = null;
    let sourceHigh: number | null = null;
    if (amount !== null) {
      try {
        sourceLow = executePricingFormula({ formula, inputs: formulaInputs, rates: lowRateValues }).amount;
        sourceHigh = executePricingFormula({ formula, inputs: formulaInputs, rates: highRateValues }).amount;
      } catch { /* fall back to configured uncertainty margins */ }
    }
    const componentLow = amount === null ? null : Math.round((Math.min(sourceLow ?? amount, amount * Math.max(0, 1 - uncertaintyMargin)) + Number.EPSILON) * 100) / 100;
    const componentHigh = amount === null ? null : Math.round((Math.max(sourceHigh ?? amount, amount * (1 + uncertaintyMargin)) + Number.EPSILON) * 100) / 100;
    const uncertainties = [
      ...reasons,
      ...(isTemporaryFormula ? ["This estimate uses a temporary AI formula based on a pending formula; admin approval is required before it can be a final quotation."] : []),
      ...(isCurrentOrderPending ? ["This formula is pending admin approval; the current-order calculation is provisional."] : []),
    ];
    if (isCurrentOrderPending || isTemporaryFormula) uncertaintyDrivers.push("uses unverified/temporary AI formula");
    for (const rate of selectedRates.values()) {
      if (rate.verificationStatus !== "VERIFIED") {
        uncertainties.push(`Rate from ${rate.sourceName} is ${rate.verificationStatus.toLowerCase().replaceAll("_", " ")}.`);
        uncertaintyDrivers.push(`${rate.item} rate is not admin verified`);
      }
      if (rate.locationMatch !== "CITY") uncertaintyDrivers.push(`${rate.item} uses a ${rate.locationMatch.toLowerCase()} rate`);
      if (rate.confidence === "LOW") uncertaintyDrivers.push(`${rate.item} rate has low confidence`);
    }
    unresolved.push(...uncertainties.map((reason) => ({ componentKey: formula!.componentKey, reason })));
    calculatedComponents.push({
      componentKey: formula.componentKey,
      label: formula.componentLabel,
      description: entry.component.description,
      basis: entry.component.basis,
      ...(plannedComponents.find((item) => item.componentKey === entry.component.componentKey) ? {
        category: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)!.category,
        origin: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)!.origin,
        requirement: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)!.requirement,
        productionProcess: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)!.productionProcess,
        quantity: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)!.quantity.value,
        quantityUnit: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)!.quantity.unit,
        specifications: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)!.specifications,
        dependencies: plannedComponents.find((item) => item.componentKey === entry.component.componentKey)!.dependencies,
      } : { quantity: null, quantityUnit: null }),
      status: isCalculated && !methodNeedsReview ? "CALCULATED" : "NEEDS_REVIEW",
      amount,
      lowAmount: componentLow,
      highAmount: componentHigh,
      currency,
      calculationMethod: formulaRecord.calculationMethod,
      formulaKey: temporaryHash ? `temporary:${temporaryHash}` : formulaRecord.formulaKey,
      ...(!temporaryHash ? { formulaVersion: formulaRecord.version } : {}),
      formulaId: formulaRecord.id,
      formulaSnapshot: { formula, temporaryHash: temporaryHash ?? null, referencedFormulaId: isTemporaryFormula ? formulaRecord.id : null, inputs: formulaInputs, rates: rateValues },
      ...(isCalculated ? { calculationDetails: { expression: formula.expression, inputs: formulaInputs } } : {}),
      marketRateSources: [...new Map([...comparableRateSets.values()].flat().map((rate) => [rate.id, rate])).values()].map((rate) => ({
        sourceName: rate.sourceName,
        sourceUrl: rate.sourceUrl,
        amount: rate.amount,
        currency: rate.currency,
        unit: rate.unit,
        verificationStatus: rate.verificationStatus,
        locationMatch: rate.locationMatch,
        researchedAt: rate.researchedAt,
        confidence: rate.confidence ?? "LOW",
        specifications: rate.specifications,
      })),
      formulaSources: formula.sources,
      assumptions: formula.assumptions,
      uncertainties,
    });
    auditRows.push({
      analysisId: stored.id,
      formulaId: temporaryHash ? null : formulaRecord.id,
      formulaKey: temporaryHash ? `temporary:${temporaryHash}` : formulaRecord.formulaKey,
      formulaVersion: temporaryHash ? 0 : formulaRecord.version,
      componentKey: formula.componentKey,
      status: isCalculated && !methodNeedsReview ? "CALCULATED" : "NEEDS_REVIEW",
      amount,
      currency,
      inputs: formulaInputs,
      rates: [...selectedRates.values()].map((rate) => ({
        id: rate.id,
        sourceName: rate.sourceName,
        amount: rate.amount,
        currency: rate.currency,
        unit: rate.unit,
        verificationStatus: rate.verificationStatus,
        locationMatch: rate.locationMatch,
      })),
      unresolved: uncertainties,
      createdById: input.userId,
    });
    componentStates.push(isCalculated && !methodNeedsReview);
  }

  if (componentCurrencies.size > 1) {
    unresolved.push({ componentKey: "total", reason: "Cost components use different currencies; no exchange-rate conversion was applied." });
  }
  await persistAuditRows(auditRows, stored.id);
  const complete = componentStates.length > 0 && componentStates.every(Boolean) && componentCurrencies.size === 1;
  const { hasUnpriced, amount, lowAmount, highAmount, currency, uncertaintyPercent } = summarizePricingTotals({
    components: calculatedComponents,
    currencies: componentCurrencies,
  });
  const statuses = calculatedComponents.flatMap((component) => component.marketRateSources.map((rate) => rate.verificationStatus));
  const confidence = !complete ? "low" : statuses.some((status) => status !== "VERIFIED") ? "medium" : "high";
  const uncertaintyLevel = uncertaintyPercent === null ? "incomplete" : uncertaintyPercent <= policy.uncertaintyThresholds.low ? "low" : uncertaintyPercent <= policy.uncertaintyThresholds.medium ? "medium" : "high";
  const adminReviewRequired = !complete || statuses.some((status) => status !== "VERIFIED") || uncertaintyDrivers.length > 0;
  const result = {
    status: complete ? "CALCULATED" : "NEEDS_REVIEW",
    requirementsComplete: true,
    pricingReady: complete && !adminReviewRequired,
    adminReviewRequired,
    amount,
    lowAmount,
    highAmount,
    uncertaintyPercent,
    uncertaintyLevel,
    uncertaintyDrivers: [...new Set(uncertaintyDrivers)],
    currency,
    confidence,
    analysisId: stored.id,
    formulaVersion: "dynamic-formula-v1",
    retryable: hasUnpriced || calculatedComponents.length === 0,
    components: calculatedComponents,
    unresolved,
    marketResearchRunId,
  } satisfies RequirementPricingResult;
  const previous = await prisma.pricingEstimate.findFirst({
    where: { analysisId: stored.id }, orderBy: { version: "desc" }, select: { version: true, orderId: true },
  });
  const estimateVersion = (previous?.version ?? 0) + 1;
  const calculationSignature = createHash("sha256").update(JSON.stringify({ analysisId: stored.id, submission, analysisResult, result })).digest("hex");
  const formulaSnapshots = calculatedComponents.flatMap((component) => component.formulaKey ? [{ componentKey: component.componentKey, formulaKey: component.formulaKey, formulaId: component.formulaId ?? null, version: component.formulaVersion ?? null, snapshot: component.formulaSnapshot ?? null, sources: component.formulaSources }] : []);
  const rateSnapshots = calculatedComponents.flatMap((component) => component.marketRateSources.map((rate) => ({ componentKey: component.componentKey, ...rate })));
  const savedEstimate = await prisma.pricingEstimate.create({
    data: {
      analysisId: stored.id,
      orderId: previous?.orderId ?? null,
      createdById: input.userId,
      version: estimateVersion,
      status: result.pricingReady ? "COMPLETE" : hasUnpriced ? "PARTIAL" : "REVIEW_REQUIRED",
      pricingReady: result.pricingReady,
      adminReviewRequired: result.adminReviewRequired,
      currency,
      subtotal: amount,
      grandTotal: hasUnpriced ? null : amount,
      lowTotal: lowAmount,
      highTotal: highAmount,
      uncertaintyPercent,
      uncertaintyLevel,
      calculationSignature,
      result: result as unknown as import("@prisma/client").Prisma.InputJsonValue,
      formulaSnapshots: formulaSnapshots as unknown as import("@prisma/client").Prisma.InputJsonValue,
      rateSnapshots: rateSnapshots as unknown as import("@prisma/client").Prisma.InputJsonValue,
      unresolved: unresolved as unknown as import("@prisma/client").Prisma.InputJsonValue,
    },
    select: { id: true, version: true },
  });
  return { ...result, estimateId: savedEstimate.id, estimateVersion: savedEstimate.version };
}
