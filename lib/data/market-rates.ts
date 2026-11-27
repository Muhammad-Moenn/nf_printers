import "server-only";

import { MarketRateCategory, MarketRateLocationMatch, MarketRateUnit, Prisma } from "@prisma/client";

import type { createInternalMarketRateSchema, marketRateListQuerySchema } from "@/app/schemas/market-rates";
import type { MarketRateModelCategory, MarketResearchRate } from "@/lib/ai/requirements/market-research-schema";
import { prisma } from "@/lib/prisma";

type InternalRateInput = ReturnType<typeof createInternalMarketRateSchema.parse>;
type ListInput = ReturnType<typeof marketRateListQuerySchema.parse>;

const unitMap: Record<MarketResearchRate["unit"], MarketRateUnit> = {
  kg: "KG", ream: "REAM", sheet: "SHEET", copy: "COPY", page: "PAGE",
  m2: "SQUARE_METER", job: "JOB", meter: "METER", pack: "PACK", set: "SET",
};
const categoryMap: Record<MarketResearchRate["category"], MarketRateCategory> = {
  paper: "PAPER", printing: "PRINTING", binding: "BINDING", lamination: "LAMINATION",
  cutting: "CUTTING", other_finishing: "OTHER_FINISHING",
};
const locationMatchMap: Record<MarketResearchRate["locationMatch"], MarketRateLocationMatch> = {
  city: "CITY", country: "COUNTRY", broader_region: "BROADER_REGION",
};

function rateExpiry(researchedAt: Date, days = 90) {
  const expiresAt = new Date(researchedAt);
  expiresAt.setUTCDate(expiresAt.getUTCDate() + days);
  return expiresAt;
}

export async function saveExternalMarketRates(input: {
  analysisId?: string;
  createdById: string;
  country: string;
  city: string;
  serviceKey: string;
  searchedCategories: MarketRateModelCategory[];
  missingCategories: MarketRateModelCategory[];
  rates: MarketResearchRate[];
}) {
  const researchedAt = new Date();
  const missing = input.missingCategories.map((category) => categoryMap[category]);
  const searched = input.searchedCategories.map((category) => categoryMap[category]);
  return prisma.$transaction(async (tx) => {
    const run = await tx.marketRateResearchRun.create({
      data: {
        ...(input.analysisId ? { analysisId: input.analysisId } : {}),
        createdById: input.createdById,
        country: input.country.slice(0, 120),
        city: input.city.slice(0, 120),
        serviceKey: input.serviceKey.slice(0, 120),
        searchedCategories: searched,
        missingCategories: missing,
        foundRateCount: input.rates.length,
        searchedAt: researchedAt,
      },
      select: { id: true },
    });
    if (input.rates.length === 0) return { runId: run.id, savedCount: 0 };
    const result = await tx.marketRateObservation.createMany({
      data: input.rates.map((rate) => ({
        sourceType: "EXTERNAL_BENCHMARK" as const,
        sourceName: rate.sourceName.slice(0, 180),
        sourceUrl: rate.sourceUrl,
        category: categoryMap[rate.category],
        item: rate.item.slice(0, 240),
        specifications: rate.specifications as Prisma.InputJsonValue,
        country: input.country.slice(0, 120),
        city: input.city.slice(0, 120),
        amount: new Prisma.Decimal(rate.amount),
        currency: rate.currency,
        sourceUnit: unitMap[rate.unit],
        normalizedAmount: new Prisma.Decimal(rate.amount),
        normalizedUnit: unitMap[rate.unit],
        normalizationMethod: "IDENTITY",
        locationMatch: locationMatchMap[rate.locationMatch],
        locationNote: rate.locationNote.slice(0, 500),
        evidence: rate.evidence.slice(0, 1000),
        confidence: rate.confidence,
        verificationStatus: "UNVERIFIED" as const,
        researchedAt,
        expiresAt: rateExpiry(researchedAt),
        ...(input.analysisId ? { analysisId: input.analysisId } : {}),
        researchRunId: run.id,
        createdById: input.createdById,
      })),
    });
    return { runId: run.id, savedCount: result.count };
  });
}

export async function createInternalMarketRate(input: InternalRateInput, createdById: string) {
  const researchedAt = input.researchedAt ? new Date(input.researchedAt) : new Date();
  return prisma.marketRateObservation.create({
    data: {
      sourceType: "INTERNAL_SUPPLIER",
      sourceName: input.sourceName,
      sourceUrl: input.sourceUrl || null,
      category: input.category,
      item: input.item,
      specifications: input.specifications as Prisma.InputJsonValue,
      country: input.country,
      city: input.city,
      amount: new Prisma.Decimal(input.amount),
      currency: input.currency,
      sourceUnit: input.unit,
      normalizedAmount: new Prisma.Decimal(input.amount),
      normalizedUnit: input.unit,
      normalizationMethod: "IDENTITY",
      locationMatch: "CITY",
      locationNote: "Internal supplier rate entered by an administrator.",
      evidence: input.evidence || null,
      confidence: input.confidence,
      verificationStatus: "PENDING_REVIEW",
      researchedAt,
      expiresAt: rateExpiry(researchedAt, input.validDays),
      createdById,
    },
    select: { id: true, verificationStatus: true },
  });
}

