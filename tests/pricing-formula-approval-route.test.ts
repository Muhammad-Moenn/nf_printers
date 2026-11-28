import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDbUser: vi.fn(),
  review: vi.fn(),
  createVersion: vi.fn(),
  findMany: vi.fn(),
  findAnalysis: vi.fn(),
  findOrder: vi.fn(),
  updateOrders: vi.fn(),
  calculate: vi.fn(),
}));

vi.mock("@/app/actions/user_action", () => ({ GetDBUser: mocks.getDbUser }));
vi.mock("@/lib/data/pricing-formulas", () => ({
  reviewPricingFormula: mocks.review,
  createAdminFormulaVersion: mocks.createVersion,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    pricingEstimate: { findMany: mocks.findMany },
    printingRequirementAnalysis: { findUnique: mocks.findAnalysis },
    order: { findUnique: mocks.findOrder, updateMany: mocks.updateOrders },
  },
}));
vi.mock("@/lib/pricing/pricing-engine", () => ({ calculateRequirementPrice: mocks.calculate }));

import { PATCH } from "@/app/api/admin/pricing-formulas/[id]/route";

function request() {
  return new Request("https://printers.example/api/admin/pricing-formulas/formula-1", {
    method: "PATCH",
    headers: {
      origin: "https://printers.example",
      host: "printers.example",
      "content-type": "application/json",
    },
    body: JSON.stringify({ decision: "APPROVE" }),
  });
}

function estimate(index: number, formulaId: string | null) {
  return {
    id: `estimate-${String(index).padStart(3, "0")}`,
    analysisId: `analysis-${index}`,
    orderId: `order-${index}`,
    formulaSnapshots: formulaId ? [{ formulaId }] : [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDbUser.mockResolvedValue({ id: "admin-1", role: "ADMIN" });
  mocks.review.mockResolvedValue({ kind: "updated", status: "VALIDATED" });
  mocks.findAnalysis.mockResolvedValue({ userId: "customer-1" });
  mocks.findOrder.mockResolvedValue({ pricingFeatures: { dynamicPricing: {} } });
  mocks.updateOrders.mockResolvedValue({ count: 1 });
  mocks.calculate.mockResolvedValue({
    amount: 100,
    currency: "PKR",
    status: "CALCULATED",
    requirementsComplete: true,
    pricingReady: true,
    adminReviewRequired: false,
    estimateId: "estimate-new",
    estimateVersion: 2,
    lowAmount: 90,
    highAmount: 110,
    uncertaintyPercent: 10,
    uncertaintyDrivers: [],
    unresolved: [],
    components: [],
  });
});

describe("pricing formula approval reprice queue", () => {
  it("scans every pending estimate page and reprices linked orders", async () => {
    const firstPage = Array.from({ length: 250 }, (_, index) => estimate(index, null));
    firstPage[249] = estimate(249, "formula-1");
    mocks.findMany
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce([estimate(250, "formula-1")]);

    const response = await PATCH(request(), { params: Promise.resolve({ id: "formula-1" }) });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, status: "VALIDATED", repricedOrderCount: 2 });
    expect(mocks.findMany).toHaveBeenCalledTimes(2);
    expect(mocks.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      cursor: { id: "estimate-249" },
      skip: 1,
    }));
    expect(mocks.calculate).toHaveBeenCalledTimes(2);
    expect(mocks.calculate).toHaveBeenCalledWith({ analysisId: "analysis-249", userId: "customer-1" });
    expect(mocks.calculate).toHaveBeenCalledWith({ analysisId: "analysis-250", userId: "customer-1" });
    expect(mocks.updateOrders).toHaveBeenCalledTimes(2);
  });

  it("rejects non-admin formula approval", async () => {
    mocks.getDbUser.mockResolvedValue({ id: "customer-1", role: "CUSTOMER" });

    const response = await PATCH(request(), { params: Promise.resolve({ id: "formula-1" }) });

    expect(response.status).toBe(403);
    expect(mocks.review).not.toHaveBeenCalled();
  });
});
