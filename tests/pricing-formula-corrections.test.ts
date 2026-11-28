import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  createEvent: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: (callback: (tx: unknown) => unknown) => callback({
      pricingFormula: { findUnique: mocks.findUnique, update: mocks.update },
      pricingFormulaReviewEvent: { create: mocks.createEvent },
    }),
  },
}));

import { reviewPricingFormula } from "@/lib/data/pricing-formulas";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findUnique.mockResolvedValue({ id: "formula-1", status: "NEEDS_REVIEW" });
  mocks.update.mockResolvedValue({});
  mocks.createEvent.mockResolvedValue({});
});

describe("formula correction review", () => {
  it("requires correction notes", async () => {
    const result = await reviewPricingFormula({
      formulaId: "formula-1",
      reviewerId: "admin-1",
      decision: "REQUEST_CORRECTIONS",
    });
    expect(result).toEqual({ kind: "notes_required" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("clears the waiting-order count when a formula is approved", async () => {
    mocks.findUnique.mockResolvedValue({
      id: "formula-1",
      status: "NEEDS_REVIEW",
      componentKey: "paper-stock",
      componentLabel: "Paper stock",
      calculationPattern: "per_sheet",
      processCharacteristics: ["offset"],
      steps: [{ sequence: 1, operation: "multiply", description: "Multiply sheets by rate.", sourceUrls: ["https://example.com/paper"] }],
      testCases: [
        { name: "one", inputs: { sheets: { value: 10, unit: "sheet" } }, rates: { paper: { amount: 2, currency: "PKR", unit: "sheet" } }, expectedAmount: 20, expectedCurrency: "PKR" },
        { name: "two", inputs: { sheets: { value: 20, unit: "sheet" } }, rates: { paper: { amount: 2, currency: "PKR", unit: "sheet" } }, expectedAmount: 40, expectedCurrency: "PKR" },
      ],
      description: "Paper cost.",
      formula: { op: "multiply", left: { op: "input", key: "sheets" }, right: { op: "rate", key: "paper" } },
      inputSchema: [{ key: "sheets", fieldKey: "sheetCount", unit: "sheet", purpose: "Sheets" }],
      rateRequirements: [{ key: "paper", category: "PAPER", itemDescription: "A4 paper", unit: "sheet" }],
      outputUnit: "currency",
      assumptions: [],
      assumptionSources: [],
      sources: [{ name: "Paper guide", url: "https://example.com/paper", evidence: "Per-sheet pricing." }],
      applicability: { conditions: [] },
    });
    const result = await reviewPricingFormula({
      formulaId: "formula-1",
      reviewerId: "admin-1",
      decision: "APPROVE",
    });
    expect(result).toEqual({ kind: "updated", status: "VALIDATED" });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: "formula-1" },
      data: expect.objectContaining({ status: "VALIDATED", waitingOrders: 0 }),
    });
  });

  it("marks the version correction-requested and records reviewer notes", async () => {
    const result = await reviewPricingFormula({
      formulaId: "formula-1",
      reviewerId: "admin-1",
      decision: "REQUEST_CORRECTIONS",
      notes: "Use the supplied GSM and add the binding rate requirement.",
    });
    expect(result).toEqual({ kind: "updated", status: "CORRECTION_REQUESTED" });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: "formula-1" },
      data: { status: "CORRECTION_REQUESTED" },
    });
    expect(mocks.createEvent).toHaveBeenCalledWith({
      data: expect.objectContaining({
        formulaId: "formula-1",
        reviewerId: "admin-1",
        decision: "REQUEST_CORRECTIONS",
        notes: "Use the supplied GSM and add the binding rate requirement.",
      }),
    });
  });
});
