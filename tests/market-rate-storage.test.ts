import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createMany: vi.fn(),
  createRun: vi.fn(),
  create: vi.fn(),
  findMany: vi.fn(),
  count: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  createEvent: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    marketRateObservation: {
      createMany: mocks.createMany,
      create: mocks.create,
      findMany: mocks.findMany,
      count: mocks.count,
    },
    marketRateResearchRun: { create: mocks.createRun },
    $transaction: mocks.transaction,
  },
}));

import { createInternalMarketRate, saveExternalMarketRates } from "@/lib/data/market-rates";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createMany.mockResolvedValue({ count: 1 });
  mocks.createRun.mockResolvedValue({ id: "run-1" });
  mocks.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => callback({
    marketRateObservation: { createMany: mocks.createMany },
    marketRateResearchRun: { create: mocks.createRun },
  }));
});

describe("market rate storage", () => {
  it("stores grounded external values as unverified observations with explicit unit provenance", async () => {
    const result = await saveExternalMarketRates({
      analysisId: "analysis-1",
      createdById: "customer-1",
      country: "Pakistan",
      city: "Lahore",
      serviceKey: "document-printing",
      searchedCategories: ["paper", "printing"],
      missingCategories: ["printing"],
      rates: [{
        category: "paper",
        item: "A4 80 GSM paper",
        specifications: { size: "A4", gsm: 80 },
        amount: 1250,
        currency: "PKR",
        unit: "ream",
        locationMatch: "city",
        locationNote: "Local listing",
        sourceUrl: "https://supplier.example/rates",
        evidence: "Price listed per ream",
        sourceName: "Supplier rates",
        verificationStatus: "UNVERIFIED_BENCHMARK",
      }],
    });

    const data = mocks.createMany.mock.calls[0][0].data[0];
    expect(result.savedCount).toBe(1);
    expect(result.runId).toBe("run-1");
    expect(mocks.createRun.mock.calls[0][0].data).toMatchObject({
      country: "Pakistan",
      city: "Lahore",
      searchedCategories: ["PAPER", "PRINTING"],
      missingCategories: ["PRINTING"],
      foundRateCount: 1,
    });
    expect(data).toMatchObject({
      sourceType: "EXTERNAL_BENCHMARK",
      sourceName: "Supplier rates",
      sourceUrl: "https://supplier.example/rates",
      country: "Pakistan",
      city: "Lahore",
      currency: "PKR",
      sourceUnit: "REAM",
      normalizedUnit: "REAM",
      normalizationMethod: "IDENTITY",
      locationMatch: "CITY",
      verificationStatus: "UNVERIFIED",
      analysisId: "analysis-1",
      createdById: "customer-1",
    });
    expect(data.amount.toString()).toBe("1250");
    expect(data.normalizedAmount.toString()).toBe("1250");
    expect(data.researchRunId).toBe("run-1");
    expect(data.expiresAt.getTime()).toBeGreaterThan(data.researchedAt.getTime());
  });

  it("keeps new internal supplier rates pending review", async () => {
    mocks.create.mockResolvedValue({ id: "rate-1", verificationStatus: "PENDING_REVIEW" });
    const result = await createInternalMarketRate({
      sourceName: "Local Paper Supplier",
      sourceUrl: "",
      category: "PAPER",
      item: "A4 80 GSM paper",
      specifications: {},
      country: "Pakistan",
      city: "Lahore",
      amount: 1250,
      currency: "PKR",
      unit: "REAM",
      validDays: 90,
      evidence: "Quotation Q-19, dated today",
    }, "admin-1");

    expect(result.verificationStatus).toBe("PENDING_REVIEW");
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({
      sourceType: "INTERNAL_SUPPLIER",
      verificationStatus: "PENDING_REVIEW",
      createdById: "admin-1",
      sourceUrl: null,
    });
  });
});
