import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  create: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: (callback: (tx: unknown) => unknown) => callback({
      pricingFormula: { findFirst: mocks.findFirst, create: mocks.create },
    }),
  },
}));

import { saveGeneratedFormula } from "@/lib/data/pricing-formulas";
import type { FormulaDefinition } from "@/lib/pricing/formula-contract";

const definition: FormulaDefinition = {
  componentKey: "page-printing",
  calculationPattern: "per_piece",
  processCharacteristics: ["printing per page"],
  steps: [{ sequence: 1, operation: "multiply", description: "Multiply pages by the cited printing rate.", sourceUrls: ["https://example.com/rates"] }],
  testCases: [
    { name: "basic", inputs: { pages: { value: 2, unit: "page" } }, rates: { printRate: { amount: 3, currency: "PKR", unit: "page" } }, expectedAmount: 6, expectedCurrency: "PKR" },
    { name: "larger", inputs: { pages: { value: 4, unit: "page" } }, rates: { printRate: { amount: 3, currency: "PKR", unit: "page" } }, expectedAmount: 12, expectedCurrency: "PKR" },
  ],
  componentLabel: "Page printing",
  description: "Printing cost per page.",
  inputs: [{ key: "pages", fieldKey: "pageCount", unit: "page", purpose: "Number of pages" }],
  rateRequirements: [{ key: "printRate", category: "PRINTING", itemDescription: "A4 page", unit: "page" }],
  expression: {
    op: "multiply",
    left: { op: "input", key: "pages" },
    right: { op: "rate", key: "printRate" },
  },
  assumptions: [],
  assumptionSources: [],
  sources: [{ name: "Rate source", url: "https://example.com/rates", evidence: "Listed page rate" }],
  applicability: { conditions: [{ fieldKey: "pageCount", operator: "MIN", value: 1 }] },
  outputUnit: "currency",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findFirst.mockResolvedValue({ version: 2 });
  mocks.create.mockResolvedValue({ id: "formula-3", status: "NEEDS_REVIEW" });
});

describe("generated formula persistence", () => {
  it("always stores a generated formula as NEEDS_REVIEW", async () => {
    await saveGeneratedFormula({
      formulaKey: "document-printing:page-printing",
      serviceKey: "document-printing",
      definition,
      sourceAnalysisId: "analysis-1",
      createdById: "user-1",
      linkedRateIds: ["rate-1"],
    });

    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "NEEDS_REVIEW",
        validatedAt: null,
        version: 3,
        formulaKey: "document-printing:page-printing",
        componentKey: "page-printing",
        serviceKey: "document-printing",
        applicability: { conditions: [{ fieldKey: "pageCount", operator: "MIN", value: 1 }] },
        inputSignature: expect.stringMatching(/^[a-f0-9]{64}$/),
        rateSignature: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    }));
  });

  it("retries after a concurrent version conflict", async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "5.22.0",
      meta: { target: ["formulaKey", "version"] },
    });
    mocks.findFirst
      .mockResolvedValueOnce({ version: 2 })
      .mockResolvedValueOnce({ version: 3 });
    mocks.create
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ id: "formula-4", status: "NEEDS_REVIEW" });

    await saveGeneratedFormula({
      formulaKey: "document-printing:page-printing",
      serviceKey: "document-printing",
      definition,
      sourceAnalysisId: "analysis-1",
      createdById: "user-1",
      linkedRateIds: [],
    });

    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ version: 4, status: "NEEDS_REVIEW" }),
    }));
  });
});
