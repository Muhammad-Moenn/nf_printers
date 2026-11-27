import { z } from "zod";

import {
  DESIGN_FILE_MIME_TYPES,
  MAX_DESIGN_FILE_BYTES,
} from "@/lib/ai/requirements/design-file";
import { productionPlanSchema } from "@/lib/ai/requirements/production-plan-schema";
import type {
  PrintingFieldConfig,
  PrintingServiceConfig,
} from "@/lib/printing/requirement-config";

const requirementAnalysisInputBaseSchema = z
  .object({
    serviceKey: z.string().trim().min(1).max(120),
    values: z.record(z.string(), z.unknown()).default({}),
    extraServiceOptions: z
      .record(z.string(), z.string().trim().max(120))
      .default({}),
    additionalNotes: z.string().trim().max(5000).default(""),
    designKeys: z.array(z.string().trim().min(1).max(200)).max(3).optional(),
    customFieldKeys: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    locale: z.enum(["en", "ur"]).default("en"),
  })
  .strict();

function validateRequirementAnalysisInput(
  value: {
    values: Record<string, unknown>;
    extraServiceOptions: Record<string, string>;
    designKeys?: string[];
    customFieldKeys?: string[];
  },
  context: z.RefinementCtx,
) {
  if (Object.keys(value.values).length > 30) {
    context.addIssue({
      code: "custom",
      path: ["values"],
      message: "Too many requirement fields were provided.",
    });
  }
  if (Object.keys(value.extraServiceOptions).length > 20) {
    context.addIssue({
      code: "custom",
      path: ["extraServiceOptions"],
      message: "Too many extra service options were provided.",
    });
  }
  if (value.designKeys && new Set(value.designKeys).size !== value.designKeys.length) {
    context.addIssue({
      code: "custom",
      path: ["designKeys"],
      message: "Design files must be unique.",
    });
  }
  if (value.customFieldKeys && new Set(value.customFieldKeys).size !== value.customFieldKeys.length) {
    context.addIssue({
      code: "custom",
      path: ["customFieldKeys"],
      message: "Custom fields must be unique.",
    });
  }
}

export const requirementAnalysisInputSchema =
  requirementAnalysisInputBaseSchema.superRefine(validateRequirementAnalysisInput);

const requirementAnalysisStartInputSchema = requirementAnalysisInputBaseSchema
  .extend({
    // An empty service key is permitted only for the free-text entry path;
    // the server resolves it to an enabled catalog service before analysis.
    serviceKey: z.string().trim().max(120).default(""),
  })
  .superRefine(validateRequirementAnalysisInput);

export const requirementValueSchema = z.union([
  z.string().trim().max(500),
  z.number().finite(),
  z.array(z.string().trim().min(1).max(120)).max(20),
]);

export const requirementFieldSourceSchema = z.enum(["customer", "ai"]);
export const requirementFieldStatusSchema = z.enum([
  "customer_confirmed",
  "ai_suggested",
  "assumption",
]);
export const requirementValueProvenanceSchema = z.enum([
  "customer_entered",
  "ai_extracted",
  "design_detected",
  "researched",
  "customer_confirmed",
  "admin_modified",
  "assumption",
]);
export const requirementConfidenceSchema = z.enum(["low", "medium", "high"]);

export const requirementAssumptionSchema = z.object({
  fieldKey: z.string().min(1).max(80),
  value: requirementValueSchema,
  reason: z.string().trim().min(1).max(500),
}).strict();

export const requirementDesignFileSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    mimeType: z.enum(DESIGN_FILE_MIME_TYPES),
    size: z.number().int().positive().max(MAX_DESIGN_FILE_BYTES),
  })
  .strict();

export type RequirementDesignFile = z.infer<typeof requirementDesignFileSchema>;

export const requirementFindingSchema = z.object({
  fieldKey: z.string().min(1).max(80),
  category: z.enum(["missing", "ambiguous", "conflicting", "uncertain"]),
  message: z.string().trim().min(1).max(500),
}).strict();

export const requirementDesignDetectedFieldSchema = z.object({
  fieldKey: z.string().trim().min(1).max(80),
  value: requirementValueSchema,
  confidence: requirementConfidenceSchema,
  evidence: z.string().trim().min(1).max(400),
}).strict();

