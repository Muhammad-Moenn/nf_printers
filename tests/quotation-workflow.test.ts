import { describe, expect, it } from "vitest";

import {
  applyQuoteComponentEdits,
  createSentQuote,
  formulaApprovalError,
  mergeAdminQuoteComponentEdits,
  quoteRequirementApprovalError,
  readQuoteHistory,
  readQuoteWorkflow,
  recordCustomerQuoteDecision,
} from "@/lib/pricing/quotation-workflow";

const baseComponents = [
  {
    componentKey: "inner-paper",
    label: "Inner paper",
    description: "Interior pages",
    category: "PAPER",
    productionProcess: "Offset printing",
    quantity: 100,
    quantityUnit: "sheet",
    specifications: [{ name: "GSM", value: "70", unit: "gsm" }],
    amount: 2500,
    currency: "PKR",
    formulaKey: "pattern:per_sheet:paper",
    formulaVersion: 1,
    formulaId: "formula-1",
    formulaSnapshot: { inputs: { sheets: 100 } },
    calculationMethod: "per_sheet",
    marketRateSources: [{
      sourceName: "Supplier rate",
      sourceUrl: "https://supplier.example/rate",
      amount: 25,
      currency: "PKR",
      unit: "ream",
      verificationStatus: "VERIFIED",
      locationMatch: "CITY",
      researchedAt: "2026-11-01T00:00:00.000Z",
    }],
    formulaSources: [{ name: "Process source", url: "https://industry.example/process", evidence: "Paper feed calculation" }],
    lowAmount: 2200,
    highAmount: 2800,
  },
  {
    componentKey: "cutting",
    label: "Cutting",
    amount: 300,
    currency: "PKR",
  },
];

