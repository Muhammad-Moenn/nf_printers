import { z } from "zod";

export const PRICING_COMMISSION_RATE = 0.1;
export const MIN_UNCERTAINTY_PERCENT = 0.05;
export const MAX_UNCERTAINTY_PERCENT = 0.3;

export const PRICING_LINE_ITEM_KEYS = [
  "inner_paper",
  "cover_paper",
  "plates",
  "inner_printing",
  "cover_printing",
  "binding",
  "lamination",
  "packaging",
  "labour",
  "other",
] as const;

export type PricingLineItemKey = (typeof PRICING_LINE_ITEM_KEYS)[number];

export const pricingLineItemSchema = z.object({
  key: z.enum(PRICING_LINE_ITEM_KEYS),
  label: z.string().trim().min(1).max(120),
  quantity: z.number().finite().positive().max(1_000_000_000),
  unit: z.string().trim().min(1).max(40),
  unitCost: z.number().finite().nonnegative().max(1_000_000_000),
  amount: z.number().finite().nonnegative().max(1_000_000_000),
  note: z.string().trim().max(300).optional(),
}).strict();

export type PricingLineItem = z.infer<typeof pricingLineItemSchema>;

export const PRICING_PHYSICAL_MATERIAL_KEYS = [
  "inner_paper",
  "cover_paper",
  "other",
] as const;

export const pricingPhysicalMaterialAuditSchema = z.object({
  material: z.enum(PRICING_PHYSICAL_MATERIAL_KEYS),
  itemType: z.enum(["multi_page", "single_sheet"]),
  leavesPerUnit: z.number().finite().positive().max(100_000),
  finishedWidthIn: z.number().finite().positive().max(500),
  finishedHeightIn: z.number().finite().positive().max(500),
  parentSheet: z.string().trim().min(1).max(40),
  parentSheetWidthIn: z.number().finite().positive().max(200),
  parentSheetHeightIn: z.number().finite().positive().max(200),
  upsPerSheet: z.number().int().positive().max(100_000),
  netParentSheets: z.number().finite().positive().max(1_000_000_000),
  grossParentSheets: z.number().finite().positive().max(1_000_000_000),
  wastagePercent: z.number().finite().min(0).max(0.25),
  bulkUnit: z.enum(["ream", "packet", "sheet"]),
  bulkUnits: z.number().finite().positive().max(1_000_000_000),
  gsm: z.number().finite().positive().max(2_000),
  totalWeightKg: z.number().finite().positive().max(1_000_000),
}).strict();

export type PricingPhysicalMaterialAudit = z.infer<typeof pricingPhysicalMaterialAuditSchema>;

export const pricingPhysicalAuditSchema = z.object({
  orderQuantity: z.number().finite().positive().max(1_000_000_000),
  materials: z.array(pricingPhysicalMaterialAuditSchema).min(1).max(6),
  materialShare: z.number().finite().min(0).max(1),
  sanityCheck: z.string().trim().min(1).max(1_000),
}).strict();

export type PricingPhysicalAudit = z.infer<typeof pricingPhysicalAuditSchema>;

export const pricingEstimateSchema = z.object({
  currency: z.string().trim().min(1).max(8),
  lineItems: z.array(pricingLineItemSchema).min(1).max(20),
  physicalAudit: pricingPhysicalAuditSchema,
  uncertaintyPercent: z.number().finite().min(0).max(1),
  confidence: z.string().trim().max(20).optional(),
  rationale: z.string().trim().min(1).max(4_000),
  assumptions: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  sourceUrls: z.array(z.string().trim().min(1).max(1_000)).max(20).default([]),
}).strict();

export type PricingModelEstimate = z.infer<typeof pricingEstimateSchema>;

export type TotalPriceEstimate = {
  amount: number;
  lowAmount: number;
  highAmount: number;
  currency: string;
  uncertaintyPercent: number;
  confidence: "low" | "medium" | "high";
  rationale: string;
  assumptions: string[];
  sources: Array<{ name: string; url: string; evidence: string }>;
  productionCost: number;
  commission: number;
  commissionRate: number;
  lineItems: PricingLineItem[];
  physicalAudit: PricingPhysicalAudit;
};

export function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function normalizeConfidence(value: string | undefined): "low" | "medium" | "high" {
  const normalized = value?.trim().toLowerCase();
  return normalized === "low" || normalized === "high" ? normalized : "medium";
}

const forbiddenLineItem = /\b(commission|margin|profit|markup|sales\s*tax|tax|customer\s*price|retail\s*price|selling\s*price)\b/i;

export function validatePricingLineItems(lineItems: readonly PricingLineItem[]) {
  for (const item of lineItems) {
    if (forbiddenLineItem.test(item.label) || (item.note && forbiddenLineItem.test(item.note))) {
      throw new Error("Pricing line items must not include commission, margin, tax, or a customer price.");
    }

    const expectedAmount = item.quantity * item.unitCost;
    const tolerance = Math.max(1, expectedAmount * 0.02);
    if (Math.abs(item.amount - expectedAmount) > tolerance) {
      throw new Error(`Line item amount does not match quantity × unit cost: ${item.key}.`);
    }
  }

  const total = roundMoney(lineItems.reduce((sum, item) => sum + item.amount, 0));
  if (!(total > 0)) {
    throw new Error("Pricing line items must total a positive production cost.");
  }
  return total;
}

const PAPER_LINE_ITEM_KEYS = new Set<PricingLineItemKey>(["inner_paper", "cover_paper"]);

