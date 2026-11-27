import "server-only";

import { Prisma } from "@prisma/client";

import type { FormulaDefinition } from "@/lib/pricing/formula-contract";
import { executePricingFormula } from "@/lib/pricing/formula-engine";
import { formulaDefinitionSchema } from "@/lib/pricing/formula-contract";
import { evaluateFormulaApplicability } from "@/lib/pricing/applicability";
import { getFormulaSignatures } from "@/lib/pricing/formula-signatures";
import { validateFormulaDefinition } from "@/lib/pricing/formula-validation";
import { prisma } from "@/lib/prisma";

const PRICING_RATE_STATUSES = ["VERIFIED", "REVIEWED_BENCHMARK", "UNVERIFIED", "PENDING_REVIEW"] as const;
const approvedPatternCache = new Map<string, { expiresAt: number; rows: Awaited<ReturnType<typeof queryPatternFormulas>> }>();

function queryPatternFormulas(input: { calculationPattern: string; processSignature: string }, statuses?: string[]) {
  return prisma.pricingFormula.findMany({
    where: {
      calculationPattern: input.calculationPattern,
      processSignature: input.processSignature,
      ...(statuses ? { status: { in: statuses as never[] } } : {}),
    },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    take: 30,
    select: {
      id: true, formulaKey: true, version: true, componentKey: true, componentLabel: true,
      serviceKey: true, status: true, calculationMethod: true, formula: true, inputSchema: true,
      rateRequirements: true, outputCurrency: true, outputUnit: true, assumptions: true, assumptionSources: true,
      sources: true, applicability: true, inputSignature: true, rateSignature: true,
      processSignature: true, calculationPattern: true, steps: true, testCases: true,
      processCharacteristics: true, description: true,
      validationResults: true, previousVersionId: true, rejectionReason: true, waitingOrders: true,
      sourceAnalysisId: true, expiresAt: true,
    },
  });
}

export function invalidateApprovedPatternFormulaCache() {
  approvedPatternCache.clear();
}

/** Indexed registry lookup. Reuse eligibility is checked against the live order after parsing. */
export async function listFormulaPatternCandidates(input: { calculationPattern: string; processSignature: string }) {
  const key = `${input.calculationPattern}:${input.processSignature}`;
  let cached = approvedPatternCache.get(key);
  if (!cached || cached.expiresAt <= Date.now()) {
    const rows = await queryPatternFormulas(input, ["VALIDATED"]);
    cached = { rows, expiresAt: Date.now() + 60_000 };
    approvedPatternCache.set(key, cached);
    if (approvedPatternCache.size > 500) approvedPatternCache.delete(approvedPatternCache.keys().next().value!);
  }
  const otherStatuses = await queryPatternFormulas(input, ["NEEDS_REVIEW", "REJECTED", "CORRECTION_REQUESTED"]);
  return [...cached.rows, ...otherStatuses].sort((left, right) => right.version - left.version);
}

export async function listPricingRateCandidates(location: { city: string; country: string }) {
  const now = new Date();
  const rows = await prisma.marketRateObservation.findMany({
    where: {
      country: { equals: location.country, mode: "insensitive" },
      verificationStatus: { in: [...PRICING_RATE_STATUSES] },
      AND: [{ OR: [
        { city: { equals: location.city, mode: "insensitive" }, locationMatch: "CITY" },
        { locationMatch: { in: ["COUNTRY", "BROADER_REGION"] } },
      ] }],
    },
    orderBy: [{ researchedAt: "desc" }, { createdAt: "desc" }],
    take: 500,
    select: {
      id: true, sourceType: true, sourceName: true, sourceUrl: true,
      category: true, item: true, country: true, city: true,
      amount: true, currency: true, sourceUnit: true, normalizedAmount: true,
      normalizedUnit: true, normalizationMethod: true, locationMatch: true,
      evidence: true, confidence: true, verificationStatus: true,
      specifications: true,
      researchedAt: true, expiresAt: true,
    },
  });
  return rows.map((rate) => ({
    ...rate,
    amount: rate.normalizedAmount?.toNumber() ?? rate.amount.toNumber(),
    unit: rate.normalizedUnit ?? rate.sourceUnit,
    researchedAt: rate.researchedAt.toISOString(),
    expiresAt: rate.expiresAt?.toISOString() ?? null,
  }));
}

