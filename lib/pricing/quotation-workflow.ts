import { z } from "zod";

import { adminQuoteComponentEditSchema, pricingBreakdownItemSchema, pricingBreakdownSchema, type PricingBreakdownItem } from "@/app/schemas/pricing-breakdown";

export const productionComponentEditSchema = z.object({
  action: z.enum(["ADDED", "REMOVED", "UPDATED"]),
  componentKey: z.string().trim().max(80).nullable(),
  componentLabel: z.string().trim().min(1).max(180),
  changedFields: z.array(z.string().max(80)).max(30),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
}).strict();

export const productionRequirementReviewSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  reviewerId: z.string().min(1),
  reviewedAt: z.string().datetime(),
  reason: z.string().trim().min(5).max(500),
  requirementsSnapshot: z.unknown(),
  componentEdits: z.array(productionComponentEditSchema).max(40).optional(),
}).strict();

export type ProductionRequirementReview = z.infer<typeof productionRequirementReviewSchema>;

export const quoteDecisionSchema = z.enum([
  "APPROVED",
  "OVERRIDDEN",
  "COMPONENT_ADJUSTED",
  "ESTIMATE_UPDATED",
  "CUSTOMER_ACCEPTED",
  "CUSTOMER_REJECTED",
  "REVISION_REQUESTED",
]);

export const quoteHistoryEntrySchema = z.object({
  decision: quoteDecisionSchema,
  amount: z.number().finite().nonnegative(),
  previousAmount: z.number().finite().nonnegative().nullable(),
  reason: z.string().max(500).nullable(),
  reviewedAt: z.string().datetime(),
  reviewerId: z.string().nullable(),
  quoteVersion: z.number().int().positive().optional(),
  breakdown: pricingBreakdownSchema.optional(),
  componentAdjustments: z.array(z.object({
    componentKey: z.string().nullable(),
    componentLabel: z.string().min(1).max(180),
    previousAmount: z.number().finite().nonnegative().nullable(),
    amount: z.number().finite().nonnegative(),
    reason: z.string().max(500),
  }).strict()).max(20).optional(),
  componentEdits: z.array(productionComponentEditSchema).max(40).optional(),
}).strict();

export const quoteWorkflowSchema = z.object({
  version: z.number().int().positive(),
  status: z.enum(["SENT", "ACCEPTED", "REJECTED", "REVISION_REQUESTED", "SUPERSEDED"]),
  amount: z.number().finite().positive(),
  breakdown: pricingBreakdownSchema.nullable(),
  sentAt: z.string().datetime(),
  respondedAt: z.string().datetime().nullable(),
  responseNote: z.string().max(500).nullable(),
}).strict();

export type QuoteHistoryEntry = z.infer<typeof quoteHistoryEntrySchema>;
export type QuoteWorkflow = z.infer<typeof quoteWorkflowSchema>;