type PhysicalMaterial = PricingPhysicalAudit["materials"][number];

function roundQuantity(value: number) {
  return Math.round((value + Number.EPSILON) * 10_000) / 10_000;
}

function expectedBulkQuantity(material: PhysicalMaterial) {
  const divisor = material.bulkUnit === "ream" ? 500 : material.bulkUnit === "packet" ? 100 : 1;
  return material.grossParentSheets / divisor;
}

function expectedLineItemQuantity(material: PhysicalMaterial, unit: string) {
  const normalized = unit.trim().toLowerCase();
  if (normalized === "kg" || normalized.includes("kilogram") || normalized.includes("kgs")) {
    return material.totalWeightKg;
  }
  if (normalized.includes("ream")) return material.grossParentSheets / 500;
  if (normalized.includes("packet")) return material.grossParentSheets / 100;
  if (normalized.includes("sheet")) return material.grossParentSheets;
  return null;
}

function normalizePaperLineItem(item: PricingLineItem, material: PhysicalMaterial) {
  if (!PAPER_LINE_ITEM_KEYS.has(item.key)) return item;
  const expectedQuantity = expectedLineItemQuantity(material, item.unit);
  if (expectedQuantity === null) return item;

  const tolerance = Math.max(1, expectedQuantity * 0.1);
  if (Math.abs(item.quantity - expectedQuantity) <= tolerance) return item;

  const quantity = roundQuantity(expectedQuantity);
  return {
    ...item,
    quantity,
    amount: roundMoney(quantity * item.unitCost),
  };
}

export function normalizePhysicalAudit(input: {
  audit: PricingPhysicalAudit;
  lineItems: readonly PricingLineItem[];
}) {
  const { audit, lineItems } = input;
  const auditedMaterials = new Set(audit.materials.map((material) => material.material));

  for (const item of lineItems) {
    if (
      (item.key === "inner_paper" || item.key === "cover_paper") &&
      !auditedMaterials.has(item.key)
    ) {
      throw new Error(`Physical audit is missing the ${item.key} substrate calculation.`);
    }
  }

  const materials = audit.materials.map((material) => {
    if (material.wastagePercent < 0.03 || material.wastagePercent > 0.2) {
      throw new Error(`Physical audit wastage is outside the allowed range: ${material.material}.`);
    }

    const netParentSheets = roundQuantity(
      (audit.orderQuantity * material.leavesPerUnit) / material.upsPerSheet,
    );
    const grossParentSheets = roundQuantity(netParentSheets * (1 + material.wastagePercent));
    const weightPerReamKg =
      (material.parentSheetWidthIn * material.parentSheetHeightIn * material.gsm) / 3100;
    const totalWeightKg = roundQuantity((grossParentSheets / 500) * weightPerReamKg);

    return {
      ...material,
      netParentSheets,
      grossParentSheets,
      totalWeightKg,
      bulkUnits: roundQuantity(expectedBulkQuantity({ ...material, grossParentSheets })),
    };
  });

  const normalizedLineItems = lineItems.map((item) => {
    const material = materials.find((entry) => entry.material === item.key);
    return material ? normalizePaperLineItem(item, material) : item;
  });

  const paperCost = roundMoney(
    normalizedLineItems
      .filter((item) => PAPER_LINE_ITEM_KEYS.has(item.key))
      .reduce((sum, item) => sum + item.amount, 0),
  );
  const productionCost = roundMoney(
    normalizedLineItems.reduce((sum, item) => sum + item.amount, 0),
  );
  const materialShare = productionCost > 0 ? roundQuantity(paperCost / productionCost) : 0;

  if (audit.orderQuantity >= 1_000 && productionCost - paperCost > paperCost * 2) {
    throw new Error(
      "Physical audit failed: non-paper overhead exceeds twice the raw paper cost on a 1,000+ run.",
    );
  }

  return {
    audit: {
      ...audit,
      materials,
      materialShare,
      sanityCheck: `Paper and board represent ${Math.round(materialShare * 100)}% of production cost after server normalization.`,
    },
    lineItems: normalizedLineItems,
    paperCost,
    productionCost,
  };
}

export function deriveTotalPriceEstimate(input: {
  estimate: PricingModelEstimate;
  currency: string;
}): TotalPriceEstimate {
  validatePricingLineItems(input.estimate.lineItems);
  const normalized = normalizePhysicalAudit({
    audit: input.estimate.physicalAudit,
    lineItems: input.estimate.lineItems,
  });
  const productionCost = validatePricingLineItems(normalized.lineItems);
  const commission = roundMoney(productionCost * PRICING_COMMISSION_RATE);
  const amount = roundMoney(productionCost + commission);
  const uncertaintyPercent = clamp(
    input.estimate.uncertaintyPercent,
    MIN_UNCERTAINTY_PERCENT,
    MAX_UNCERTAINTY_PERCENT,
  );
  const lowAmount = roundMoney(amount * (1 - uncertaintyPercent));
  const highAmount = roundMoney(amount * (1 + uncertaintyPercent));

  return {
    amount,
    lowAmount,
    highAmount,
    currency: input.currency,
    uncertaintyPercent,
    confidence: normalizeConfidence(input.estimate.confidence),
    rationale: input.estimate.rationale,
    assumptions: input.estimate.assumptions.slice(0, 8),
    sources: [],
    productionCost,
    commission,
    commissionRate: PRICING_COMMISSION_RATE,
    lineItems: normalized.lineItems,
    physicalAudit: normalized.audit,
  };
}