export async function findReusableFormulas(serviceKey: string, componentKeys: string[]) {
  if (componentKeys.length === 0) return [];
  const where: Prisma.PricingFormulaWhereInput = {
    serviceKey,
    componentKey: { in: componentKeys },
    status: "VALIDATED",
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  };
  const groups = await prisma.pricingFormula.groupBy({
    by: ["componentKey", "status"],
    where,
    _max: { version: true },
  });
  if (groups.length === 0) return [];
  return prisma.pricingFormula.findMany({
    where: {
      serviceKey,
      OR: groups.map((group) => ({
        componentKey: group.componentKey,
        status: group.status,
        version: group._max.version ?? 0,
      })),
    },
    select: {
      id: true, formulaKey: true, version: true, componentKey: true,
      componentLabel: true, serviceKey: true, status: true, calculationMethod: true,
      formula: true, inputSchema: true, rateRequirements: true,
      outputCurrency: true, outputUnit: true, assumptions: true, sources: true,
      applicability: true, sourceAnalysisId: true, expiresAt: true,
    },
  });
}

type FormulaSearchSignature = {
  inputSignature: string;
  rateSignature: string;
};

function formulaMatchesCurrentOrder(
  row: Awaited<ReturnType<typeof findReusableFormulas>>[number],
  signature: FormulaSearchSignature,
  confirmedValues: Record<string, unknown>,
  analysisId: string,
) {
  try {
    const isApproved = row.status === "VALIDATED" && (!row.expiresAt || row.expiresAt.getTime() > Date.now());
    const isCurrentPending = row.status === "NEEDS_REVIEW" && row.sourceAnalysisId === analysisId;
    if (!isApproved && !isCurrentPending) return false;
    const definition = parseStoredFormula(row);
    const actualSignature = getFormulaSignatures(definition);
    return actualSignature.inputSignature === signature.inputSignature &&
      actualSignature.rateSignature === signature.rateSignature &&
      evaluateFormulaApplicability(
        definition.applicability?.conditions ?? [],
        (fieldKey) => confirmedValues[fieldKey],
      ).length === 0;
  } catch {
    return false;
  }
}

/** Bounded registry search. New signatures are filtered in SQL; legacy rows are
 * included in a small bounded compatibility window and checked before use. */