export const requirementProductionComponentSchema = z.object({
  componentKey: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
  componentLabel: z.string().trim().min(1).max(180),
  description: z.string().trim().min(1).max(500),
  basis: z.string().trim().min(1).max(500),
  evidence: z.string().trim().min(1).max(400),
  confidence: requirementConfidenceSchema,
  requirement: z.enum(["required", "optional", "conditional"]).default("required"),
  evidenceSource: z.enum(["field", "notes", "design", "service_knowledge"]),
  evidenceFieldKey: z.string().trim().min(1).max(80).optional(),
  sourceUrls: z.array(z.string().url().max(1000)).max(8).default([]),
}).strict().superRefine((component, context) => {
  if (component.evidenceSource === "field" && !component.evidenceFieldKey) {
    context.addIssue({ code: "custom", path: ["evidenceFieldKey"], message: "Field evidence requires a field key." });
  }
  if (component.evidenceSource !== "field" && component.evidenceFieldKey !== undefined) {
    context.addIssue({ code: "custom", path: ["evidenceFieldKey"], message: "Only field evidence may include a field key." });
  }
  if (component.evidenceSource === "service_knowledge" && component.sourceUrls.length === 0) {
    context.addIssue({ code: "custom", path: ["sourceUrls"], message: "Service knowledge evidence requires a source." });
  }
  if (component.evidenceSource !== "service_knowledge" && component.sourceUrls.length > 0) {
    context.addIssue({ code: "custom", path: ["sourceUrls"], message: "Only service knowledge evidence may include source URLs." });
  }
});

export const requirementDynamicDetailSchema = z.object({
  key: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
  label: z.string().trim().min(1).max(120),
  requirement: z.enum(["required", "optional", "conditional"]),
  state: z.enum(["known", "missing", "ambiguous", "conflicting", "uncertain", "not_applicable"]),
  condition: z.string().trim().max(400),
  basis: z.string().trim().min(1).max(500),
  evidenceSource: z.enum(["service_knowledge", "field", "notes", "design"]),
  evidence: z.string().trim().max(400),
  evidenceFieldKey: z.string().trim().min(1).max(80).optional(),
  question: z.string().trim().min(1).max(500),
  sourceUrls: z.array(z.string().url().max(1000)).max(8).default([]),
}).strict().superRefine((detail, context) => {
  if (detail.evidenceSource === "service_knowledge" && detail.sourceUrls.length === 0) {
    context.addIssue({ code: "custom", path: ["sourceUrls"], message: "Service knowledge evidence requires a source." });
  }
  if (detail.evidenceSource !== "service_knowledge" && detail.sourceUrls.length > 0) {
    context.addIssue({ code: "custom", path: ["sourceUrls"], message: "Only service knowledge evidence may include source URLs." });
  }
  if (detail.evidenceSource === "field" && !detail.evidenceFieldKey) {
    context.addIssue({ code: "custom", path: ["evidenceFieldKey"], message: "Field evidence requires a field key." });
  }
  if (detail.evidenceSource !== "field" && detail.evidenceFieldKey !== undefined) {
    context.addIssue({ code: "custom", path: ["evidenceFieldKey"], message: "Only field evidence may include a field key." });
  }
});

export const clarificationQuestionSchema = z.object({
  fieldKey: z.string().min(1).max(80),
  question: z.string().trim().min(1).max(500),
});

export const clarificationHistoryMessageSchema = z.object({
  round: z.number().int().min(1).max(3),
  fieldKey: z.string().min(1).max(80),
  sender: z.enum(["assistant", "customer"]),
  text: z.string().trim().min(1).max(5000),
  confirmed: z.boolean().optional(),
  provenance: requirementValueProvenanceSchema.optional(),
  recommendation: z.object({
    value: requirementValueSchema,
    explanation: z.string().trim().min(1).max(500),
  }).strict().optional(),
  recommendationOutcome: z.enum(["accepted", "rejected"]).optional(),
  createdAt: z.string().datetime(),
}).strict();

export const requirementAnalysisStatusSchema = z.enum([
  "NEEDS_CLARIFICATION",
  "NEEDS_REVIEW",
  "READY_FOR_NEXT_PHASE",
]);

