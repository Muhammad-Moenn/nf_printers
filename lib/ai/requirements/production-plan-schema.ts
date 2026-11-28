import { z } from "zod";

import { getExplicitlyRejectedFinishes, mentionsFinish } from "@/lib/ai/pricing/component-exclusions";
import { collectKnowledgeSourceUrls, containsEvidence } from "@/lib/ai/requirements/evidence";
import { getFinishesForService } from "@/lib/printing/requirement-config";
import type {
  RequirementAnalysisInput,
  RequirementAnalysisResult,
} from "@/lib/ai/requirements/schema";
import type { ServiceKnowledge } from "@/lib/ai/requirements/service-knowledge-schema";

export const productionComponentCategorySchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{0,39}$/);

export const productionComponentOriginSchema = z.enum([
  "customer_requested",
  "ai_necessity",
  "ai_recommendation",
]);

export const productionQuantityUnitSchema = z.enum([
  "copy",
  "sheet",
  "page",
  "ream",
  "kg",
  "m2",
  "meter",
  "job",
  "pack",
  "set",
]);

export const productionRateCategorySchema = z.enum([
  "PAPER",
  "PRINTING",
  "BINDING",
  "LAMINATION",
  "CUTTING",
  "OTHER_FINISHING",
]);

export const productionCalculationKindSchema = z.enum([
  "per_unit",
  "per_sheet",
  "per_area",
  "per_weight",
  "per_length",
  "per_job",
  "other",
]);

export const productionEvidenceSourceSchema = z.enum([
  "field",
  "notes",
  "design",
  "service_knowledge",
]);

export const productionPlanStatusSchema = z.enum(["COMPLETE", "INCOMPLETE"]);

export const productionRateEvidenceSchema = z
  .object({
    sourceName: z.string().trim().min(1).max(180),
    sourceUrl: z.string().url().max(1000).refine((url) => url.startsWith("https://")),
    amount: z.number().finite().positive().max(1_000_000_000_000),
    currency: z.string().trim().regex(/^[A-Z]{3}$/),
    unit: productionQuantityUnitSchema,
    sourceType: z.literal("EXTERNAL_BENCHMARK").default("EXTERNAL_BENCHMARK"),
    confidence: z.enum(["low", "medium", "high"]).default("low"),
    locationMatch: z.enum(["CITY", "COUNTRY", "BROADER_REGION"]).default("BROADER_REGION"),
    verificationStatus: z.enum([
      "UNVERIFIED",
      "UNVERIFIED_BENCHMARK",
      "PENDING_REVIEW",
      "REVIEWED_BENCHMARK",
      "VERIFIED",
      "REJECTED",
    ]),
  })
  .strict();

export const productionPlanSpecificationSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    value: z.string().trim().min(1).max(240),
    unit: z.string().trim().max(40).optional(),
    source: z.enum(["customer_field", "clarification", "service_knowledge", "design"]),
    evidenceFieldKey: z.string().trim().min(1).max(80).optional(),
    evidence: z.string().trim().min(1).max(400),
    sourceUrls: z.array(z.string().url().max(1000)).max(8).default([]),
  })
  .strict()
  .superRefine((specification, context) => {
    if (specification.source === "customer_field" && !specification.evidenceFieldKey) {
      context.addIssue({
        code: "custom",
        path: ["evidenceFieldKey"],
        message: "Customer field evidence requires a field key.",
      });
    }
    if (specification.source !== "customer_field" && specification.evidenceFieldKey) {
      context.addIssue({
        code: "custom",
        path: ["evidenceFieldKey"],
        message: "Only customer field evidence may include a field key.",
      });
    }
    if (specification.source === "service_knowledge" && specification.sourceUrls.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["sourceUrls"],
        message: "Service knowledge evidence requires a source.",
      });
    }
    if (specification.source !== "service_knowledge" && specification.sourceUrls.length > 0) {
      context.addIssue({
        code: "custom",
        path: ["sourceUrls"],
        message: "Only service knowledge evidence may include source URLs.",
      });
    }
  });

export const productionPlanQuantityInputSchema = z
  .object({
    fieldKey: z.string().trim().min(1).max(80),
    value: z.union([z.string().trim().max(240), z.number().finite()]),
    unit: z.string().trim().max(40).optional(),
  })
  .strict();

export const productionPlanQuantitySchema = z
  .object({
    value: z.number().finite().positive().max(1_000_000_000).nullable(),
    unit: productionQuantityUnitSchema,
    basis: z.string().trim().min(1).max(400),
    inputs: z.array(productionPlanQuantityInputSchema).max(8).default([]),
    status: z.enum(["derived", "missing"]),
  })
  .strict();

export const productionPlanRateRequirementSchema = z
  .object({
    category: productionRateCategorySchema,
    itemDescription: z.string().trim().min(1).max(180),
    unit: productionQuantityUnitSchema,
    notes: z.string().trim().max(300).default(""),
  })
  .strict();

