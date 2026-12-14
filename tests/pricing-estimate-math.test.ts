import { describe, expect, it } from "vitest";

import {
  deriveTotalPriceEstimate,
  type PricingModelEstimate,
  type PricingPhysicalAudit,
} from "@/lib/ai/pricing/estimate-math";

function physicalAudit(overrides: Partial<PricingPhysicalAudit> = {}): PricingPhysicalAudit {
  return {
    orderQuantity: 1_000,
    materials: [
      {
        material: "inner_paper",
        itemType: "multi_page",
        leavesPerUnit: 35,
        finishedWidthIn: 8,
        finishedHeightIn: 13,
        parentSheet: "20x30 in",
        parentSheetWidthIn: 20,
        parentSheetHeightIn: 30,
        upsPerSheet: 10,
        netParentSheets: 3_500,
        grossParentSheets: 3_690,
        wastagePercent: 0.0543,
        bulkUnit: "ream",
        bulkUnits: 7.38,
        gsm: 70,
        totalWeightKg: 99.99,
      },
    ],
    materialShare: 30_000 / 70_000,
    sanityCheck: "Paper is 42.9% of production cost and the calculated weight matches the sheet geometry.",
    ...overrides,
  };
}

function estimate(overrides: Partial<PricingModelEstimate> = {}): PricingModelEstimate {
  return {
    currency: "PKR",
    lineItems: [
      {
        key: "inner_paper",
        label: "Inner paper",
        quantity: 100,
        unit: "kg",
        unitCost: 300,
        amount: 30_000,
      },
      {
        key: "inner_printing",
        label: "Inner printing",
        quantity: 1,
        unit: "job",
        unitCost: 20_000,
        amount: 20_000,
      },
      {
        key: "binding",
        label: "Binding",
        quantity: 1_000,
        unit: "copy",
        unitCost: 20,
        amount: 20_000,
      },
    ],
    physicalAudit: physicalAudit(),
    uncertaintyPercent: 0.1,
    confidence: "high",
    rationale: "Paper, printing, and binding for the run.",
    assumptions: [],
    sourceUrls: [],
    ...overrides,
  };
}