export const serviceKnowledgeSnapshotSchema = z.object({
  version: z.number().int().positive(),
  status: z.enum(["RESEARCHED", "VERIFIED"]),
  researchedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  freshness: z.enum(["fresh", "stale"]),
  fallbackUsed: z.boolean(),
}).strict();

export const requirementAnalysisResultCoreSchema = z.object({
  service: z.object({ key: z.string(), label: z.string() }),
  normalizedValues: z.record(z.string(), requirementValueSchema),
  fieldSources: z.record(
    z.string().min(1).max(80),
    requirementFieldSourceSchema,
  ),
  fieldStatuses: z.record(
    z.string().min(1).max(80),
    requirementFieldStatusSchema,
  ).default({}),
  fieldProvenance: z.record(
    z.string().min(1).max(80),
    requirementValueProvenanceSchema,
  ).default({}),
  assumptions: z.array(requirementAssumptionSchema).max(12).default([]),
  extraServiceOptions: z.record(z.string(), z.string().max(120)),
  additionalNotes: z.string().max(5000),
  designFile: requirementDesignFileSchema.nullable(),
  designFiles: z.array(requirementDesignFileSchema).max(3).optional(),
  designDetectedFields: z.array(requirementDesignDetectedFieldSchema).max(30).default([]),
  productionComponents: z.array(requirementProductionComponentSchema).max(20).default([]),
  productionPlan: productionPlanSchema.nullable().optional(),
  serviceKnowledgeSnapshot: serviceKnowledgeSnapshotSchema.optional(),
  dynamicRequirements: z.array(requirementDynamicDetailSchema).max(30).default([]),
  hasDesignFile: z.boolean(),
  missingFields: z.array(z.string().max(80)).max(30),
  findings: z.array(requirementFindingSchema).max(30),
  clarificationQuestions: z.array(clarificationQuestionSchema).max(12),
  priceCriticalFieldKeys: z.array(z.string().max(80)).max(40).optional(),
  clarificationHistory: z.array(clarificationHistoryMessageSchema).max(84).optional(),
  summary: z.string().trim().min(1).max(1000),
  readyForNextPhase: z.boolean(),
  requirementsComplete: z.boolean().optional(),
  pricingReady: z.boolean().optional(),
  adminReviewRequired: z.boolean().optional(),
});

export const requirementAnalysisVersionSchema = z.object({
  version: z.number().int().min(1).max(4),
  clarificationRound: z.number().int().min(0).max(3),
  status: requirementAnalysisStatusSchema,
  submission: requirementAnalysisInputSchema,
  result: requirementAnalysisResultCoreSchema,
  createdAt: z.string().datetime(),
}).strict();

export const requirementAnalysisResultSchema = requirementAnalysisResultCoreSchema.extend({
  analysisHistory: z.array(requirementAnalysisVersionSchema).max(4).default([]),
});

export const requirementAnalysisResponseSchema = requirementAnalysisResultSchema.extend({
  requirementsComplete: z.boolean(),
  pricingReady: z.boolean(),
  adminReviewRequired: z.boolean(),
  analysisId: z.string().min(1),
  clarificationRound: z.number().int().min(0).max(3),
  status: requirementAnalysisStatusSchema,
  currentSubmission: requirementAnalysisInputSchema,
});

export const requirementAnalysisRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("start"),
    input: requirementAnalysisStartInputSchema,
    orderDraftId: z.string().trim().min(1).max(120).optional(),
  }).strict(),
  z.object({
    mode: z.literal("clarify"),
    analysisId: z.string().trim().min(1).max(120),
    patch: z.object({
      values: z.record(z.string(), requirementValueSchema).default({}),
      extraServiceOptions: z.record(z.string(), z.string().trim().max(120).nullable()).default({}),
      customFieldKeys: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
      confirmedFieldKeys: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
      rejectedRecommendationKeys: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
      additionalNotes: z.string().trim().min(1).max(5000).optional(),
    }).strict().superRefine((patch, context) => {
      if (Object.keys(patch.values).length > 30) {
        context.addIssue({ code: "custom", path: ["values"], message: "Too many requirement fields were provided." });
      }
      if (Object.keys(patch.extraServiceOptions).length > 20) {
        context.addIssue({ code: "custom", path: ["extraServiceOptions"], message: "Too many extra service options were provided." });
      }
      if (new Set(patch.customFieldKeys).size !== patch.customFieldKeys.length) {
        context.addIssue({ code: "custom", path: ["customFieldKeys"], message: "Custom fields must be unique." });
      }
      if (new Set(patch.confirmedFieldKeys).size !== patch.confirmedFieldKeys.length) {
        context.addIssue({ code: "custom", path: ["confirmedFieldKeys"], message: "Confirmed fields must be unique." });
      }
      if (new Set(patch.rejectedRecommendationKeys).size !== patch.rejectedRecommendationKeys.length) {
        context.addIssue({ code: "custom", path: ["rejectedRecommendationKeys"], message: "Rejected recommendations must be unique." });
      }
    }),
  }).strict(),
]);