export async function searchApprovedFormulaMatches(input: {
  analysisId: string;
  serviceKey: string;
  componentKey: string;
  signature: FormulaSearchSignature;
  confirmedValues: Record<string, unknown>;
  limit?: number;
}) {
  const rows = await prisma.pricingFormula.findMany({
    where: {
      serviceKey: input.serviceKey,
      componentKey: input.componentKey,
      AND: [
        { OR: [
          { status: "VALIDATED", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
          { status: "NEEDS_REVIEW", sourceAnalysisId: input.analysisId },
        ] },
        { OR: [
        { inputSignature: input.signature.inputSignature, rateSignature: input.signature.rateSignature },
        { inputSignature: "", rateSignature: "" },
        ] },
      ],
    },
    orderBy: [{ version: "desc" }, { validatedAt: "desc" }],
    take: Math.min(Math.max(input.limit ?? 5, 1), 10) * 4,
    select: {
      id: true, formulaKey: true, version: true, componentKey: true,
      componentLabel: true, serviceKey: true, status: true, calculationMethod: true,
      formula: true, inputSchema: true, rateRequirements: true,
      outputCurrency: true, outputUnit: true, assumptions: true, sources: true,
      applicability: true, inputSignature: true, rateSignature: true, sourceAnalysisId: true, expiresAt: true,
    },
  });
  return rows
    .filter((row) => formulaMatchesCurrentOrder(row, input.signature, input.confirmedValues, input.analysisId))
    .sort((left, right) =>
      Number(right.status === "VALIDATED") - Number(left.status === "VALIDATED") ||
      right.version - left.version,
    )
    .slice(0, Math.min(Math.max(input.limit ?? 5, 1), 10));
}

/** Indexed, product-independent lookup by calculation pattern and exact signatures. */
export async function findPatternFormulaCandidates(input: {
  calculationPattern: string;
  processSignature: string;
  inputSignature: string;
  rateSignature: string;
  analysisId: string;
}) {
  return prisma.pricingFormula.findMany({
    where: {
      calculationPattern: input.calculationPattern,
      processSignature: input.processSignature,
      inputSignature: input.inputSignature,
      rateSignature: input.rateSignature,
      OR: [
        { status: { in: ["VALIDATED", "NEEDS_REVIEW", "REJECTED"] } },
      ],
      NOT: { status: "RETIRED" },
    },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    take: 10,
    select: {
      id: true, formulaKey: true, version: true, componentKey: true,
      componentLabel: true, serviceKey: true, status: true, calculationMethod: true,
      formula: true, inputSchema: true, rateRequirements: true,
      outputCurrency: true, outputUnit: true, assumptions: true, sources: true,
      applicability: true, inputSignature: true, rateSignature: true, sourceAnalysisId: true, expiresAt: true,
      calculationPattern: true, processSignature: true, steps: true, testCases: true,
      validationResults: true, previousVersionId: true, rejectionReason: true, waitingOrders: true,
    },
  }).then((rows) => rows.filter((row) => row.status !== "NEEDS_REVIEW" || row.sourceAnalysisId !== input.analysisId));
}

export async function incrementFormulaWaitingOrders(formulaId: string) {
  return prisma.pricingFormula.update({ where: { id: formulaId }, data: { waitingOrders: { increment: 1 } }, select: { waitingOrders: true } });
}

export async function findCurrentAnalysisPendingFormula(input: {
  analysisId: string;
  serviceKey: string;
  componentKey: string;
  signature: FormulaSearchSignature;
  confirmedValues: Record<string, unknown>;
}) {
  const rows = await prisma.pricingFormula.findMany({
    where: {
      sourceAnalysisId: input.analysisId,
      serviceKey: input.serviceKey,
      componentKey: input.componentKey,
      status: "NEEDS_REVIEW",
    },
    orderBy: { version: "desc" },
    take: 5,
    select: {
      id: true, formulaKey: true, version: true, componentKey: true,
      componentLabel: true, serviceKey: true, status: true, calculationMethod: true,
      formula: true, inputSchema: true, rateRequirements: true,
      outputCurrency: true, outputUnit: true, assumptions: true, sources: true,
      applicability: true, inputSignature: true, rateSignature: true, sourceAnalysisId: true, expiresAt: true,
    },
  });
  return rows.find((row) => formulaMatchesCurrentOrder(row, input.signature, input.confirmedValues, input.analysisId)) ?? null;
}

export async function latestFormulaCorrectionNotes(input: { analysisId: string; componentKey: string }) {
  const formula = await prisma.pricingFormula.findFirst({
    where: { sourceAnalysisId: input.analysisId, componentKey: input.componentKey, status: "CORRECTION_REQUESTED" },
    orderBy: { version: "desc" },
    select: {
      reviewEvents: {
        where: { decision: "REQUEST_CORRECTIONS" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { notes: true },
      },
    },
  });
  return formula?.reviewEvents[0]?.notes ?? null;
}

export async function hasFreshMarketResearchRun(analysisId: string) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const run = await prisma.marketRateResearchRun.findFirst({
    where: { analysisId, searchedAt: { gte: thirtyDaysAgo } },
    select: { id: true },
  });
  return Boolean(run);
}

export async function latestMarketResearchRunId(analysisId: string) {
  const run = await prisma.marketRateResearchRun.findFirst({
    where: { analysisId },
    orderBy: { searchedAt: "desc" },
    select: { id: true },
  });
  return run?.id ?? null;
}

export async function saveGeneratedFormula(input: {
  formulaKey: string;
  serviceKey?: string | null;
  definition: FormulaDefinition;
  sourceAnalysisId?: string | null;
  createdById: string;
  linkedRateIds: string[];
  createdByKind?: "AI" | "ADMIN";
  previousVersionId?: string | null;
}) {
  const signatures = getFormulaSignatures(input.definition);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const latest = await tx.pricingFormula.findFirst({
          where: { formulaKey: input.formulaKey },
          orderBy: { version: "desc" },
          select: { id: true, version: true },
        });
        const version = (latest?.version ?? 0) + 1;
        return tx.pricingFormula.create({
          data: {
            formulaKey: input.formulaKey,
            version,
            componentKey: input.definition.componentKey,
            componentLabel: input.definition.componentLabel,
            serviceKey: input.serviceKey ?? null,
            status: "NEEDS_REVIEW",
            calculationMethod: "SAFE_EXPRESSION_V1",
            formula: input.definition.expression as unknown as Prisma.InputJsonValue,
            calculationPattern: input.definition.calculationPattern,
            processCharacteristics: input.definition.processCharacteristics as unknown as Prisma.InputJsonValue,
            description: input.definition.description,
            processSignature: signatures.processSignature,
            steps: input.definition.steps as unknown as Prisma.InputJsonValue,
            testCases: input.definition.testCases as unknown as Prisma.InputJsonValue,
            validationResults: validateFormulaDefinition(input.definition).result as unknown as Prisma.InputJsonValue,
            previousVersionId: latest?.id ?? input.previousVersionId ?? null,
            createdByKind: input.createdByKind ?? "AI",
            approvedById: null,
            approvedAt: null,
            rejectionReason: null,
            waitingOrders: 0,
            inputSchema: input.definition.inputs as unknown as Prisma.InputJsonValue,
            rateRequirements: input.definition.rateRequirements as unknown as Prisma.InputJsonValue,
            outputUnit: input.definition.outputUnit,
            assumptions: input.definition.assumptions as unknown as Prisma.InputJsonValue,
            assumptionSources: input.definition.assumptionSources as unknown as Prisma.InputJsonValue,
            sources: input.definition.sources as unknown as Prisma.InputJsonValue,
            applicability: input.definition.applicability as unknown as Prisma.InputJsonValue | undefined,
            inputSignature: signatures.inputSignature,
            rateSignature: signatures.rateSignature,
            sourceAnalysisId: input.sourceAnalysisId ?? null,
            createdById: input.createdById,
            validatedAt: null,
            marketRates: input.linkedRateIds.length > 0
              ? { connect: input.linkedRateIds.map((id) => ({ id })) }
              : undefined,
          },
        });
      });
    } catch (error) {
      if (attempt < 2 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        continue;
      }
      throw error;
    }
  }
  throw new Error("Unable to persist the generated pricing formula.");
}