export const productionPlanComponentSchema = z
  .object({
    componentKey: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
    componentLabel: z.string().trim().min(1).max(180),
    description: z.string().trim().min(1).max(500),
    category: productionComponentCategorySchema,
    categoryLabel: z.string().trim().min(1).max(120),
    requirement: z.enum(["required", "optional", "conditional"]),
    condition: z.string().trim().max(400),
    conditionFieldKey: z.string().trim().min(1).max(80).nullable(),
    conditionExpectedValue: z.string().trim().min(1).max(240).nullable(),
    origin: productionComponentOriginSchema,
    productionProcess: z.string().trim().min(1).max(180),
    quantity: productionPlanQuantitySchema,
    specifications: z.array(productionPlanSpecificationSchema).max(12).default([]),
    dependencies: z.array(z.string().trim().min(1).max(100)).max(12).default([]),
    calculationMethod: z
      .object({
        formulaKey: z.string().trim().min(1).max(180).optional(),
        kind: productionCalculationKindSchema,
        description: z.string().trim().min(1).max(300),
      })
      .strict(),
    rateRequirement: productionPlanRateRequirementSchema.nullable(),
    rateStatus: z.enum(["MATCHED_UNVERIFIED_BENCHMARK", "MISSING", "CONFLICT"]).default("MISSING"),
    rateEvidence: productionRateEvidenceSchema.nullable(),
    evidenceSource: productionEvidenceSourceSchema,
    evidenceFieldKey: z.string().trim().min(1).max(80).optional(),
    evidence: z.string().trim().min(1).max(400),
    sourceUrls: z.array(z.string().url().max(1000)).max(8).default([]),
  })
  .strict()
  .superRefine((component, context) => {
    if (component.evidenceSource === "field" && !component.evidenceFieldKey) {
      context.addIssue({
        code: "custom",
        path: ["evidenceFieldKey"],
        message: "Field evidence requires a field key.",
      });
    }
    if (component.evidenceSource !== "field" && component.evidenceFieldKey) {
      context.addIssue({
        code: "custom",
        path: ["evidenceFieldKey"],
        message: "Only field evidence may include a field key.",
      });
    }
    if (component.evidenceSource === "service_knowledge" && component.sourceUrls.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["sourceUrls"],
        message: "Service knowledge evidence requires a source.",
      });
    }
    if (component.evidenceSource !== "service_knowledge" && component.sourceUrls.length > 0) {
      context.addIssue({
        code: "custom",
        path: ["sourceUrls"],
        message: "Only service knowledge evidence may include source URLs.",
      });
    }
    if ((component.requirement === "conditional") !== (component.conditionFieldKey !== null)) {
      context.addIssue({
        code: "custom",
        path: ["conditionFieldKey"],
        message: "Conditional components require a confirming field; other components must not include one.",
      });
    }
    if (component.requirement === "conditional" && component.conditionExpectedValue === null) {
      context.addIssue({
        code: "custom",
        path: ["conditionExpectedValue"],
        message: "Conditional components require the value that confirms them.",
      });
    }
    if (component.requirement !== "conditional" && component.conditionExpectedValue !== null) {
      context.addIssue({
        code: "custom",
        path: ["conditionExpectedValue"],
        message: "Only conditional components may include an expected value.",
      });
    }
    if (component.rateEvidence && component.rateRequirement &&
      component.rateEvidence.unit !== component.rateRequirement.unit) {
      context.addIssue({
        code: "custom",
        path: ["rateEvidence", "unit"],
        message: "Rate evidence must use the component rate unit.",
      });
    }
  });

export const productionPlanExcludedComponentSchema = z
  .object({
    componentKey: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
    componentLabel: z.string().trim().min(1).max(180),
    category: productionComponentCategorySchema,
    requirement: z.enum(["required", "optional", "conditional"]),
    origin: productionComponentOriginSchema,
    reason: z.string().trim().min(1).max(400),
    evidenceSource: productionEvidenceSourceSchema,
    evidence: z.string().trim().max(400),
    sourceUrls: z.array(z.string().url().max(1000)).max(8).default([]),
  })
  .strict();

export const productionPlanMissingInputSchema = z
  .object({
    key: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(180),
    reason: z.string().trim().min(1).max(400),
    componentKey: z.string().trim().min(1).max(80).nullable(),
    fieldKey: z.string().trim().min(1).max(80).nullable(),
  })
  .strict();

export const productionPlanSchema = z
  .object({
    serviceKey: z.string().trim().min(1).max(120),
    serviceLabel: z.string().trim().min(1).max(180),
    planVersion: z.number().int().min(1).max(100),
    status: productionPlanStatusSchema,
    components: z.array(productionPlanComponentSchema).max(30),
    excludedComponents: z.array(productionPlanExcludedComponentSchema).max(30).default([]),
    missingInputs: z.array(productionPlanMissingInputSchema).max(40).default([]),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
    summary: z.string().trim().min(1).max(1000),
    generatedAt: z.string().datetime(),
  })
  .strict()
  .superRefine((plan, context) => {
    const keys = plan.components.map((component) => component.componentKey);
    if (new Set(keys).size !== keys.length) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "Production component keys must be unique.",
      });
    }
    const excludedKeys = plan.excludedComponents.map((component) => component.componentKey);
    if (new Set(excludedKeys).size !== excludedKeys.length) {
      context.addIssue({
        code: "custom",
        path: ["excludedComponents"],
        message: "Excluded component keys must be unique.",
      });
    }
    if (excludedKeys.some((key) => keys.includes(key))) {
      context.addIssue({
        code: "custom",
        path: ["excludedComponents"],
        message: "A component cannot be both included and excluded.",
      });
    }
    if (plan.status === "COMPLETE" && plan.components.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["status"],
        message: "A complete plan must include at least one production component.",
      });
    }
    if (plan.status === "COMPLETE" && plan.missingInputs.length > 0) {
      context.addIssue({
        code: "custom",
        path: ["status"],
        message: "A complete plan cannot contain missing production inputs.",
      });
    }
    if (plan.status === "COMPLETE" && plan.components.some((component) => component.quantity.status !== "derived")) {
      context.addIssue({
        code: "custom",
        path: ["status"],
        message: "A complete plan requires a derived quantity for every component.",
      });
    }
  });

export const productionPlanModelSpecificationSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    value: z.string().trim().min(1).max(240),
    unit: z.string().trim().max(40).default(""),
    source: z.enum(["customer_field", "clarification", "service_knowledge", "design"]),
    evidenceFieldKey: z.string().trim().max(80).default(""),
    evidence: z.string().trim().min(1).max(400),
    sourceUrls: z.array(z.string().max(1000)).max(8).default([]),
  })
  .strict();

export const productionPlanModelComponentSchema = z
  .object({
    componentKey: z.string().trim().min(1).max(80),
    componentLabel: z.string().trim().min(1).max(180),
    description: z.string().trim().min(1).max(500),
    category: z.string().trim().min(1).max(40),
    categoryLabel: z.string().trim().max(120).default(""),
    requirement: z.enum(["required", "optional", "conditional"]),
    condition: z.string().trim().max(400).default(""),
    conditionFieldKey: z.string().trim().max(80).default(""),
    conditionExpectedValue: z.string().trim().max(240).default(""),
    origin: productionComponentOriginSchema,
    productionProcess: z.string().trim().min(1).max(180),
    quantityUnit: productionQuantityUnitSchema,
    calculationMethod: z.string().trim().max(300).default(""),
    specifications: z.array(productionPlanModelSpecificationSchema).max(16).default([]),
    dependencies: z.array(z.string().trim().min(1).max(100)).max(12).default([]),
    rateCategory: productionRateCategorySchema.nullable().default(null),
    rateItemDescription: z.string().trim().max(180).default(""),
    rateNotes: z.string().trim().max(300).default(""),
    evidenceSource: productionEvidenceSourceSchema,
    evidenceFieldKey: z.string().trim().max(80).default(""),
    evidence: z.string().trim().min(1).max(400),
    sourceUrls: z.array(z.string().max(1000)).max(8).default([]),
  })
  .strict();

export const productionPlanModelSchema = z
  .object({
    components: z.array(productionPlanModelComponentSchema).max(30),
    excludedComponents: z
      .array(
        z
          .object({
            componentKey: z.string().trim().min(1).max(80),
            componentLabel: z.string().trim().min(1).max(180),
            category: z.string().trim().min(1).max(40),
            requirement: z.enum(["required", "optional", "conditional"]),
            origin: productionComponentOriginSchema,
            reason: z.string().trim().min(1).max(400),
            evidenceSource: productionEvidenceSourceSchema,
            evidence: z.string().trim().max(400).default(""),
            sourceUrls: z.array(z.string().max(1000)).max(8).default([]),
          })
          .strict(),
      )
      .max(30)
      .default([]),
    missingInputs: z
      .array(
        z
          .object({
            key: z.string().trim().min(1).max(120),
            label: z.string().trim().min(1).max(180),
            reason: z.string().trim().min(1).max(400),
            componentKey: z.string().trim().max(80).default(""),
            fieldKey: z.string().trim().max(80).default(""),
          })
          .strict(),
      )
      .max(20)
      .default([]),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
    summary: z.string().trim().min(1).max(1000),
  })
  .strict();

export type ProductionPlan = z.infer<typeof productionPlanSchema>;
export type ProductionPlanComponent = z.infer<typeof productionPlanComponentSchema>;
export type ProductionPlanExcludedComponent = z.infer<typeof productionPlanExcludedComponentSchema>;
export type ProductionPlanMissingInput = z.infer<typeof productionPlanMissingInputSchema>;
export type ProductionPlanModel = z.infer<typeof productionPlanModelSchema>;
export type ProductionQuantityUnit = z.infer<typeof productionQuantityUnitSchema>;
export type ProductionRateCategory = z.infer<typeof productionRateCategorySchema>;

type FinalizeInput = {
  proposal: unknown;
  serviceKey: string;
  serviceLabel: string;
  submission: RequirementAnalysisInput;
  result: RequirementAnalysisResult;
  knowledge?: ServiceKnowledge | null;
  generatedAt: string;
  planVersion: number;
};

const MISSING = null;