describe("itemized pricing estimate math", () => {
  it("sums production costs and adds commission once on the server", () => {
    const result = deriveTotalPriceEstimate({ estimate: estimate(), currency: "PKR" });

    expect(result.productionCost).toBe(70_000);
    expect(result.commission).toBe(7_000);
    expect(result.amount).toBe(77_000);
    expect(result.lowAmount).toBe(69_300);
    expect(result.highAmount).toBe(84_700);
    expect(result.commissionRate).toBe(0.1);
  });

  it("keeps itemized line items available for the audit trail", () => {
    const result = deriveTotalPriceEstimate({ estimate: estimate(), currency: "PKR" });

    expect(result.lineItems).toHaveLength(3);
    expect(result.lineItems[0]).toMatchObject({ key: "inner_paper", amount: 30_000 });
  });

  it("clamps uncertainty and normalizes confidence", () => {
    const result = deriveTotalPriceEstimate({
      estimate: estimate({ uncertaintyPercent: 0, confidence: "HIGH" }),
      currency: "PKR",
    });

    expect(result.uncertaintyPercent).toBe(0.05);
    expect(result.confidence).toBe("high");
    expect(result.lowAmount).toBe(73_150);
    expect(result.highAmount).toBe(80_850);
  });

  it("allows repeated line item categories", () => {
    const result = deriveTotalPriceEstimate({
      estimate: estimate({
        lineItems: [
          {
            key: "inner_paper",
            label: "Inner paper",
            quantity: 100,
            unit: "kg",
            unitCost: 300,
            amount: 30_000,
          },
          {
            key: "inner_printing",
            label: "Inner text printing",
            quantity: 1,
            unit: "job",
            unitCost: 5_000,
            amount: 5_000,
          },
          {
            key: "inner_printing",
            label: "Cover printing",
            quantity: 1,
            unit: "job",
            unitCost: 5_000,
            amount: 5_000,
          },
        ],
        physicalAudit: physicalAudit({ materialShare: 0.75 }),
      }),
      currency: "PKR",
    });

    expect(result.productionCost).toBe(40_000);
    expect(result.amount).toBe(44_000);
  });

  it("rejects a line item whose amount does not match quantity × unit cost", () => {
    expect(() => deriveTotalPriceEstimate({
      estimate: estimate({
        lineItems: [{
          key: "inner_paper",
          label: "Inner paper",
          quantity: 100,
          unit: "kg",
          unitCost: 300,
          amount: 1_000,
        }],
      }),
      currency: "PKR",
    })).toThrow(/does not match/);
  });

  it("rejects commission, margin, tax, or retail price line items", () => {
    expect(() => deriveTotalPriceEstimate({
      estimate: estimate({
        lineItems: [{
          key: "other",
          label: "Commission 20%",
          quantity: 1,
          unit: "job",
          unitCost: 1_000,
          amount: 1_000,
        }],
      }),
      currency: "PKR",
    })).toThrow(/must not include commission/);
  });

  it("rejects a zero production cost", () => {
    expect(() => deriveTotalPriceEstimate({
      estimate: estimate({
        lineItems: [{
          key: "other",
          label: "No charge",
          quantity: 1,
          unit: "job",
          unitCost: 0,
          amount: 0,
        }],
      }),
      currency: "PKR",
    })).toThrow(/positive production cost/);
  });

  it("normalizes audit weight and corrects an underweight kg paper line item", () => {
    const audit = physicalAudit();
    const result = deriveTotalPriceEstimate({
      estimate: estimate({
        lineItems: [
          {
            key: "inner_paper",
            label: "Inner paper",
            quantity: 10,
            unit: "kg",
            unitCost: 300,
            amount: 3_000,
          },
          {
            key: "inner_printing",
            label: "Inner printing",
            quantity: 1,
            unit: "job",
            unitCost: 20_000,
            amount: 20_000,
          },
          {
            key: "binding",
            label: "Binding",
            quantity: 1_000,
            unit: "copy",
            unitCost: 20,
            amount: 20_000,
          },
        ],
        physicalAudit: {
          ...audit,
          materials: [{ ...audit.materials[0], totalWeightKg: 50 }],
        },
      }),
      currency: "PKR",
    });

    const material = result.physicalAudit.materials[0];
    expect(material.netParentSheets).toBe(3_500);
    expect(material.grossParentSheets).toBeCloseTo(3_690.05, 2);
    expect(material.totalWeightKg).toBeCloseTo(99.987, 2);
    expect(result.lineItems[0].quantity).toBeCloseTo(material.totalWeightKg, 3);
    expect(result.lineItems[0].amount).toBeCloseTo(
      Math.round((material.totalWeightKg * 300 + Number.EPSILON) * 100) / 100,
      2,
    );
  });

  it("rejects non-paper overhead above twice the raw paper cost on a 1,000+ run", () => {
    expect(() => deriveTotalPriceEstimate({
      estimate: estimate({
        lineItems: [
          {
            key: "inner_paper",
            label: "Inner paper",
            quantity: 100,
            unit: "kg",
            unitCost: 50,
            amount: 5_000,
          },
          {
            key: "inner_printing",
            label: "Inner printing",
            quantity: 1,
            unit: "job",
            unitCost: 65_000,
            amount: 65_000,
          },
        ],
        physicalAudit: physicalAudit({ materialShare: 5_000 / 70_000 }),
      }),
      currency: "PKR",
    })).toThrow(/non-paper overhead/);
  });

  it("rejects a paper line item with no matching physical audit material", () => {
    expect(() => deriveTotalPriceEstimate({
      estimate: estimate({
        lineItems: [
          {
            key: "inner_paper",
            label: "Inner paper",
            quantity: 100,
            unit: "kg",
            unitCost: 300,
            amount: 30_000,
          },
          {
            key: "cover_paper",
            label: "Cover paper",
            quantity: 1,
            unit: "job",
            unitCost: 10_000,
            amount: 10_000,
          },
        ],
        physicalAudit: physicalAudit({ materialShare: 40_000 / 80_000 }),
      }),
      currency: "PKR",
    })).toThrow(/missing the cover_paper/);
  });
});
