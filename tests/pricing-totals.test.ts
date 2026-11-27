import { describe, expect, it } from "vitest";

import { summarizePricingTotals } from "@/lib/pricing/pricing-totals";

describe("pricing totals", () => {
  it("sums a complete estimate in one currency", () => {
    const totals = summarizePricingTotals({
      components: [
        { amount: 100, lowAmount: 90, highAmount: 110 },
        { amount: 50, lowAmount: 45, highAmount: 55 },
      ],
      currencies: ["PKR"],
    });

    expect(totals).toMatchObject({
      hasUnpriced: false,
      amount: 150,
      lowAmount: 135,
      highAmount: 165,
      currency: "PKR",
    });
    expect(totals.uncertaintyPercent).toBe(0.1);
  });

  it("does not expose a partial total when any component is unpriced", () => {
    const totals = summarizePricingTotals({
      components: [
        { amount: 100, lowAmount: 90, highAmount: 110 },
        { amount: null, lowAmount: null, highAmount: null },
      ],
      currencies: ["PKR"],
    });

    expect(totals).toEqual({
      hasUnpriced: true,
      amount: null,
      lowAmount: null,
      highAmount: null,
      currency: null,
      uncertaintyPercent: null,
    });
  });

  it("does not expose a total when component currencies differ", () => {
    const totals = summarizePricingTotals({
      components: [{ amount: 100, lowAmount: 90, highAmount: 110 }],
      currencies: ["PKR", "USD"],
    });

    expect(totals.amount).toBeNull();
    expect(totals.currency).toBeNull();
  });

  it("treats an empty component list as unavailable without a total", () => {
    const totals = summarizePricingTotals({ components: [], currencies: [] });

    expect(totals.hasUnpriced).toBe(false);
    expect(totals.amount).toBeNull();
    expect(totals.currency).toBeNull();
  });

  it("does not calculate uncertainty for a zero total", () => {
    const totals = summarizePricingTotals({
      components: [{ amount: 0, lowAmount: 0, highAmount: 0 }],
      currencies: ["PKR"],
    });

    expect(totals.amount).toBe(0);
    expect(totals.uncertaintyPercent).toBeNull();
  });
});