function numberValue(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function integerValue(value: unknown) {
  const parsed = numberValue(value);
  return parsed !== null && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function gsmValue(value: unknown) {
  if (typeof value !== "string") return null;
  const match = value.match(/(\d+(?:\.\d+)?)/);
  const parsed = match ? Number(match[1]) : null;
  return parsed !== null && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function dimensionMeters(value: unknown, unit: unknown) {
  const parsed = numberValue(value);
  if (parsed === null || parsed <= 0) return null;
  if (unit === "mm") return parsed / 1000;
  if (unit === "cm") return parsed / 100;
  if (unit === "in") return parsed * 0.0254;
  return null;
}

function roundQuantity(value: number) {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

function displayValue(value: unknown) {
  return Array.isArray(value) ? value.join(", ") : String(value);
}

function confirmedValue(context: FinalizeInput, fieldKey: string) {
  if (context.result.fieldSources[fieldKey] !== "customer") return undefined;
  const value = context.result.normalizedValues[fieldKey];
  return value === undefined || value === "" || (Array.isArray(value) && value.length === 0)
    ? undefined
    : value;
}

function selectedFinishes(context: FinalizeInput) {
  const value = confirmedValue(context, "extraServices")
    ?? context.submission.values.extraServices;
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function notesText(context: FinalizeInput) {
  return `${context.submission.additionalNotes}\n${context.result.additionalNotes}`.trim();
}

type QuantityDerivation = {
  value: number | null;
  basis: string;
  inputs: Array<{ fieldKey: string; value: string | number; unit?: string }>;
  status: "derived" | "missing";
  missingFieldKey: string | null;
};

function missingQuantity(basis: string, fieldKey: string | null): QuantityDerivation {
  return { value: MISSING, basis, inputs: [], status: "missing", missingFieldKey: fieldKey };
}

function deriveSheets(context: FinalizeInput): { value: number | null; basis: string; inputs: QuantityDerivation["inputs"]; missingFieldKey: string | null } {
  const quantity = integerValue(confirmedValue(context, "quantity"));
  if (quantity === null) {
    return { value: null, basis: "The confirmed copy quantity is required.", inputs: [], missingFieldKey: "quantity" };
  }
  const pageCount = integerValue(confirmedValue(context, "pageCount"));
  const inputs: QuantityDerivation["inputs"] = [{ fieldKey: "quantity", value: quantity, unit: "copy" }];
  if (pageCount === null) {
    return { value: quantity, basis: "One printed sheet per confirmed copy.", inputs, missingFieldKey: null };
  }
  const sides = confirmedValue(context, "sides");
  const pagesPerSheet = sides === "Single Side"
    ? 1
    : sides === "Double Side (use single copy)"
      ? 2
      : sides === "Double Side (use two copies)"
        ? 1
        : null;
  if (pagesPerSheet === null) {
    return {
      value: null,
      basis: "The confirmed print sides are required to convert pages into sheets.",
      inputs: [...inputs, { fieldKey: "pageCount", value: pageCount, unit: "page" }],
      missingFieldKey: "sides",
    };
  }
  inputs.push({ fieldKey: "pageCount", value: pageCount, unit: "page" }, { fieldKey: "sides", value: String(sides), unit: "choice" });
  return {
    value: quantity * Math.ceil(pageCount / pagesPerSheet),
    basis: `Confirmed copies multiplied by the pages-per-sheet derived from ${pageCount} pages and ${String(sides)}.`,
    inputs,
    missingFieldKey: null,
  };
}

function deriveArea(context: FinalizeInput): { value: number | null; inputs: QuantityDerivation["inputs"]; missingFieldKey: string | null } {
  const size = confirmedValue(context, "size");
  if (size !== "Custom") {
    return { value: null, inputs: [], missingFieldKey: "size" };
  }
  const width = dimensionMeters(confirmedValue(context, "width"), confirmedValue(context, "sizeUnit"));
  const height = dimensionMeters(confirmedValue(context, "height"), confirmedValue(context, "sizeUnit"));
  if (width === null || height === null) {
    return { value: null, inputs: [], missingFieldKey: "width" };
  }
  return {
    value: width * height,
    inputs: [
      { fieldKey: "width", value: numberValue(confirmedValue(context, "width")) ?? 0, unit: String(confirmedValue(context, "sizeUnit")) },
      { fieldKey: "height", value: numberValue(confirmedValue(context, "height")) ?? 0, unit: String(confirmedValue(context, "sizeUnit")) },
    ],
    missingFieldKey: null,
  };
}

export function deriveProductionQuantity(context: {
  unit: ProductionQuantityUnit;
  submission: RequirementAnalysisInput;
  result: RequirementAnalysisResult;
}): QuantityDerivation {
  const finalizeInput = {
    submission: context.submission,
    result: context.result,
  } as FinalizeInput;
  const quantity = integerValue(confirmedValue(finalizeInput, "quantity"));
  if (quantity === null) {
    return missingQuantity("The confirmed copy quantity is required.", "quantity");
  }
  const quantityInput = { fieldKey: "quantity", value: quantity, unit: "copy" };

  if (context.unit === "copy" || context.unit === "set") {
    return {
      value: quantity,
      basis: `Uses the confirmed order quantity of ${quantity}.`,
      inputs: [quantityInput],
      status: "derived",
      missingFieldKey: null,
    };
  }
  if (context.unit === "job") {
    return {
      value: 1,
      basis: "One production job for this order.",
      inputs: [quantityInput],
      status: "derived",
      missingFieldKey: null,
    };
  }
  if (context.unit === "page") {
    const pageCount = integerValue(confirmedValue(finalizeInput, "pageCount"));
    if (pageCount === null) {
      return missingQuantity("The confirmed page count is required.", "pageCount");
    }
    return {
      value: quantity * pageCount,
      basis: `Confirmed copies multiplied by ${pageCount} pages per copy.`,
      inputs: [quantityInput, { fieldKey: "pageCount", value: pageCount, unit: "page" }],
      status: "derived",
      missingFieldKey: null,
    };
  }
  if (context.unit === "sheet") {
    const sheets = deriveSheets(finalizeInput);
    return sheets.value === null
      ? missingQuantity(sheets.basis, sheets.missingFieldKey)
      : { value: roundQuantity(sheets.value), basis: sheets.basis, inputs: sheets.inputs, status: "derived", missingFieldKey: null };
  }
  if (context.unit === "ream") {
    const sheets = deriveSheets(finalizeInput);
    if (sheets.value === null) return missingQuantity(sheets.basis, sheets.missingFieldKey);
    const reams = Math.ceil(sheets.value / 500);
    return {
      value: reams,
      basis: `${sheets.value} derived sheets converted to reams at 500 sheets per ream.`,
      inputs: sheets.inputs,
      status: "derived",
      missingFieldKey: null,
    };
  }
  if (context.unit === "m2") {
    const sheets = deriveSheets(finalizeInput);
    const area = deriveArea(finalizeInput);
    if (sheets.value === null) return missingQuantity(sheets.basis, sheets.missingFieldKey);
    if (area.value === null) return missingQuantity("The confirmed custom width and height are required.", area.missingFieldKey);
    return {
      value: roundQuantity(sheets.value * area.value),
      basis: "Derived sheet count multiplied by the confirmed custom print area.",
      inputs: [...sheets.inputs, ...area.inputs],
      status: "derived",
      missingFieldKey: null,
    };
  }
  if (context.unit === "kg") {
    const sheets = deriveSheets(finalizeInput);
    const area = deriveArea(finalizeInput);
    const gsm = gsmValue(confirmedValue(finalizeInput, "gsm"));
    if (sheets.value === null) return missingQuantity(sheets.basis, sheets.missingFieldKey);
    if (area.value === null) return missingQuantity("The confirmed custom width and height are required.", area.missingFieldKey);
    if (gsm === null) return missingQuantity("The confirmed paper GSM is required.", "gsm");
    return {
      value: roundQuantity((sheets.value * area.value * gsm) / 1000),
      basis: "Derived sheet count and confirmed print area converted to paper weight at the confirmed GSM.",
      inputs: [...sheets.inputs, ...area.inputs, { fieldKey: "gsm", value: gsm, unit: "gsm" }],
      status: "derived",
      missingFieldKey: null,
    };
  }
  if (context.unit === "meter") {
    return missingQuantity("Length cannot be derived from the confirmed printing specifications.", null);
  }
  return missingQuantity("Packing quantity cannot be derived from the confirmed printing specifications.", null);
}

function calculationKind(unit: ProductionQuantityUnit) {
  switch (unit) {
    case "copy":
    case "set":
    case "job":
    case "pack":
      return "per_unit" as const;
    case "sheet":
    case "page":
    case "ream":
      return "per_sheet" as const;
    case "m2":
      return "per_area" as const;
    case "kg":
      return "per_weight" as const;
    case "meter":
      return "per_length" as const;
    default:
      return "other" as const;
  }
}

function slug(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function knowledgeStageKeys(knowledge: ServiceKnowledge | null | undefined) {
  return new Set([
    ...(knowledge?.productionStages.map((stage) => stage.key) ?? []),
    ...(knowledge?.materials.map((material) => material.key) ?? []),
    ...(knowledge?.costComponents.map((component) => component.key) ?? []),
  ]);
}

function tokens(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter((token) => token.length > 1);
}

function itemMatchScore(expected: string, actual: string) {
  const left = new Set(tokens(expected));
  const right = new Set(tokens(actual));
  if (!left.size || !right.size) return 0;
  return [...left].filter((token) => right.has(token)).length / Math.min(left.size, right.size);
}

function citedKnowledgeFacts(knowledge: unknown, sourceUrls: readonly string[]): string[] {
  const requested = new Set(sourceUrls);
  const collectText = (value: unknown, output: string[]) => {
    if (typeof value === "string") output.push(value);
    else if (Array.isArray(value)) value.forEach((item) => collectText(item, output));
    else if (value && typeof value === "object") {
      for (const [key, nested] of Object.entries(value)) {
        if (key !== "sourceUrls") collectText(nested, output);
      }
    }
  };
  const facts: string[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const urls = Array.isArray(record.sourceUrls)
      ? record.sourceUrls.filter((url): url is string => typeof url === "string")
      : [];
    if (urls.some((url) => requested.has(url))) {
      const text: string[] = [];
      collectText(record, text);
      facts.push(text.join(" "));
    }
    Object.values(record).forEach(visit);
  };
  visit(knowledge);
  return facts;
}

function rateEvidenceFor(input: {
  category: ProductionRateCategory;
  unit: ProductionQuantityUnit;
  itemDescription: string;
  knowledge: ServiceKnowledge | null | undefined;
  knowledgeUrls: ReadonlySet<string>;
}) {
  const candidates = (input.knowledge?.rateCandidates ?? [])
    .filter((rate) => rate.category.toUpperCase() === input.category)
    .filter((rate) => rate.unit === input.unit)
    .filter((rate) => input.knowledgeUrls.has(rate.sourceUrl))
    .map((rate) => ({ rate, score: itemMatchScore(input.itemDescription, rate.item) }))
    .filter((candidate) => candidate.score >= 0.5);
  if (candidates.length === 0) return { evidence: null, conflict: false };
  const bestScore = Math.max(...candidates.map((candidate) => candidate.score));
  const best = candidates.filter((candidate) => candidate.score === bestScore);
  const distinct = new Set(best.map((candidate) => `${candidate.rate.currency}:${candidate.rate.amount}`));
  if (distinct.size > 1) return { evidence: null, conflict: true };
  const selected = best[0].rate;
  let sourceName = selected.sourceUrl;
  try {
    sourceName = new URL(selected.sourceUrl).hostname;
  } catch {
    // The URL is already schema-validated; keep the URL as the safe label.
  }
  return {
    evidence: {
      sourceName,
      sourceUrl: selected.sourceUrl,
      amount: selected.amount,
      currency: selected.currency,
      unit: selected.unit,
      sourceType: "EXTERNAL_BENCHMARK" as const,
      confidence: selected.confidence,
      locationMatch: selected.locationMatch === "city"
        ? "CITY" as const
        : selected.locationMatch === "country" ? "COUNTRY" as const : "BROADER_REGION" as const,
      verificationStatus: "UNVERIFIED_BENCHMARK" as const,
    },
    conflict: false,
  };
}

function evidenceIsValid(input: {
  evidenceSource: "field" | "notes" | "design" | "service_knowledge";
  evidenceFieldKey: string;
  evidence: string;
  targetText?: string;
  sourceUrls: readonly string[];
  context: FinalizeInput;
  knowledgeUrls: ReadonlySet<string>;
}) {
  if (!input.evidence.trim()) return false;
  if (input.evidenceSource === "field") {
    if (!input.evidenceFieldKey) return false;
    const value = confirmedValue(input.context, input.evidenceFieldKey);
    return value !== undefined && containsEvidence(displayValue(value), input.evidence);
  }
  if (input.evidenceSource === "notes") {
    return containsEvidence(notesText(input.context), input.evidence);
  }
  if (input.evidenceSource === "design") {
    return (input.context.result.designDetectedFields ?? []).some((field) =>
      containsEvidence(field.evidence, input.evidence),
    );
  }
  if (input.sourceUrls.length === 0 || !input.sourceUrls.every((url) => input.knowledgeUrls.has(url))) return false;
  const facts = citedKnowledgeFacts(input.context.knowledge, input.sourceUrls);
  return facts.some((fact) =>
    (!input.targetText || itemMatchScore(input.targetText, fact) >= 0.2) &&
    (containsEvidence(fact, input.evidence) || itemMatchScore(input.evidence, fact) >= 0.25),
  );
}

function conditionalIsConfirmed(input: {
  fieldKey: string | null;
  expectedValue: string | null;
  context: FinalizeInput;
}) {
  if (!input.fieldKey || !input.expectedValue) return false;
  const value = confirmedValue(input.context, input.fieldKey);
  if (value !== undefined) {
    const values = Array.isArray(value) ? value.map(String) : [String(value)];
    return values.some((item) => item.toLowerCase() === input.expectedValue!.toLowerCase());
  }
  // Dynamic requirement answers are stored in the clarification transcript.
  const notes = notesText(input.context);
  return notes.includes(`(${input.fieldKey}):`) &&
    notes.toLowerCase().includes(input.expectedValue.toLowerCase());
}

export function finalizeProductionPlan(rawInput: FinalizeInput): ProductionPlan {
  const proposal = productionPlanModelSchema.parse(rawInput.proposal);
  const knowledgeUrls = collectKnowledgeSourceUrls(rawInput.knowledge);
  const rejectedFinishes = getExplicitlyRejectedFinishes({
    service: rawInput.serviceLabel,
    notes: notesText(rawInput),
    selectedFinishes: selectedFinishes(rawInput),
  });
  const stageKeys = knowledgeStageKeys(rawInput.knowledge);
  const components: ProductionPlanComponent[] = [];
  const excludedComponents: ProductionPlanExcludedComponent[] = [];
  const missingInputs: ProductionPlanMissingInput[] = [];
  const seenKeys = new Set<string>();
  const seenLabels = new Set<string>();

  const exclude = (input: {
    componentKey: string;
    componentLabel: string;
    category: string;
    requirement: "required" | "optional" | "conditional";
    origin: "customer_requested" | "ai_necessity" | "ai_recommendation";
    reason: string;
    evidenceSource: "field" | "notes" | "design" | "service_knowledge";
    evidence: string;
    sourceUrls: string[];
  }) => {
    const key = slug(input.componentKey);
    if (!key || excludedComponents.some((component) => component.componentKey === key)) return;
    excludedComponents.push({
      componentKey: key,
      componentLabel: input.componentLabel.slice(0, 180),
      category: slug(input.category) || "other",
      requirement: input.requirement,
      origin: input.origin,
      reason: input.reason.slice(0, 400),
      evidenceSource: input.evidenceSource,
      evidence: input.evidence.slice(0, 400),
      sourceUrls: input.sourceUrls.filter((url) => knowledgeUrls.has(url)).slice(0, 8),
    });
  };

  for (const candidate of proposal.components) {
    const componentKey = slug(candidate.componentKey);
    const componentLabel = candidate.componentLabel.trim();
    const normalizedLabel = componentLabel.toLowerCase();
    if (!componentKey) {
      exclude({
        ...candidate,
        componentKey: "invalid-component",
        reason: "The generated component identifier is invalid.",
      });
      continue;
    }
    if (seenKeys.has(componentKey) || seenLabels.has(normalizedLabel)) {
      exclude({
        ...candidate,
        componentKey,
        reason: "This is a duplicate of another generated component.",
      });
      continue;
    }

    const evidenceFieldKey = candidate.evidenceFieldKey.trim();
    const sourceUrls = candidate.sourceUrls.filter((url) => knowledgeUrls.has(url));
    if (!evidenceIsValid({
      evidenceSource: candidate.evidenceSource,
      evidenceFieldKey,
      evidence: candidate.evidence,
      targetText: `${candidate.componentLabel} ${candidate.description} ${candidate.productionProcess}`,
      sourceUrls,
      context: rawInput,
      knowledgeUrls,
    })) {
      exclude({
        ...candidate,
        componentKey,
        reason: "The cited production evidence could not be verified.",
      });
      continue;
    }

    if (candidate.origin === "customer_requested" &&
      candidate.evidenceSource !== "field" &&
      candidate.evidenceSource !== "notes") {
      exclude({
        ...candidate,
        componentKey,
        reason: "A customer-requested component must be grounded in a customer field or note.",
      });
      continue;
    }
    if (candidate.origin !== "customer_requested" &&
      candidate.evidenceSource !== "service_knowledge") {
      exclude({
        ...candidate,
        componentKey,
        reason: "An AI-identified production component requires researched service knowledge.",
      });
      continue;
    }
    if (candidate.origin === "ai_recommendation" && candidate.requirement !== "optional") {
      exclude({
        ...candidate,
        componentKey,
        reason: "AI recommendations must remain optional and cannot become a confirmed requirement.",
      });
      continue;
    }

    const conditionFieldKey = candidate.conditionFieldKey.trim() || null;
    const conditionExpectedValue = candidate.conditionExpectedValue.trim() || null;
    if (candidate.requirement === "conditional" && !conditionalIsConfirmed({
      fieldKey: conditionFieldKey,
      expectedValue: conditionExpectedValue,
      context: rawInput,
    })) {
      exclude({
        ...candidate,
        componentKey,
        reason: "The condition that activates this production stage is not confirmed.",
      });
      continue;
    }

    const componentText = `${componentLabel} ${candidate.description} ${candidate.productionProcess} ${candidate.category}`;
    const rejectedFinish = rejectedFinishes.find((finish) => mentionsFinish(componentText, finish));
    if (rejectedFinish) {
      exclude({
        ...candidate,
        componentKey,
        reason: `The customer explicitly declined ${rejectedFinish.toLowerCase()}.`,
      });
      continue;
    }
    const matchingFinish = getFinishesForService(rawInput.serviceLabel)
      .find((finish) => mentionsFinish(componentText, finish));
    if (matchingFinish && !selectedFinishes(rawInput).includes(matchingFinish)) {
      if (candidate.origin === "customer_requested") {
        exclude({
          ...candidate,
          componentKey,
          reason: `The component is labelled as customer-requested, but ${matchingFinish.toLowerCase()} is not selected.`,
        });
        continue;
      }
      if (candidate.requirement !== "required") {
        exclude({
          ...candidate,
          componentKey,
          reason: `${matchingFinish} is not selected for this order.`,
        });
        continue;
      }
    }

    const quantityUnit = candidate.quantityUnit;
    const quantity = deriveProductionQuantity({
      unit: quantityUnit,
      submission: rawInput.submission,
      result: rawInput.result,
    });
    if (quantity.status === "missing") {
      missingInputs.push({
        key: `${componentKey}:quantity`.slice(0, 120),
        label: componentLabel,
        reason: quantity.basis,
        componentKey,
        fieldKey: quantity.missingFieldKey,
      });
    }

    const specifications = candidate.specifications.flatMap((specification) => {
      const specFieldKey = specification.evidenceFieldKey.trim();
      const specUrls = specification.sourceUrls.filter((url) => knowledgeUrls.has(url));
      const evidenceSource = specification.source === "customer_field"
        ? "field"
        : specification.source === "clarification"
          ? "notes"
          : specification.source === "design"
            ? "design"
            : "service_knowledge";
      if (!evidenceIsValid({
        evidenceSource,
        evidenceFieldKey: specFieldKey,
        evidence: specification.evidence,
        targetText: `${specification.name} ${specification.value}`,
        sourceUrls: specUrls,
        context: rawInput,
        knowledgeUrls,
      })) {
        return [];
      }
      if (specification.source === "customer_field") {
        const value = confirmedValue(rawInput, specFieldKey);
        if (value === undefined || !containsEvidence(displayValue(value), specification.value)) return [];
      }
      return [{
        name: specification.name,
        value: specification.value,
        ...(specification.unit.trim() ? { unit: specification.unit.trim() } : {}),
        source: specification.source,
        ...(specFieldKey ? { evidenceFieldKey: specFieldKey } : {}),
        evidence: specification.evidence,
        sourceUrls: specUrls,
      }];
    });
    if (specifications.length === 0 && candidate.specifications.length > 0) {
      missingInputs.push({
        key: `${componentKey}:specifications`.slice(0, 120),
        label: componentLabel,
        reason: "Some component specifications could not be verified against customer or researched evidence.",
        componentKey,
        fieldKey: null,
      });
    }
    if (specifications.length === 0 && candidate.category === "paper") {
      missingInputs.push({
        key: `${componentKey}:material-specifications`.slice(0, 120),
        label: componentLabel,
        reason: "The paper material specifications are missing.",
        componentKey,
        fieldKey: null,
      });
    }

    const rateRequirement = candidate.rateCategory
      ? {
          category: candidate.rateCategory,
          itemDescription: candidate.rateItemDescription.trim() || componentLabel,
          unit: quantityUnit,
          notes: candidate.rateNotes.trim(),
        }
      : null;
    if (!rateRequirement) {
      missingInputs.push({
        key: `${componentKey}:rate-requirement`.slice(0, 120),
        label: componentLabel,
        reason: "The component needs a supported cost category before rates can be researched.",
        componentKey,
        fieldKey: null,
      });
    }
    const rateEvidence = rateRequirement
      ? rateEvidenceFor({
          category: rateRequirement.category,
          unit: rateRequirement.unit,
          itemDescription: rateRequirement.itemDescription,
          knowledge: rawInput.knowledge,
          knowledgeUrls,
        })
      : { evidence: null, conflict: false };
    if (rateEvidence.conflict) {
      missingInputs.push({
        key: `${componentKey}:rate-conflict`.slice(0, 120),
        label: componentLabel,
        reason: "Conflicting researched rates match this component; staff review is required.",
        componentKey,
        fieldKey: null,
      });
    }

    const component: ProductionPlanComponent = {
      componentKey,
      componentLabel,
      description: candidate.description,
      category: slug(candidate.category) || "other",
      categoryLabel: candidate.categoryLabel.trim() || candidate.category.replace(/_/g, " "),
      requirement: candidate.requirement,
      condition: candidate.condition.trim(),
      conditionFieldKey,
      conditionExpectedValue,
      origin: candidate.origin,
      productionProcess: candidate.productionProcess,
      quantity: {
        value: quantity.value,
        unit: quantityUnit,
        basis: quantity.basis,
        inputs: quantity.inputs,
        status: quantity.status,
      },
      specifications,
      dependencies: [...new Set(candidate.dependencies.map((dependency) => dependency.trim()).filter(Boolean))],
      calculationMethod: {
        formulaKey: `${rawInput.serviceKey.slice(0, 70)}:${componentKey}`.slice(0, 180),
        kind: calculationKind(quantityUnit),
        description: candidate.calculationMethod.trim() || `${calculationKind(quantityUnit).replace(/_/g, " ")} calculation using the derived quantity.`,
      },
      rateRequirement,
      rateStatus: rateEvidence.conflict
        ? "CONFLICT"
        : rateEvidence.evidence ? "MATCHED_UNVERIFIED_BENCHMARK" : "MISSING",
      rateEvidence: rateEvidence.evidence,
      evidenceSource: candidate.evidenceSource,
      ...(evidenceFieldKey ? { evidenceFieldKey } : {}),
      evidence: candidate.evidence,
      sourceUrls,
    };
    components.push(component);
    seenKeys.add(componentKey);
    seenLabels.add(normalizedLabel);
  }

  // Optional or unselected finishing work must not silently enter a paid plan.
  const customerSelectedFinishes = selectedFinishes(rawInput);
  const includedComponents = components.filter((component) => {
    if (component.requirement !== "optional" || component.origin === "customer_requested") return true;
    const componentText = `${component.componentLabel} ${component.description} ${component.productionProcess} ${component.category}`;
    if (customerSelectedFinishes.some((finish) => mentionsFinish(componentText, finish))) return true;
    exclude({
      componentKey: component.componentKey,
      componentLabel: component.componentLabel,
      category: component.category,
      requirement: component.requirement,
      origin: component.origin,
      reason: "Optional AI recommendations are not priced until the customer selects them.",
      evidenceSource: component.evidenceSource,
      evidence: component.evidence,
      sourceUrls: component.sourceUrls,
    });
    return false;
  });

  const includedKeys = new Set(includedComponents.map((component) => component.componentKey));
  const excludedKeys = new Set(excludedComponents.map((component) => component.componentKey));
  const finalComponents = includedComponents.map((component) => {
    const dependencies = component.dependencies.flatMap((dependency) => {
      if (includedKeys.has(dependency) || stageKeys.has(dependency)) return [dependency];
      if (excludedKeys.has(dependency)) {
        missingInputs.push({
          key: `${component.componentKey}:dependency:${dependency}`.slice(0, 120),
          label: component.componentLabel,
          reason: `The required dependency '${dependency}' is not part of the production plan.`,
          componentKey: component.componentKey,
          fieldKey: null,
        });
        return [dependency];
      }
      missingInputs.push({
        key: `${component.componentKey}:unknown-dependency:${dependency}`.slice(0, 120),
        label: component.componentLabel,
        reason: `The dependency '${dependency}' is not supported by the plan or researched service knowledge.`,
        componentKey: component.componentKey,
        fieldKey: null,
      });
      return [];
    });
    return { ...component, dependencies };
  });

  for (const supplied of proposal.missingInputs) {
    const key = `ai:${supplied.key}`.slice(0, 120);
    if (missingInputs.some((input) => input.key === key)) continue;
    missingInputs.push({
      key,
      label: supplied.label,
      reason: supplied.reason,
      componentKey: supplied.componentKey && includedKeys.has(slug(supplied.componentKey))
        ? slug(supplied.componentKey)
        : null,
      fieldKey: supplied.fieldKey || null,
    });
  }

  const uniqueMissingInputs = missingInputs.filter(
    (input, index, all) => all.findIndex((candidate) => candidate.key === input.key) === index,
  );
  const status = finalComponents.length > 0 &&
    uniqueMissingInputs.length === 0 &&
    finalComponents.every((component) => component.quantity.status === "derived")
    ? "COMPLETE"
    : "INCOMPLETE";

  return productionPlanSchema.parse({
    serviceKey: rawInput.serviceKey,
    serviceLabel: rawInput.serviceLabel,
    planVersion: rawInput.planVersion,
    status,
    components: finalComponents,
    excludedComponents,
    missingInputs: uniqueMissingInputs,
    assumptions: proposal.assumptions,
    summary: proposal.summary,
    generatedAt: rawInput.generatedAt,
  });
}