export async function createAdminFormulaVersion(input: { formulaId: string; definition: unknown; adminId: string }) {
  const current = await prisma.pricingFormula.findUnique({ where: { id: input.formulaId }, select: { id: true, formulaKey: true, serviceKey: true } });
  if (!current) return null;
  const validation = validateFormulaDefinition(input.definition);
  if (!validation.result.valid || !validation.definition) return { invalid: true as const, validation: validation.result };
  const created = await saveGeneratedFormula({
    formulaKey: `pattern:${validation.definition.calculationPattern}:${getFormulaSignatures(validation.definition).processSignature}`.slice(0, 180),
    serviceKey: current.serviceKey,
    definition: validation.definition,
    sourceAnalysisId: null,
    createdById: input.adminId,
    createdByKind: "ADMIN",
    previousVersionId: current.id,
    linkedRateIds: [],
  });
  invalidateApprovedPatternFormulaCache();
  return { invalid: false as const, formulaId: created.id, version: created.version };
}

export function parseStoredFormula(record: {
  componentKey: string;
  componentLabel: string;
  formula: Prisma.JsonValue;
  inputSchema: Prisma.JsonValue;
  rateRequirements: Prisma.JsonValue;
  assumptions: Prisma.JsonValue;
  assumptionSources?: Prisma.JsonValue;
  sources: Prisma.JsonValue;
  applicability: Prisma.JsonValue;
  outputUnit: string;
  calculationPattern?: string;
  processCharacteristics?: Prisma.JsonValue;
  description?: string;
  steps?: Prisma.JsonValue;
  testCases?: Prisma.JsonValue;
}) {
  return formulaDefinitionSchema.parse({
    componentKey: record.componentKey,
    calculationPattern: record.calculationPattern ?? "per_piece",
    processCharacteristics: record.processCharacteristics ?? [],
    steps: record.steps ?? [],
    testCases: record.testCases ?? [],
    componentLabel: record.componentLabel,
    description: record.description || record.componentLabel,
    inputs: record.inputSchema,
    rateRequirements: record.rateRequirements,
    expression: record.formula,
    assumptions: record.assumptions,
    assumptionSources: record.assumptionSources ?? [],
    sources: record.sources,
    applicability: record.applicability ?? undefined,
    outputUnit: record.outputUnit,
  });
}

