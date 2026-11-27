import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createMany: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    pricingCalculationAudit: { createMany: mocks.createMany },
  },
}));

import { recordPricingCalculationAudits } from "@/lib/data/pricing-audit";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createMany.mockResolvedValue({ count: 1 });
});

describe("pricing calculation audit persistence", () => {
  it("writes one audit row per calculated component", async () => {
    await recordPricingCalculationAudits([{
      analysisId: "analysis-1",
      formulaId: "formula-1",
      formulaKey: "document-printing:page-printing",
      formulaVersion: 2,
      componentKey: "page-printing",
      status: "CALCULATED",
      amount: 12.5,
      currency: "PKR",
      inputs: { pages: { value: 10, unit: "page" } },
      rates: [{ id: "rate-1", amount: 1.25, currency: "PKR", unit: "PAGE" }],
      unresolved: [],
      createdById: "user-1",
    }]);

    expect(mocks.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({
        analysisId: "analysis-1",
        formulaId: "formula-1",
        formulaVersion: 2,
        componentKey: "page-printing",
        status: "CALCULATED",
        currency: "PKR",
        amount: expect.anything(),
        inputs: expect.anything(),
        rates: expect.anything(),
        unresolved: [],
        createdById: "user-1",
      })],
    });
  });

  it("skips the write when there are no components", async () => {
    await recordPricingCalculationAudits([]);
    expect(mocks.createMany).not.toHaveBeenCalled();
  });
});
