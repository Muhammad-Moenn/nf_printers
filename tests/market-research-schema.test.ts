import { describe, expect, it } from "vitest";

import { normalizeGroundedMarketRates } from "@/lib/ai/requirements/market-research-schema";

describe("market research candidates", () => {
  it("keeps cited results as unverified benchmarks and drops uncited URLs", () => {
    const rates = normalizeGroundedMarketRates({
      searchedCategories: ["paper", "printing"],
      categoriesWithoutCitedRate: ["printing"],
      rates: [
        {
          category: "paper",
          item: "A4 80 GSM paper",
          amount: 1250,
          currency: "PKR",
          unit: "ream",
          locationMatch: "city",
          locationNote: "Listed by a shop in the selected city",
          sourceUrl: "https://supplier.example/rates",
          evidence: "Listed per ream",
        },
        {
          category: "printing",
          item: "Color print",
          amount: 100,
          currency: "PKR",
          unit: "page",
          locationMatch: "country",
          locationNote: "Country-level listing",
          sourceUrl: "https://uncited.example/rates",
          evidence: "Listed per page",
        },
      ],
    }, [{ url: "https://supplier.example/rates", title: "Example Supplier" }]);

    expect(rates).toHaveLength(1);
    expect(rates[0]).toMatchObject({
      sourceName: "Example Supplier",
      verificationStatus: "UNVERIFIED_BENCHMARK",
      amount: 1250,
      unit: "ream",
    });
  });
});
