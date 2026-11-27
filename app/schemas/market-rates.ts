import { z } from "zod";

export const marketRateCategorySchema = z.enum([
  "PAPER", "PRINTING", "BINDING", "LAMINATION", "CUTTING", "OTHER_FINISHING",
]);
export const marketRateUnitSchema = z.enum([
  "KG", "REAM", "SHEET", "COPY", "PAGE", "SQUARE_METER", "JOB", "METER", "PACK", "SET",
]);
export const marketRateLocationMatchSchema = z.enum(["CITY", "COUNTRY", "BROADER_REGION"]);
export const marketRateVerificationStatusSchema = z.enum([
  "UNVERIFIED", "PENDING_REVIEW", "VERIFIED", "REVIEWED_BENCHMARK", "REJECTED",
]);
export const marketRateSourceTypeSchema = z.enum(["INTERNAL_SUPPLIER", "EXTERNAL_BENCHMARK"]);
export const marketRateConfidenceSchema = z.enum(["LOW", "MEDIUM", "HIGH"]);

const optionalHttpsUrl = z.string().trim().url().max(1000).refine((value) => value.startsWith("https://"), "Use an HTTPS URL.").optional().or(z.literal(""));

export const createInternalMarketRateSchema = z.object({
  sourceName: z.string().trim().min(1).max(180),
  sourceUrl: optionalHttpsUrl,
  category: marketRateCategorySchema,
  item: z.string().trim().min(1).max(240),
  specifications: z.record(z.string().trim().min(1).max(80), z.union([z.string().trim().max(160), z.number().finite()])).optional().default({}).refine((value) => Object.keys(value).length <= 20, "At most 20 specifications are allowed."),
  country: z.string().trim().min(1).max(120),
  city: z.string().trim().min(1).max(120),
  amount: z.number().finite().positive().max(1_000_000_000_000),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  unit: marketRateUnitSchema,
  researchedAt: z.string().datetime().optional(),
  validDays: z.number().int().min(1).max(365).default(90),
  evidence: z.string().trim().min(1).max(1000),
  confidence: marketRateConfidenceSchema.optional(),
}).strict();

export const marketRateReviewSchema = z.object({
  decision: z.enum(["VERIFY_INTERNAL_RATE", "ACCEPT_AS_BENCHMARK", "REJECT", "REQUEST_REVERIFICATION"]),
  notes: z.string().trim().max(1000).optional(),
}).strict();

export const marketRateListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(500).default(1),
  sourceType: marketRateSourceTypeSchema.optional(),
  status: marketRateVerificationStatusSchema.optional(),
  location: z.string().trim().max(120).optional(),
}).strict();