describe("admin quotation review workflow", () => {
  it("audits component additions, removals, specification and rate corrections", () => {
    const result = applyQuoteComponentEdits(baseComponents, [
      {
        ...baseComponents[0],
        quantity: 110,
        amount: 2750,
        specifications: [{ name: "GSM", value: "80", unit: "gsm" }],
        marketRateSources: [{
          sourceName: "Admin supplier invoice",
          sourceUrl: null,
          amount: 27.5,
          currency: "PKR",
          unit: "ream",
          verificationStatus: "VERIFIED",
          locationMatch: "CITY",
        }],
      },
      {
        componentKey: "labor",
        label: "Production labor",
        description: "Admin-added production charge",
        amount: 900,
        currency: "PKR",
        calculationMethod: "Admin-entered charge",
      },
    ]);

    expect(result?.total).toBe(3650);
    expect(result?.componentEdits.map((edit) => edit.action)).toEqual(["UPDATED", "REMOVED", "ADDED"]);
    expect(result?.componentEdits[0]?.changedFields).toContain("quantity");
    expect(result?.breakdown[0]?.marketRateSources?.[0]?.verificationStatus).toBe("ADMIN_VERIFIED");
    expect(result?.breakdown[0]?.formulaSnapshot).toBeUndefined();
    expect(baseComponents[0]?.quantity).toBe(100);
    expect(baseComponents[0]?.formulaSnapshot).toEqual({ inputs: { sheets: 100 } });
  });

  it("rejects duplicate components, mixed currencies, and unpriced final components", () => {
    expect(applyQuoteComponentEdits([], [
      { componentKey: "same", label: "One", amount: 10, currency: "PKR" },
      { componentKey: "same", label: "Two", amount: 10, currency: "PKR" },
    ])).toBeNull();
    expect(applyQuoteComponentEdits([], [
      { componentKey: "one", label: "One", amount: 10, currency: "PKR" },
      { componentKey: "two", label: "Two", amount: 10, currency: "USD" },
    ])).toBeNull();
    expect(applyQuoteComponentEdits([], [
      { componentKey: "one", label: "Needs rate", amount: null, currency: "PKR" },
    ])).toBeNull();
  });

  it("preserves server-owned formula metadata and clears it when the admin changes inputs", () => {
    const editable = {
      componentKey: "inner-paper",
      label: "Inner paper",
      description: "Corrected interior paper",
      category: "PAPER",
      productionProcess: "Offset printing",
      quantity: 120,
      quantityUnit: "sheet",
      specifications: [{ name: "GSM", value: "80", unit: "gsm" }],
      amount: 2800,
      currency: "PKR",
      calculationMethod: "per_sheet",
      marketRateSources: baseComponents[0]?.marketRateSources,
    };
    const merged = mergeAdminQuoteComponentEdits(baseComponents, [editable]);
    expect(merged).toHaveLength(1);
    expect(merged?.[0]?.formulaSnapshot).toBeUndefined();
    expect(merged?.[0]?.formulaId).toBeUndefined();
    expect(merged?.[0]?.assumptions).toContain("Admin reviewed the production inputs and final amount; original AI calculation remains in quote history.");
    expect(mergeAdminQuoteComponentEdits(baseComponents, [{ ...editable, formulaSnapshot: { injected: true } }])).toBeNull();
  });

  it("requires production approval before sending first AI-based quotations", () => {
    expect(quoteRequirementApprovalError({ dynamicPricing: { analysisId: "analysis-1" } })).toContain("Approve the production requirements");
    expect(quoteRequirementApprovalError({ dynamicPricing: { analysisId: "analysis-1" }, productionRequirementReview: { decision: "REJECTED", reviewerId: "admin", reviewedAt: "2026-11-23T00:00:00.000Z", reason: "Need a different size", requirementsSnapshot: {} } })).toContain("were rejected");
    expect(quoteRequirementApprovalError({ dynamicPricing: { analysisId: "analysis-1" }, productionRequirementReview: { decision: "APPROVED", reviewerId: "admin", reviewedAt: "2026-11-23T00:00:00.000Z", reason: "Checked specifications", requirementsSnapshot: {} } })).toBeNull();
    expect(quoteRequirementApprovalError({})).toBeNull();
  });

  it("blocks a final quotation until every referenced formula is approved and unexpired", () => {
    const breakdown = [{ ...baseComponents[0] }];
    expect(formulaApprovalError([{ ...baseComponents[1] }], [])).toBeNull();

    expect(formulaApprovalError(breakdown, [{
      id: "formula-1",
      status: "VALIDATED",
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
    }])).toBeNull();

    expect(formulaApprovalError(breakdown, [{
      id: "formula-1",
      status: "NEEDS_REVIEW",
      expiresAt: null,
    }])).toContain("Approve the pricing formula");

    expect(formulaApprovalError(breakdown, [{
      id: "formula-1",
      status: "VALIDATED",
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
    }])).toContain("Approve the pricing formula");

    expect(formulaApprovalError(breakdown, [{
      id: "different-formula",
      status: "VALIDATED",
      expiresAt: null,
    }])).toContain("Approve the pricing formula");
  });

  it("keeps corrected quote snapshots in history and records customer rejection", () => {
    const sent = createSentQuote({
      currentFeatures: { originalEstimate: { amount: 2500 } },
      decision: "COMPONENT_ADJUSTED",
      amount: 3650,
      previousAmount: 2800,
      reason: "Added labor and corrected paper rate",
      reviewedAt: new Date("2026-11-23T12:00:00.000Z"),
      reviewerId: "admin-1",
      breakdown: [{ componentKey: "labor", label: "Production labor", amount: 3650, currency: "PKR" }],
      originalEstimate: 2500,
      originalBreakdown: [{ componentKey: "paper", label: "Inner paper", amount: 2500, currency: "PKR" }],
      componentEdits: [{ action: "ADDED", componentKey: "labor", componentLabel: "Production labor", changedFields: ["component"], before: null, after: { label: "Production labor" } }],
    });
    expect(readQuoteHistory(sent)[0]?.componentEdits?.[0]?.action).toBe("ADDED");

    const rejected = recordCustomerQuoteDecision({
      currentFeatures: sent,
      decision: "CUSTOMER_REJECTED",
      note: "The price is above our budget",
      customerId: "customer-1",
      now: new Date("2026-11-24T12:00:00.000Z"),
    });
    expect(rejected.success).toBe(true);
    if (rejected.success) {
      expect(readQuoteWorkflow(rejected.features)?.status).toBe("REJECTED");
      expect(readQuoteHistory(rejected.features).at(-1)?.decision).toBe("CUSTOMER_REJECTED");
    }
  });
});