export async function listMarketRates(input: ListInput) {
  const pageSize = 25;
  const location = input.location?.trim();
  const where: Prisma.MarketRateObservationWhereInput = {
    ...(input.sourceType ? { sourceType: input.sourceType } : {}),
    ...(input.status ? { verificationStatus: input.status } : {}),
    ...(location ? {
      OR: [
        { city: { contains: location, mode: "insensitive" } },
        { country: { contains: location, mode: "insensitive" } },
      ],
    } : {}),
  };
  const runWhere: Prisma.MarketRateResearchRunWhereInput = {
    missingCategories: { isEmpty: false },
    ...(location ? {
      OR: [
        { city: { contains: location, mode: "insensitive" } },
        { country: { contains: location, mode: "insensitive" } },
      ],
    } : {}),
  };
  const [items, total, missingRuns] = await Promise.all([
    prisma.marketRateObservation.findMany({
      where,
      orderBy: [{ researchedAt: "desc" }, { createdAt: "desc" }],
      skip: (input.page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, sourceType: true, sourceName: true, sourceUrl: true,
        category: true, item: true, country: true, city: true,
        amount: true, currency: true, sourceUnit: true, normalizedAmount: true,
        normalizedUnit: true, normalizationMethod: true, locationMatch: true,
        locationNote: true, evidence: true, confidence: true,
        specifications: true,
        verificationStatus: true, researchedAt: true, expiresAt: true,
        createdAt: true,
        reviewEvents: {
          orderBy: { createdAt: "desc" }, take: 1,
          select: { decision: true, notes: true, createdAt: true, reviewer: { select: { firstName: true, lastName: true } } },
        },
      },
    }),
    prisma.marketRateObservation.count({ where }),
    prisma.marketRateResearchRun.findMany({
      where: runWhere,
      orderBy: { searchedAt: "desc" },
      take: 10,
      select: {
        id: true, country: true, city: true, serviceKey: true,
        searchedCategories: true, missingCategories: true,
        foundRateCount: true, searchedAt: true,
      },
    }),
  ]);
  return {
    items: items.map((item) => ({
      ...item,
      amount: item.amount.toString(),
      normalizedAmount: item.normalizedAmount?.toString() ?? null,
      researchedAt: item.researchedAt.toISOString(),
      expiresAt: item.expiresAt?.toISOString() ?? null,
      createdAt: item.createdAt.toISOString(),
      expired: item.expiresAt ? item.expiresAt.getTime() <= Date.now() : false,
    })),
    page: input.page,
    pageSize,
    total,
    missingRuns: missingRuns.map((run) => ({ ...run, searchedAt: run.searchedAt.toISOString() })),
  };
}

export async function reviewMarketRate(input: {
  observationId: string;
  reviewerId: string;
  decision: "VERIFY_INTERNAL_RATE" | "ACCEPT_AS_BENCHMARK" | "REJECT" | "REQUEST_REVERIFICATION";
  notes?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const rate = await tx.marketRateObservation.findUnique({
      where: { id: input.observationId },
      select: { id: true, sourceType: true, verificationStatus: true, expiresAt: true },
    });
    if (!rate) return { kind: "not_found" as const };
    if (input.decision === "VERIFY_INTERNAL_RATE" && (rate.sourceType !== "INTERNAL_SUPPLIER" || rate.verificationStatus !== "PENDING_REVIEW")) return { kind: "invalid_decision" as const };
    if (input.decision === "ACCEPT_AS_BENCHMARK" && (rate.sourceType !== "EXTERNAL_BENCHMARK" || !["UNVERIFIED", "PENDING_REVIEW"].includes(rate.verificationStatus))) return { kind: "invalid_decision" as const };
    if (input.decision === "VERIFY_INTERNAL_RATE" && rate.expiresAt && rate.expiresAt.getTime() <= Date.now()) return { kind: "expired" as const };

    const status = input.decision === "VERIFY_INTERNAL_RATE" ? "VERIFIED"
      : input.decision === "ACCEPT_AS_BENCHMARK" ? "REVIEWED_BENCHMARK"
        : input.decision === "REQUEST_REVERIFICATION" ? "PENDING_REVIEW" : "REJECTED";
    await tx.marketRateObservation.update({ where: { id: rate.id }, data: { verificationStatus: status } });
    await tx.marketRateReviewEvent.create({
      data: {
        observationId: rate.id,
        reviewerId: input.reviewerId,
        decision: input.decision,
        notes: input.notes,
      },
    });
    return { kind: "updated" as const, status };
  });
}
