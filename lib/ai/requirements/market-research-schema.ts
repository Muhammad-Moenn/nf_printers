import { z } from "zod";

export const marketRateUnitSchema = z.enum([
  "kg",
  "ream",
  "sheet",
  "copy",
  "page",
  "m2",
  "job",
  "meter",
  "pack",
  "set",
]);

const marketRateCategorySchema = z.enum([
  "paper",
  "printing",
  "binding",
  "lamination",
  "cutting",
  "other_finishing",
]);

const marketRateLocationMatchSchema = z.enum(["city", "country", "broader_region"]);

export const marketResearchModelResponseSchema = z.object({
  searchedCategories: z.array(marketRateCategorySchema).min(1).max(6),
  categoriesWithoutCitedRate: z.array(marketRateCategorySchema).max(6),
  rates: z.array(z.object({
    category: marketRateCategorySchema,
    item: z.string().trim().min(1).max(160),
    specifications: z.record(z.string().trim().min(1).max(80), z.union([z.string().trim().max(160), z.number().finite()])).optional().default({}).refine((value) => Object.keys(value).length <= 20),
    amount: z.number().finite().positive().max(1_000_000_000_000),
    currency: z.string().trim().regex(/^[A-Z]{3}$/),
    unit: marketRateUnitSchema,
    locationMatch: marketRateLocationMatchSchema,
    locationNote: z.string().trim().max(240),
    sourceUrl: z.string().url().max(500),
    evidence: z.string().trim().min(1).max(500),
  }).strict()).max(20),
}).strict().superRefine((research, context) => {
  const searched = new Set(research.searchedCategories);
  if (searched.size !== research.searchedCategories.length) {
    context.addIssue({ code: "custom", path: ["searchedCategories"], message: "Searched categories must be unique." });
  }
  if (new Set(research.categoriesWithoutCitedRate).size !== research.categoriesWithoutCitedRate.length) {
    context.addIssue({ code: "custom", path: ["categoriesWithoutCitedRate"], message: "Missing-rate categories must be unique." });
  }
  if (research.categoriesWithoutCitedRate.some((category) => !searched.has(category))) {
    context.addIssue({ code: "custom", path: ["categoriesWithoutCitedRate"], message: "Missing-rate categories must be included in the searched scope." });
  }
});

export type MarketRateModelCategory = z.infer<typeof marketResearchModelResponseSchema>["searchedCategories"][number];

export type MarketResearchRate = z.infer<typeof marketResearchModelResponseSchema>["rates"][number] & {
  sourceName: string;
  confidence?: "LOW" | "MEDIUM" | "HIGH";
  verificationStatus: "UNVERIFIED_BENCHMARK";
};

export function normalizeGroundedMarketRates(
  value: unknown,
  citations: readonly { url: string; title: string }[],
): MarketResearchRate[] {
  const parsed = marketResearchModelResponseSchema.parse(value);
  const citationsByUrl = new Map(citations.map((citation) => [citation.url, citation.title]));

  return parsed.rates.flatMap((rate) => {
    const citationTitle = citationsByUrl.get(rate.sourceUrl);
    if (!citationTitle || !rate.sourceUrl.startsWith("https://")) return [];
    return [{
      ...rate,
      sourceName: citationTitle,
      verificationStatus: "UNVERIFIED_BENCHMARK" as const,
    }];
  });
}