export async function listAdminPricingFormulas(page: number, status?: string) {
  const pageSize = 20;
  const where = status ? { status: status as "VALIDATED" | "NEEDS_REVIEW" | "CORRECTION_REQUESTED" | "REJECTED" | "RETIRED" } : {};
  const [items, total] = await Promise.all([
    prisma.pricingFormula.findMany({
      where,
      orderBy: [{ waitingOrders: "desc" }, { createdAt: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, formulaKey: true, version: true, componentKey: true,
        componentLabel: true, serviceKey: true, status: true,
        calculationMethod: true, formula: true, inputSchema: true,
        calculationPattern: true, processSignature: true, steps: true,
        testCases: true, validationResults: true, waitingOrders: true,
        processCharacteristics: true, description: true,
        rateRequirements: true, outputCurrency: true, outputUnit: true,
        assumptions: true, assumptionSources: true, sources: true, applicability: true, createdAt: true,
        reviewEvents: {
          orderBy: { createdAt: "desc" }, take: 1,
          select: { decision: true, notes: true, createdAt: true, reviewer: { select: { firstName: true, lastName: true } } },
        },
      },
    }),
    prisma.pricingFormula.count({ where }),
  ]);
  return {
    items: items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
    page,
    pageSize,
    total,
  };
}

export async function reviewPricingFormula(input: {
  formulaId: string;
  reviewerId: string;
  decision: "APPROVE" | "REJECT" | "RETIRE" | "REQUEST_CORRECTIONS";
  notes?: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const formula = await tx.pricingFormula.findUnique({
      where: { id: input.formulaId },
      select: {
        id: true, status: true, componentKey: true, componentLabel: true,
        formula: true, inputSchema: true, rateRequirements: true,
        outputUnit: true, assumptions: true, assumptionSources: true, sources: true, applicability: true,
      },
    });
    if (!formula) return { kind: "not_found" as const };
    if (input.decision === "REQUEST_CORRECTIONS" && (!input.notes || !input.notes.trim())) {
      return { kind: "notes_required" as const };
    }
    if (input.decision === "APPROVE") {
      if (formula.status !== "NEEDS_REVIEW") return { kind: "invalid_status" as const };
      try {
        const definition = parseStoredFormula(formula);
        const validation = validateFormulaDefinition(definition);
        if (!validation.result.valid) return { kind: "invalid_formula" as const, validation: validation.result };
        executePricingFormula({ formula: definition, inputs: definition.testCases[0].inputs, rates: definition.testCases[0].rates });
      } catch {
        return { kind: "invalid_formula" as const };
      }
    }
    if (input.decision !== "APPROVE" && formula.status !== "NEEDS_REVIEW" && input.decision !== "RETIRE") {
      return { kind: "invalid_status" as const };
    }
    const status = input.decision === "APPROVE" ? "VALIDATED"
      : input.decision === "REJECT" ? "REJECTED"
        : input.decision === "REQUEST_CORRECTIONS" ? "CORRECTION_REQUESTED"
          : "RETIRED";
    await tx.pricingFormula.update({
      where: { id: formula.id },
      data: {
        status,
        ...(input.decision === "APPROVE" ? { validatedAt: new Date(), approvedAt: new Date(), approvedById: input.reviewerId, waitingOrders: 0 } : {}),
        ...(input.decision === "REJECT" ? { rejectionReason: input.notes?.trim().slice(0, 1000) ?? null } : {}),
      },
    });
    await tx.pricingFormulaReviewEvent.create({
      data: { formulaId: formula.id, reviewerId: input.reviewerId, decision: input.decision, notes: input.notes },
    });
    return { kind: "updated" as const, status };
  });
  if (result.kind === "updated") invalidateApprovedPatternFormulaCache();
  return result;
}