export type RequirementAnalysisInput = z.infer<
  typeof requirementAnalysisInputSchema
>;
export type RequirementAnalysisResult = z.infer<
  typeof requirementAnalysisResultSchema
>;
export type RequirementAnalysisResponse = z.infer<typeof requirementAnalysisResponseSchema>;
export type RequirementAnalysisRequest = z.infer<typeof requirementAnalysisRequestSchema>;

function schemaForField(field: PrintingFieldConfig, allowCustom = false): z.ZodTypeAny {
  if (field.type === "text") {
    return z.string().trim().max(field.maxLength ?? 500);
  }

  if (field.type === "number") {
    const numberSchema = z
      .number()
      .finite()
      .min(field.min ?? 0)
      .max(field.max ?? Number.MAX_SAFE_INTEGER);
    return field.integer ? numberSchema.int() : numberSchema;
  }

  if (field.type === "select") {
    if (allowCustom) return z.string().trim().min(1).max(field.maxLength ?? 500);
    return z.string().trim().refine(
      (value) => Boolean(field.options?.includes(value)),
      "Choose one of the available options.",
    );
  }

  return z
    .array(z.string().trim().min(1).max(120))
    .max(20)
    .refine(
      (values) => values.every((value) => field.options?.includes(value)),
      "Choose only available options.",
    );
}

export function isEmptyRequirementValue(value: unknown) {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

export function findMissingRequirementFields(
  values: Record<string, unknown>,
  service: PrintingServiceConfig,
) {
  return [...service.fields, ...service.extraFields]
    .filter(
      (field) =>
        field.required ||
        (field.requiredWhen &&
          values[field.requiredWhen.key] === field.requiredWhen.value),
    )
    .filter((field) => isEmptyRequirementValue(values[field.key]))
    .map((field): string => field.key);
}

export function validateRequirementValues(
  input: Record<string, unknown>,
  service: PrintingServiceConfig,
  customFieldKeys: readonly string[] = [],
) {
  const fieldMap = new Map(
    [...service.fields, ...service.extraFields].map((field) => [
      field.key,
      field,
    ]),
  );
  const shape: Record<string, z.ZodTypeAny> = {};

  const invalidCustomFieldKey = customFieldKeys.find(
    (key) => fieldMap.get(key)?.type !== "select",
  );
  if (invalidCustomFieldKey) {
    return {
      success: false as const,
      error: new z.ZodError([{
        code: "custom",
        path: ["customFieldKeys", invalidCustomFieldKey],
        message: "Only configured select fields can use custom values.",
      }]),
    };
  }

  for (const [key, value] of Object.entries(input)) {
    const field = fieldMap.get(key as PrintingFieldConfig["key"]);
    if (!field) {
      shape[key] = z.never();
      continue;
    }
    if (
      field.visibleWhen &&
      input[field.visibleWhen.key] !== field.visibleWhen.value
    ) {
      shape[key] = z.never();
      continue;
    }

    const empty = value === "" || (Array.isArray(value) && value.length === 0);
    shape[key] = empty
      ? z.never()
      : schemaForField(field, customFieldKeys.includes(key)).optional();
  }

  const parsed = z.object(shape).strict().safeParse(input);
  if (!parsed.success) return parsed;

  const values = parsed.data as Record<string, unknown>;
  const missingFields = findMissingRequirementFields(values, service);

  return { success: true as const, data: { values, missingFields } };
}

export function validateNormalizedValue(
  field: PrintingFieldConfig,
  value: unknown,
) {
  return schemaForField(field).safeParse(value);
}