export function asPricingFeatures(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function readQuoteWorkflow(value: unknown): QuoteWorkflow | null {
  const features = asPricingFeatures(value);
  const parsed = quoteWorkflowSchema.safeParse(features.currentQuote);
  return parsed.success ? parsed.data : null;
}

export function readProductionRequirementReview(value: unknown): ProductionRequirementReview | null {
  const features = asPricingFeatures(value);
  const parsed = productionRequirementReviewSchema.safeParse(features.productionRequirementReview);
  return parsed.success ? parsed.data : null;
}

export function quoteRequirementApprovalError(value: unknown) {
  const features = asPricingFeatures(value);
  const dynamicPricing = features.dynamicPricing;
  if (!dynamicPricing || typeof dynamicPricing !== "object" || Array.isArray(dynamicPricing)) return null;
  const review = readProductionRequirementReview(value);
  if (review?.decision === "REJECTED") return "Production requirements were rejected. Update and approve them before sending a quotation.";
  if (review?.decision === "APPROVED") return null;
  const currentQuote = readQuoteWorkflow(value);
  if (currentQuote && currentQuote.status !== "SUPERSEDED") return null;
  return "Approve the production requirements before sending the first quotation.";
}

export type PricingFormulaReadiness = {
  id: string;
  status: string;
  expiresAt: Date | null;
};

export function formulaApprovalError(
  breakdown: PricingBreakdownItem[] | null | undefined,
  formulas: PricingFormulaReadiness[],
) {
  const formulaIds = [...new Set((breakdown ?? []).flatMap((item) => item.formulaId ? [item.formulaId] : []))];
  if (formulaIds.length === 0) return null;
  const byId = new Map(formulas.map((formula) => [formula.id, formula]));
  const now = Date.now();
  const blocked = formulaIds.some((formulaId) => {
    const formula = byId.get(formulaId);
    if (!formula) return true;
    if (formula.status !== "VALIDATED") return true;
    return formula.expiresAt !== null && formula.expiresAt.getTime() <= now;
  });
  return blocked
    ? "Approve the pricing formula and re-price this order before sending the quotation."
    : null;
}

export function readQuoteHistory(value: unknown): QuoteHistoryEntry[] {
  const features = asPricingFeatures(value);
  if (!Array.isArray(features.quoteHistory)) return [];
  return features.quoteHistory.flatMap((entry) => {
    const parsed = quoteHistoryEntrySchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

export function nextQuoteVersion(value: unknown) {
  const history = readQuoteHistory(value);
  const versions = history.flatMap((entry) => entry.quoteVersion ? [entry.quoteVersion] : []);
  const current = readQuoteWorkflow(value)?.version ?? 0;
  return Math.max(current, ...versions, 0) + 1;
}

export function quoteTotalFromComponents(amounts: number[]) {
  if (amounts.length === 0 || amounts.some((amount) => !Number.isFinite(amount) || amount < 0)) {
    return null;
  }
  const total = Math.round((amounts.reduce((sum, amount) => sum + amount, 0) + Number.EPSILON) * 100) / 100;
  return total > 0 ? total : null;
}

export function mergeAdminQuoteComponentEdits(original: PricingBreakdownItem[], proposedValue: unknown) {
  const parsed = z.array(adminQuoteComponentEditSchema).max(20).safeParse(proposedValue);
  if (!parsed.success) return null;
  const originalByKey = new Map(original.flatMap((item) => item.componentKey ? [[item.componentKey, item] as const] : []));
  const now = new Date().toISOString();
  const merged = parsed.data.map((item) => {
    const previous = item.componentKey ? originalByKey.get(item.componentKey) : undefined;
    const itemFields = item as unknown as Record<string, unknown>;
    const previousFields = previous as unknown as Record<string, unknown> | undefined;
    const fields = ["label", "description", "basis", "category", "origin", "requirement", "productionProcess", "quantity", "quantityUnit", "specifications", "dependencies", "amount", "currency", "calculationMethod", "marketRateSources", "assumptions", "uncertainties"] as const;
    const changedFields: string[] = previous ? fields.filter((field) => JSON.stringify(previousFields?.[field]) !== JSON.stringify(itemFields[field])) : ["component"];
    const calculationInputsChanged = changedFields.some((field) => ["quantity", "quantityUnit", "specifications", "productionProcess", "calculationMethod", "category", "marketRateSources", "amount"].includes(field));
    const rateEdited = changedFields.includes("marketRateSources");
    return pricingBreakdownItemSchema.parse({
      ...item,
      status: item.amount === null ? "NEEDS_REVIEW" : "CALCULATED",
      ...(previous ? {
        formulaKey: calculationInputsChanged ? undefined : previous.formulaKey,
        formulaVersion: calculationInputsChanged ? undefined : previous.formulaVersion,
        formulaId: calculationInputsChanged ? undefined : previous.formulaId,
        formulaSnapshot: calculationInputsChanged ? undefined : previous.formulaSnapshot,
        calculationDetails: calculationInputsChanged ? undefined : previous.calculationDetails,
        formulaSources: changedFields.includes("calculationMethod") ? [] : previous.formulaSources,
        lowAmount: calculationInputsChanged ? null : previous.lowAmount,
        highAmount: calculationInputsChanged ? null : previous.highAmount,
      } : {}),
      ...(rateEdited ? {
        marketRateSources: (item.marketRateSources ?? []).map((rate) => ({
          ...rate,
          verificationStatus: "ADMIN_VERIFIED",
          confidence: "HIGH",
          researchedAt: now,
        })),
      } : {}),
      ...(previous && calculationInputsChanged ? {
        assumptions: [...new Set([...(item.assumptions ?? []), "Admin reviewed the production inputs and final amount; original AI calculation remains in quote history."])],
      } : {}),
    });
  });
  const keys = merged.map((item, index) => item.componentKey ?? `index:${index}`);
  if (new Set(keys).size !== keys.length) return null;
  return merged;
}

export function applyQuoteComponentAmounts(
  original: PricingBreakdownItem[],
  amounts: number[],
  reason: string,
) {
  if (!original.length || original.length !== amounts.length || reason.trim().length < 5) return null;
  const total = quoteTotalFromComponents(amounts);
  if (total === null) return null;
  const breakdown = original.map((item, index) => ({
    ...item,
    amount: amounts[index],
    status: "CALCULATED" as const,
    uncertainties: [],
  }));
  const componentAdjustments = breakdown.flatMap((item, index) => {
    const previousAmount = original[index].amount;
    const amount = amounts[index];
    return previousAmount === amount ? [] : [{
      componentKey: item.componentKey ?? null,
      componentLabel: item.label,
      previousAmount,
      amount,
      reason: reason.trim(),
    }];
  });
  return { total, breakdown, componentAdjustments };
}

export function diffQuoteComponents(original: PricingBreakdownItem[], proposed: PricingBreakdownItem[]) {
  const previousByKey = new Map(original.map((item, index) => [item.componentKey ?? `index:${index}`, item]));
  const proposedByKey = new Map(proposed.map((item, index) => [item.componentKey ?? `index:${index}`, item]));
  const edits: z.infer<typeof productionComponentEditSchema>[] = [];
  const fields = ["label", "description", "basis", "category", "origin", "requirement", "productionProcess", "quantity", "quantityUnit", "specifications", "dependencies", "amount", "currency", "formulaKey", "formulaVersion", "formulaId", "formulaSnapshot", "calculationMethod", "marketRateSources", "formulaSources", "assumptions", "uncertainties", "lowAmount", "highAmount", "calculationDetails"] as const;
  for (const [key, before] of previousByKey) {
    const after = proposedByKey.get(key);
    if (!after) {
      edits.push({ action: "REMOVED", componentKey: before.componentKey ?? null, componentLabel: before.label, changedFields: ["component"], before, after: null });
      continue;
    }
    const changedFields = fields.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
    if (changedFields.length) edits.push({ action: "UPDATED", componentKey: after.componentKey ?? before.componentKey ?? null, componentLabel: after.label, changedFields: [...changedFields], before, after });
  }
  for (const [key, after] of proposedByKey) {
    if (!previousByKey.has(key)) edits.push({ action: "ADDED", componentKey: after.componentKey ?? null, componentLabel: after.label, changedFields: ["component"], before: null, after });
  }
  return edits;
}

export function applyQuoteComponentEdits(
  original: PricingBreakdownItem[],
  proposedValue: unknown,
) {
  const parsed = pricingBreakdownSchema.safeParse(proposedValue);
  if (!parsed.success || parsed.data.length === 0) return null;
  const proposed = parsed.data;
  const keys = proposed.map((item, index) => item.componentKey ?? `index:${index}`);
  if (new Set(keys).size !== keys.length) return null;
  const currencies = new Set(proposed.map((item) => item.currency).filter((currency): currency is string => Boolean(currency)));
  if (currencies.size > 1 || proposed.some((item) => item.amount === null)) return null;
  if (proposed.some((item) => item.currency && item.marketRateSources?.some((rate) => rate.currency !== item.currency))) return null;
  const total = quoteTotalFromComponents(proposed.map((item) => item.amount as number));
  if (total === null) return null;

  const previousByKey = new Map(original.map((item, index) => [item.componentKey ?? `index:${index}`, item]));
  const fields = ["label", "description", "basis", "category", "origin", "requirement", "productionProcess", "quantity", "quantityUnit", "specifications", "dependencies", "amount", "currency", "formulaKey", "formulaVersion", "formulaId", "formulaSnapshot", "calculationMethod", "marketRateSources", "formulaSources", "assumptions", "uncertainties", "lowAmount", "highAmount", "calculationDetails"] as const;
  const componentEdits = diffQuoteComponents(original, proposed);
  const now = new Date().toISOString();
  const breakdown = proposed.map((item, index) => {
    const key = item.componentKey ?? `index:${index}`;
    const previous = previousByKey.get(key);
    if (!previous) return { ...item, status: "CALCULATED" as const };
    const changedFields = fields.filter((field) => JSON.stringify(previous[field]) !== JSON.stringify(item[field]));
    if (!changedFields.length) return { ...item, status: "CALCULATED" as const };
    const rateEdited = changedFields.includes("marketRateSources");
    const calculationInputsEdited = changedFields.some((field) => ["quantity", "quantityUnit", "specifications", "productionProcess", "calculationMethod", "category", "marketRateSources"].includes(field));
    return {
      ...item,
      status: "CALCULATED" as const,
      ...(rateEdited ? {
        marketRateSources: (item.marketRateSources ?? []).map((rate) => ({
          ...rate,
          verificationStatus: "ADMIN_VERIFIED",
          confidence: "HIGH",
          researchedAt: now,
        })),
      } : {}),
      ...(calculationInputsEdited ? {
        formulaKey: undefined,
        formulaVersion: undefined,
        formulaId: undefined,
        formulaSnapshot: undefined,
        ...(changedFields.includes("calculationMethod") ? { formulaSources: [] } : {}),
        uncertainties: [...new Set([...(item.uncertainties ?? []), "Final amount and/or production inputs were manually reviewed by an admin; the original AI calculation is retained in quote history."])],
      } : {}),
    };
  });
  return { total, breakdown, componentEdits };
}

export function appendQuoteEvent(
  value: unknown,
  entry: QuoteHistoryEntry,
  currentQuote?: QuoteWorkflow,
) {
  const features = asPricingFeatures(value);
  const history = readQuoteHistory(value);
  const next: Record<string, unknown> = {
    ...features,
    quoteHistory: [...history, entry],
  };
  if (currentQuote) next.currentQuote = currentQuote;
  return next;
}

export function supersedeCurrentQuote(value: unknown) {
  const features = asPricingFeatures(value);
  const quote = readQuoteWorkflow(value);
  if (!quote || quote.status === "SUPERSEDED") return features;
  return {
    ...features,
    currentQuote: { ...quote, status: "SUPERSEDED" as const },
  };
}

export function createSentQuote(input: {
  currentFeatures: unknown;
  decision: "APPROVED" | "OVERRIDDEN" | "COMPONENT_ADJUSTED";
  amount: number;
  previousAmount: number | null;
  reason: string | null;
  reviewedAt: Date;
  reviewerId: string;
  breakdown: PricingBreakdownItem[] | null;
  originalEstimate: number | null;
  originalBreakdown: PricingBreakdownItem[] | null;
  componentAdjustments?: QuoteHistoryEntry["componentAdjustments"];
  componentEdits?: QuoteHistoryEntry["componentEdits"];
}) {
  const version = nextQuoteVersion(input.currentFeatures);
  const reviewedAt = input.reviewedAt.toISOString();
  const entry = quoteHistoryEntrySchema.parse({
    decision: input.decision,
    amount: input.amount,
    previousAmount: input.previousAmount,
    reason: input.reason,
    reviewedAt,
    reviewerId: input.reviewerId,
    quoteVersion: version,
    breakdown: input.breakdown ?? undefined,
    componentAdjustments: input.componentAdjustments,
    componentEdits: input.componentEdits,
  });
  const features = asPricingFeatures(input.currentFeatures);
  const withOriginal = features.originalAiEstimate
    ? features
    : {
        ...features,
        originalAiEstimate: {
          amount: input.originalEstimate,
          breakdown: input.originalBreakdown,
          capturedAt: reviewedAt,
        },
      };
  const status: QuoteWorkflow["status"] = "SENT";
  const currentQuote = quoteWorkflowSchema.parse({
    version,
    status,
    amount: input.amount,
    breakdown: input.breakdown,
    sentAt: reviewedAt,
    respondedAt: null,
    responseNote: null,
  });
  return appendQuoteEvent(withOriginal, entry, currentQuote);
}

export function recordCustomerQuoteDecision(input: {
  currentFeatures: unknown;
  decision: "CUSTOMER_ACCEPTED" | "CUSTOMER_REJECTED" | "REVISION_REQUESTED";
  note: string | null;
  customerId: string;
  now: Date;
}) {
  const current = readQuoteWorkflow(input.currentFeatures);
  if (!current) return { success: false as const, error: "No active quotation is available." };
  if (current.status !== "SENT") {
    return { success: false as const, error: "This quotation has already received a response." };
  }
  const respondedAt = input.now.toISOString();
  const status = input.decision === "CUSTOMER_ACCEPTED"
    ? "ACCEPTED" as const
    : input.decision === "CUSTOMER_REJECTED"
      ? "REJECTED" as const
      : "REVISION_REQUESTED" as const;
  const entry = quoteHistoryEntrySchema.parse({
    decision: input.decision,
    amount: current.amount,
    previousAmount: null,
    reason: input.note,
    reviewedAt: respondedAt,
    reviewerId: input.customerId,
    quoteVersion: current.version,
    breakdown: current.breakdown ?? undefined,
  });
  const currentQuote = quoteWorkflowSchema.parse({
    ...current,
    status,
    respondedAt,
    responseNote: input.note,
  });
  return {
    success: true as const,
    features: appendQuoteEvent(input.currentFeatures, entry, currentQuote),
    quote: currentQuote,
  };
}
