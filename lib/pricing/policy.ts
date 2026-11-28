import "server-only";

import { z } from "zod";

import { prisma } from "@/lib/prisma";

const categories = ["PAPER", "PRINTING", "BINDING", "LAMINATION", "CUTTING", "OTHER_FINISHING"] as const;
export const pricingPolicySchema = z.object({
  pricingLocationSource: z.enum(["CUSTOMER_ALL_COSTS", "CUSTOMER_DELIVERY_ONLY_BUSINESS_PRODUCTION"]),
  freshnessDays: z.record(z.enum(categories), z.number().int().min(1).max(365)).default({
    PAPER: 14, PRINTING: 30, BINDING: 45, LAMINATION: 30, CUTTING: 30, OTHER_FINISHING: 30,
  }),
  minimumConfidence: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
  onStaleResearchFailure: z.enum(["UNPRICED", "USE_STALE_WITH_WARNING"]).default("UNPRICED"),
  uncertaintyThresholds: z.object({ low: z.number().min(0).max(1), medium: z.number().min(0).max(1) }).default({ low: 0.1, medium: 0.25 }),
  wastagePercentRange: z.object({ minimum: z.number().min(0).max(100), maximum: z.number().min(0).max(100) }).default({ minimum: 0, maximum: 15 }),
  maximumComponentCost: z.number().finite().positive().max(1_000_000_000_000).default(1_000_000_000),
  uncertaintyMargins: z.object({
    confidenceLow: z.number().min(0).max(2).default(0.5),
    confidenceMedium: z.number().min(0).max(2).default(0.25),
    confidenceHigh: z.number().min(0).max(2).default(0.1),
    unverifiedRate: z.number().min(0).max(2).default(0.15),
    locationFallback: z.number().min(0).max(2).default(0.1),
    unapprovedFormula: z.number().min(0).max(2).default(0.15),
    staleRate: z.number().min(0).max(2).default(0.25),
    assumptions: z.number().min(0).max(2).default(0.1),
  }).default({ confidenceLow: 0.5, confidenceMedium: 0.25, confidenceHigh: 0.1, unverifiedRate: 0.15, locationFallback: 0.1, unapprovedFormula: 0.15, staleRate: 0.25, assumptions: 0.1 }),
}).strict().superRefine((policy, context) => {
  if (policy.uncertaintyThresholds.medium < policy.uncertaintyThresholds.low) context.addIssue({ code: "custom", path: ["uncertaintyThresholds", "medium"], message: "Medium uncertainty must be at least the low threshold." });
  if (policy.wastagePercentRange.maximum < policy.wastagePercentRange.minimum) context.addIssue({ code: "custom", path: ["wastagePercentRange", "maximum"], message: "Maximum wastage must be at least minimum wastage." });
});

export type PricingPolicy = z.infer<typeof pricingPolicySchema>;

const fallbackPolicy: PricingPolicy = pricingPolicySchema.parse({
  pricingLocationSource: "CUSTOMER_ALL_COSTS",
});
let cachedPolicy: { expiresAt: number; value: PricingPolicy } | null = null;

export async function getPricingPolicy() {
  if (cachedPolicy && cachedPolicy.expiresAt > Date.now()) return cachedPolicy.value;
  const row = await prisma.pricingPolicy.findUnique({ where: { key: "default" }, select: { settings: true } });
  const parsed = row ? pricingPolicySchema.safeParse(row.settings) : null;
  const value = parsed?.success ? parsed.data : fallbackPolicy;
  cachedPolicy = { expiresAt: Date.now() + 30_000, value };
  return value;
}

export function invalidatePricingPolicyCache() {
  cachedPolicy = null;
}
