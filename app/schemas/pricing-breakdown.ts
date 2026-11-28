import { z } from "zod";

export const pricingRateSourceSchema = z.object({
  sourceName: z.string().trim().min(1).max(180),
  sourceUrl: z.string().url().max(1000).nullable(),
  amount: z.number().finite().nonnegative(),
  currency: z.string().trim().length(3),
  unit: z.string().trim().min(1).max(40),
  verificationStatus: z.string().trim().min(1).max(40),
  locationMatch: z.string().trim().min(1).max(40),
  researchedAt: z.string().datetime().optional(),
  confidence: z.string().trim().max(20).optional(),
  specifications: z.record(z.string().max(80), z.union([z.string().max(240), z.number().finite()])).optional(),
}).strict();

export const pricingFormulaSourceSchema = z.object({
  name: z.string().trim().min(1).max(180),
  url: z.string().url(),
  evidence: z.string().trim().min(1).max(500),
}).strict();

export const pricingBreakdownItemSchema = z.object({
  componentKey: z.string().trim().max(80).optional(),
  label: z.string().trim().min(1).max(180),
  description: z.string().trim().max(500).optional(),
  basis: z.string().trim().max(500).optional(),
  category: z.string().trim().max(40).optional(),
  origin: z.string().trim().max(40).optional(),
  requirement: z.string().trim().max(40).optional(),
  productionProcess: z.string().trim().max(180).optional(),
  quantity: z.number().finite().positive().nullable().optional(),
  quantityUnit: z.string().trim().max(40).nullable().optional(),
  specifications: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    value: z.union([z.string().max(240), z.number().finite(), z.boolean()]),
    unit: z.string().trim().max(40).optional(),
    source: z.string().trim().max(40).optional(),
    evidenceFieldKey: z.string().trim().max(80).optional(),
    evidence: z.string().trim().max(400).optional(),
    sourceUrls: z.array(z.string().url().max(1000)).max(8).optional(),
  }).strict()).max(12).optional(),
  dependencies: z.array(z.string().max(100)).max(12).optional(),
  status: z.enum(["CALCULATED", "NEEDS_REVIEW"]).optional(),
  amount: z.number().finite().nonnegative().nullable(),
  currency: z.string().trim().length(3).nullable().optional(),
  formulaKey: z.string().trim().max(180).optional(),
  formulaVersion: z.number().int().positive().optional(),
  formulaId: z.string().trim().max(120).optional(),
  formulaSnapshot: z.unknown().optional(),
  calculationMethod: z.string().trim().max(80).optional(),
  marketRateSources: z.array(pricingRateSourceSchema).max(10).optional(),
  formulaSources: z.array(pricingFormulaSourceSchema).max(10).optional(),
  assumptions: z.array(z.string().max(300)).max(10).optional(),
  uncertainties: z.array(z.string().max(500)).max(20).optional(),
  lowAmount: z.number().finite().nonnegative().nullable().optional(),
  highAmount: z.number().finite().nonnegative().nullable().optional(),
  calculationDetails: z.unknown().optional(),
}).strict();

export const adminQuoteComponentEditSchema = pricingBreakdownItemSchema.omit({
  status: true,
  formulaKey: true,
  formulaVersion: true,
  formulaId: true,
  formulaSnapshot: true,
  formulaSources: true,
  calculationDetails: true,
  lowAmount: true,
  highAmount: true,
}).strict();

export const pricingBreakdownSchema = z.array(pricingBreakdownItemSchema).max(20);

export type PricingBreakdownItem = z.infer<typeof pricingBreakdownItemSchema>;

export function parsePricingBreakdown(value: unknown): PricingBreakdownItem[] | null {
  const parsed = pricingBreakdownSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
