import { z } from "zod";

const unitSchema = z.enum([
  "scalar", "kg", "ream", "sheet", "copy", "page", "m2", "job", "meter", "pack", "set",
]);
const rateCategorySchema = z.enum([
  "PAPER", "PRINTING", "BINDING", "LAMINATION", "CUTTING", "OTHER_FINISHING",
]);
export const calculationPatternSchema = z.enum([
  "per_piece", "per_sheet", "per_side", "per_area", "per_length", "per_hour",
  "setup_plus_run", "percentage", "fixed_charge", "leaves_to_sheets",
  "sheets_per_parent_sheet", "imposition_layout", "wastage_adjustment",
]);

export type FormulaExpression =
  | { op: "constant"; value: number }
  | { op: "input"; key: string }
  | { op: "rate"; key: string }
  | { op: "round" | "ceil" | "floor"; value: FormulaExpression; decimals?: number }
  | { op: "percentage"; value: FormulaExpression; percent: FormulaExpression }
  | { op: "add" | "subtract" | "multiply" | "divide" | "min" | "max"; left: FormulaExpression; right: FormulaExpression };

const expressionSchema: z.ZodType<FormulaExpression> = z.lazy(() => z.discriminatedUnion("op", [
  z.object({ op: z.literal("constant"), value: z.number().finite().min(0).max(1_000_000_000) }).strict(),
  z.object({ op: z.literal("input"), key: z.string().trim().min(1).max(80) }).strict(),
  z.object({ op: z.literal("rate"), key: z.string().trim().min(1).max(80) }).strict(),
  z.object({ op: z.literal("round"), value: expressionSchema, decimals: z.number().int().min(0).max(4) }).strict(),
  z.object({ op: z.enum(["ceil", "floor"]), value: expressionSchema }).strict(),
  z.object({ op: z.literal("percentage"), value: expressionSchema, percent: expressionSchema }).strict(),
  z.object({
    op: z.enum(["add", "subtract", "multiply", "divide", "min", "max"]),
    left: expressionSchema,
    right: expressionSchema,
  }).strict(),
]) as z.ZodType<FormulaExpression>);

export const formulaInputSchema = z.object({
  key: z.string().trim().min(1).max(80),
  fieldKey: z.string().trim().min(1).max(80),
  unit: unitSchema,
  purpose: z.string().trim().min(1).max(240),
}).strict();

export const formulaRateRequirementSchema = z.object({
  key: z.string().trim().min(1).max(80),
  category: rateCategorySchema,
  itemDescription: z.string().trim().min(1).max(180),
  unit: unitSchema.exclude(["scalar"]),
}).strict();

export const formulaSourceSchema = z.object({
  name: z.string().trim().min(1).max(180),
  url: z.string().url().max(1000).refine((url) => url.startsWith("https://")),
  evidence: z.string().trim().min(1).max(500),
}).strict();

export const formulaTestCaseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  inputs: z.record(z.string(), z.object({ value: z.number().finite().nonnegative(), unit: unitSchema }).strict()),
  rates: z.record(z.string(), z.object({ amount: z.number().finite().positive(), currency: z.string().regex(/^[A-Z]{3}$/), unit: unitSchema.exclude(["scalar"]) }).strict()),
  expectedAmount: z.number().finite().nonnegative().max(1_000_000_000_000),
  expectedCurrency: z.string().trim().regex(/^[A-Z]{3}$/),
}).strict();

export const formulaStepSchema = z.object({
  sequence: z.number().int().min(1).max(40),
  operation: z.enum(["constant", "input", "rate", "add", "subtract", "multiply", "divide", "ceil", "floor", "round", "min", "max", "percentage"]),
  description: z.string().trim().min(1).max(300),
  sourceUrls: z.array(z.string().url().max(1000)).max(8),
}).strict();

export const formulaAssumptionSourceSchema = z.object({
  assumption: z.string().trim().min(1).max(300),
  sourceUrls: z.array(z.string().url().max(1000)).min(1).max(8),
}).strict();

export const formulaApplicabilityConditionSchema = z.object({
  fieldKey: z.string().trim().min(1).max(80),
  operator: z.enum(["EQUALS", "IN", "MIN", "MAX"]),
  value: z.union([
    z.string().trim().min(1).max(240),
    z.number().finite(),
    z.array(z.union([z.string().trim().min(1).max(240), z.number().finite()])).min(1).max(20),
  ]),
  note: z.string().trim().min(1).max(240).optional(),
}).strict().superRefine((condition, context) => {
  if (condition.operator === "IN" && !Array.isArray(condition.value)) {
    context.addIssue({ code: "custom", message: "IN conditions require an array value." });
  }
  if ((condition.operator === "MIN" || condition.operator === "MAX") && typeof condition.value !== "number") {
    context.addIssue({ code: "custom", message: "MIN and MAX conditions require a numeric value." });
  }
  if (condition.operator === "EQUALS" && Array.isArray(condition.value)) {
    context.addIssue({ code: "custom", message: "EQUALS conditions require a single value." });
  }
});

export const formulaApplicabilitySchema = z.object({
  conditions: z.array(formulaApplicabilityConditionSchema).max(10).default([]),
}).strict();

export const formulaDefinitionSchema = z.object({
  componentKey: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
  calculationPattern: calculationPatternSchema.default("per_piece"),
  processCharacteristics: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  steps: z.array(formulaStepSchema).max(40).default([]),
  testCases: z.array(formulaTestCaseSchema).max(12).default([]),
  componentLabel: z.string().trim().min(1).max(180),
  description: z.string().trim().min(1).max(500),
  inputs: z.array(formulaInputSchema).max(20),
  rateRequirements: z.array(formulaRateRequirementSchema).min(1).max(10),
  expression: expressionSchema,
  assumptions: z.array(z.string().trim().min(1).max(300)).max(10),
  assumptionSources: z.array(formulaAssumptionSourceSchema).max(10).default([]),
  sources: z.array(formulaSourceSchema).max(10),
  applicability: formulaApplicabilitySchema.optional(),
  outputUnit: z.literal("currency"),
}).strict().superRefine((formula, context) => {
  const inputKeys = new Set(formula.inputs.map((item) => item.key));
  const rateKeys = new Set(formula.rateRequirements.map((item) => item.key));
  if (inputKeys.size !== formula.inputs.length || rateKeys.size !== formula.rateRequirements.length) {
    context.addIssue({ code: "custom", message: "Formula input and rate keys must be unique." });
  }
  const sourceUrls = new Set(formula.sources.map((source) => source.url));
  if (new Set(formula.steps.map((step) => step.sequence)).size !== formula.steps.length ||
    formula.steps.some((step) => step.sourceUrls.some((url) => !sourceUrls.has(url)))) {
    context.addIssue({ code: "custom", path: ["steps"], message: "Formula steps must have unique order and cite declared research sources." });
  }
  if (formula.assumptions.some((assumption) => !formula.assumptionSources.some((item) => item.assumption === assumption && item.sourceUrls.some((url) => sourceUrls.has(url)))) ||
    formula.assumptionSources.some((item) => item.sourceUrls.some((url) => !sourceUrls.has(url)))) {
    context.addIssue({ code: "custom", path: ["assumptionSources"], message: "Every formula assumption must cite declared researched sources." });
  }
  const testNames = formula.testCases.map((item) => item.name);
  if (new Set(testNames).size !== testNames.length) {
    context.addIssue({ code: "custom", path: ["testCases"], message: "Formula test case names must be unique." });
  }
  for (const [index, testCase] of formula.testCases.entries()) {
    for (const input of formula.inputs) {
      if (testCase.inputs[input.key]?.unit !== input.unit) {
        context.addIssue({ code: "custom", path: ["testCases", index, "inputs", input.key], message: "Formula test cases must supply every input with its declared unit." });
      }
    }
    for (const rate of formula.rateRequirements) {
      if (testCase.rates[rate.key]?.unit !== rate.unit) {
        context.addIssue({ code: "custom", path: ["testCases", index, "rates", rate.key], message: "Formula test cases must supply every rate with its declared unit." });
      }
    }
  }
  const visiting = new WeakSet<object>();
  let nodeCount = 0;
  function walk(node: FormulaExpression, depth: number) {
    if (visiting.has(node)) {
      context.addIssue({ code: "custom", message: "Formula expression cannot contain cycles." });
      return;
    }
    if (depth > 12 || ++nodeCount > 64) {
      context.addIssue({ code: "custom", message: "Formula expression exceeds the supported size." });
      return;
    }
    visiting.add(node);
    if (node.op === "input" && !inputKeys.has(node.key)) {
      context.addIssue({ code: "custom", message: `Formula references unknown input '${node.key}'.` });
    } else if (node.op === "rate" && !rateKeys.has(node.key)) {
      context.addIssue({ code: "custom", message: `Formula references unknown rate '${node.key}'.` });
    } else if (node.op === "round" || node.op === "ceil" || node.op === "floor") {
      walk(node.value, depth + 1);
    } else if (node.op === "percentage") {
      walk(node.value, depth + 1);
      walk(node.percent, depth + 1);
    } else if (["add", "subtract", "multiply", "divide", "min", "max"].includes(node.op)) {
      const binary = node as Extract<FormulaExpression, { left: FormulaExpression }>;
      walk(binary.left, depth + 1);
      walk(binary.right, depth + 1);
    }
    visiting.delete(node);
  }
  walk(formula.expression, 1);
});

export const formulaGenerationResponseSchema = z.object({
  components: z.array(formulaDefinitionSchema).min(1).max(20),
}).strict().superRefine((value, context) => {
  const keys = new Set(value.components.map((item) => item.componentKey));
  if (keys.size !== value.components.length) context.addIssue({ code: "custom", message: "Component keys must be unique." });
  value.components.forEach((item, index) => {
    if (item.steps.length === 0 || item.testCases.length < 2) {
      context.addIssue({ code: "custom", path: ["components", index], message: "Generated formulas require sourced ordered steps and at least two test cases." });
    }
  });
});

export const pricingComponentDiscoverySchema = z.object({
  components: z.array(z.object({
    componentKey: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
    componentLabel: z.string().trim().min(1).max(180),
    description: z.string().trim().min(1).max(500),
    basis: z.string().trim().min(1).max(500),
  }).strict()).min(1).max(20),
}).strict().superRefine((value, context) => {
  const keys = new Set(value.components.map((item) => item.componentKey));
  if (keys.size !== value.components.length) context.addIssue({ code: "custom", message: "Component keys must be unique." });
});

export type FormulaDefinition = z.infer<typeof formulaDefinitionSchema>;
export type FormulaUnit = z.infer<typeof unitSchema>;
export type FormulaApplicabilityCondition = z.infer<typeof formulaApplicabilityConditionSchema>;
