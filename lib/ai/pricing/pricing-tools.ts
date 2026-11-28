import "server-only";

import { Type, type FunctionCall, type FunctionDeclaration, type Schema } from "@google/genai";
import { z } from "zod";

import { parseStoredFormula, searchApprovedFormulaMatches } from "@/lib/data/pricing-formulas";
import { recordPricingFormulaToolAudit } from "@/lib/data/pricing-audit";
import { formulaDefinitionSchema, type FormulaDefinition, type FormulaUnit } from "@/lib/pricing/formula-contract";
import { formulaInputSignature, formulaRateSignature } from "@/lib/pricing/formula-signatures";

const unitValues = ["scalar", "kg", "ream", "sheet", "copy", "page", "m2", "job", "meter", "pack", "set"] as const;
const categoryValues = ["PAPER", "PRINTING", "BINDING", "LAMINATION", "CUTTING", "OTHER_FINISHING"] as const;

const fieldSignatureSchema = z.object({
  fieldKey: z.string().trim().min(1).max(80),
  unit: z.enum(unitValues),
}).strict();
const rateSignatureSchema = z.object({
  category: z.enum(categoryValues),
  itemDescription: z.string().trim().min(1).max(180),
  unit: z.enum(unitValues).exclude(["scalar"]),
}).strict();

const toolInputSchemas = {
  search_approved_formulas: z.object({
    componentKey: z.string().trim().min(1).max(80),
    inputs: z.array(fieldSignatureSchema).max(20),
    rateRequirements: z.array(rateSignatureSchema).min(1).max(10),
  }).strict(),
  retrieve_formula: z.object({ formulaId: z.string().trim().min(1).max(120) }).strict(),
  search_market_rates: z.object({
    category: z.enum(categoryValues),
    itemDescription: z.string().trim().min(1).max(180),
    unit: z.enum(unitValues).exclude(["scalar"]),
  }).strict(),
  submit_formula_proposal: z.object({ formula: formulaDefinitionSchema }).strict(),
  request_formula_calculation: z.object({
    componentKey: z.string().trim().min(1).max(80),
    formulaId: z.string().trim().min(1).max(120),
  }).strict(),
  get_pricing_status: z.object({ componentKey: z.string().trim().min(1).max(80) }).strict(),
};

const formulaExpressionSchema: Schema = {
  type: Type.OBJECT,
  description: "One node of a safe expression AST. Set op, then only the fields required by that op. Nested expressions use the same shape. constant uses value(number); input/rate use key; round uses value(expression) and optional decimals; ceil/floor use value(expression); percentage uses value(expression) and percent(expression); add/subtract/multiply/divide/min/max use left(expression) and right(expression).",
  properties: {
    op: {
      type: Type.STRING,
      enum: ["constant", "input", "rate", "round", "ceil", "floor", "percentage", "add", "subtract", "multiply", "divide", "min", "max"],
    },
    value: {
      anyOf: [
        { type: Type.NUMBER, description: "Numeric value for a constant node." },
        { type: Type.OBJECT, description: "Nested expression for round, ceil, floor, or percentage." },
      ],
    },
    key: { type: Type.STRING, description: "Declared input key for input nodes or declared rate key for rate nodes." },
    decimals: { type: Type.INTEGER, minimum: 0, maximum: 4 },
    percent: { type: Type.OBJECT, description: "Nested percentage expression." },
    left: { type: Type.OBJECT, description: "Nested left expression." },
    right: { type: Type.OBJECT, description: "Nested right expression." },
  },
  required: ["op"],
  propertyOrdering: ["op", "value", "key", "decimals", "percent", "left", "right"],
};

const formulaTestCaseSchema: Schema = {
  type: Type.OBJECT,
  description: "A deterministic example proving the formula. inputs and rates are maps keyed by the formula input/rate key. Every declared input and rate must be present with its declared unit.",
  properties: {
    name: { type: Type.STRING },
    inputs: { type: Type.OBJECT, description: "Map keyed by input key. Each value is { value: number, unit: string }." },
    rates: { type: Type.OBJECT, description: "Map keyed by rate key. Each value is { amount: number, currency: 3-letter code, unit: string }." },
    expectedAmount: { type: Type.NUMBER, minimum: 0 },
    expectedCurrency: { type: Type.STRING, description: "Three-letter currency code." },
  },
  required: ["name", "inputs", "rates", "expectedAmount", "expectedCurrency"],
};

const formulaStepSchema: Schema = {
  type: Type.OBJECT,
  description: "One ordered production-method step grounded in the cited research sources.",
  properties: {
    sequence: { type: Type.INTEGER, minimum: 1, maximum: 40 },
    operation: {
      type: Type.STRING,
      enum: ["constant", "input", "rate", "add", "subtract", "multiply", "divide", "ceil", "floor", "round", "min", "max", "percentage"],
    },
    description: { type: Type.STRING },
    sourceUrls: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["sequence", "operation", "description", "sourceUrls"],
};

const formulaAssumptionSourceSchema: Schema = {
  type: Type.OBJECT,
  description: "One formula assumption and the declared research sources that support it.",
  properties: {
    assumption: { type: Type.STRING },
    sourceUrls: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["assumption", "sourceUrls"],
};

const formulaApplicabilityConditionSchema: Schema = {
  type: Type.OBJECT,
  description: "A condition that must hold for this formula to apply. EQUALS uses a single value, IN uses an array, MIN/MAX use a number.",
  properties: {
    fieldKey: { type: Type.STRING },
    operator: { type: Type.STRING, enum: ["EQUALS", "IN", "MIN", "MAX"] },
    value: {
      anyOf: [
        { type: Type.STRING },
        { type: Type.NUMBER },
        { type: Type.ARRAY, items: { anyOf: [{ type: Type.STRING }, { type: Type.NUMBER }] } },
      ],
    },
    note: { type: Type.STRING },
  },
  required: ["fieldKey", "operator", "value"],
};

export const pricingFunctionDeclarations: FunctionDeclaration[] = [
  {
    name: "search_approved_formulas",
    description: "Search the private formula registry for approved formulas matching this service, component, exact required input units, exact rate requirements, and confirmed order conditions. Also return a pending formula only when it was generated for this same analysis. Never return another order's pending formula or any rejected/retired formula.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        componentKey: { type: Type.STRING },
        inputs: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { fieldKey: { type: Type.STRING }, unit: { type: Type.STRING, enum: [...unitValues] } }, required: ["fieldKey", "unit"] } },
        rateRequirements: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { category: { type: Type.STRING, enum: [...categoryValues] }, itemDescription: { type: Type.STRING }, unit: { type: Type.STRING, enum: unitValues.filter((unit) => unit !== "scalar") } }, required: ["category", "itemDescription", "unit"] } },
      },
      required: ["componentKey", "inputs", "rateRequirements"],
    } satisfies Schema,
  },
  {
    name: "retrieve_formula",
    description: "Retrieve full formula details only for a formula ID returned by the approved formula search in this request.",
    parameters: { type: Type.OBJECT, properties: { formulaId: { type: Type.STRING } }, required: ["formulaId"] } satisfies Schema,
  },
  {
    name: "search_market_rates",
    description: "Search the bounded set of currently verified internal rates and reviewed public benchmarks for the current order location. This tool cannot return pending or unverified rates.",
    parameters: { type: Type.OBJECT, properties: { category: { type: Type.STRING, enum: [...categoryValues] }, itemDescription: { type: Type.STRING }, unit: { type: Type.STRING, enum: unitValues.filter((unit) => unit !== "scalar") } }, required: ["category", "itemDescription", "unit"] } satisfies Schema,
  },
  {
    name: "submit_formula_proposal",
    description: "Submit one proposed formula for the current component. The server validates it, checks citations, and saves it as pending review. Never include a calculated price.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        formula: {
          type: Type.OBJECT,
          properties: {
            componentKey: { type: Type.STRING },
            calculationPattern: {
              type: Type.STRING,
              enum: ["per_piece", "per_sheet", "per_side", "per_area", "per_length", "per_hour", "setup_plus_run", "percentage", "fixed_charge", "leaves_to_sheets", "sheets_per_parent_sheet", "imposition_layout", "wastage_adjustment"],
            },
            processCharacteristics: { type: Type.ARRAY, items: { type: Type.STRING } },
            steps: { type: Type.ARRAY, items: formulaStepSchema },
            testCases: { type: Type.ARRAY, items: formulaTestCaseSchema },
            componentLabel: { type: Type.STRING },
            description: { type: Type.STRING },
            inputs: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { key: { type: Type.STRING }, fieldKey: { type: Type.STRING }, unit: { type: Type.STRING, enum: [...unitValues] }, purpose: { type: Type.STRING } }, required: ["key", "fieldKey", "unit", "purpose"] } },
            rateRequirements: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { key: { type: Type.STRING }, category: { type: Type.STRING, enum: [...categoryValues] }, itemDescription: { type: Type.STRING }, unit: { type: Type.STRING, enum: unitValues.filter((unit) => unit !== "scalar") } }, required: ["key", "category", "itemDescription", "unit"] } },
            expression: formulaExpressionSchema,
            assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
            assumptionSources: { type: Type.ARRAY, items: formulaAssumptionSourceSchema },
            sources: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { name: { type: Type.STRING }, url: { type: Type.STRING }, evidence: { type: Type.STRING } }, required: ["name", "url", "evidence"] } },
            applicability: {
              type: Type.OBJECT,
              properties: {
                conditions: { type: Type.ARRAY, items: formulaApplicabilityConditionSchema },
              },
              required: ["conditions"],
            },
            outputUnit: { type: Type.STRING, enum: ["currency"] },
          },
          required: ["componentKey", "calculationPattern", "processCharacteristics", "steps", "testCases", "componentLabel", "description", "inputs", "rateRequirements", "expression", "assumptions", "assumptionSources", "sources", "outputUnit"],
        },
      },
      required: ["formula"],
    } satisfies Schema,
  },
  {
    name: "request_formula_calculation",
    description: "Ask the trusted backend to calculate this component for the current order. The backend executes only a validated formula and uses only confirmed inputs and eligible rates; the tool never accepts or returns model-calculated prices.",
    parameters: { type: Type.OBJECT, properties: { componentKey: { type: Type.STRING }, formulaId: { type: Type.STRING } }, required: ["componentKey", "formulaId"] } satisfies Schema,
  },
  {
    name: "get_pricing_status",
    description: "Check whether a component has a matching approved method, a current-order pending proposal, or unresolved requirements.",
    parameters: { type: Type.OBJECT, properties: { componentKey: { type: Type.STRING } }, required: ["componentKey"] } satisfies Schema,
  },
];

export type PricingToolRate = {
  id: string;
  category: string;
  item: string;
  unit: FormulaUnit;
  amount: number;
  currency: string;
  sourceName: string;
  sourceUrl: string | null;
  verificationStatus: string;
  locationMatch: string;
  researchedAt: string;
};

export type PricingToolContext = {
  analysisId: string;
  userId: string;
  serviceKey: string;
  componentKey: string;
  componentLabel: string;
  confirmedValues: Record<string, unknown>;
  availableInputs: Array<{ fieldKey: string; value: string | number; unit: FormulaUnit }>;
  availableRates: PricingToolRate[];
  groundedSources: Map<string, string>;
  searchResults: Array<Record<string, unknown>>;
  proposal: FormulaDefinition | null;
  proposalRecord: Record<string, unknown> | null;
  calculationRequested: boolean;
  selectedFormula: Record<string, unknown> | null;
};

function normalized(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function matchScore(expected: string, actual: string) {
  const left = new Set(normalized(expected).split(/\s+/).filter((token) => token.length > 1));
  const right = new Set(normalized(actual).split(/\s+/).filter((token) => token.length > 1));
  if (!left.size || !right.size) return 0;
  return [...left].filter((token) => right.has(token)).length / Math.min(left.size, right.size);
}

async function auditTool(context: PricingToolContext, input: {
  name: string; outcome: string; args: Record<string, unknown>; result: Record<string, unknown>; formulaId?: string;
}) {
  await recordPricingFormulaToolAudit({
    analysisId: context.analysisId,
    userId: context.userId,
    formulaId: input.formulaId,
    toolName: input.name,
    outcome: input.outcome,
    input: input.args,
    result: input.result,
  });
}

export async function executePricingFunctionCall(call: FunctionCall, context: PricingToolContext) {
  const name = call.name ?? "unknown";
  const args = call.args ?? {};
  let result: Record<string, unknown>;
  let formulaId: string | undefined;
  try {
    switch (name) {
      case "search_approved_formulas": {
        const parsed = toolInputSchemas.search_approved_formulas.parse(args);
        if (parsed.componentKey !== context.componentKey) throw new Error("Component is outside the current order scope.");
        if (parsed.inputs.some((input, index) => parsed.inputs.findIndex((item) => item.fieldKey === input.fieldKey) !== index)) throw new Error("Input signature contains duplicate fields.");
        if (parsed.rateRequirements.some((input, index) => parsed.rateRequirements.findIndex((item) => item.category === input.category && item.itemDescription === input.itemDescription && item.unit === input.unit) !== index)) throw new Error("Rate signature contains duplicate rates.");
        const rows = await searchApprovedFormulaMatches({
          analysisId: context.analysisId,
          serviceKey: context.serviceKey,
          componentKey: context.componentKey,
          signature: {
            inputSignature: formulaInputSignature(parsed.inputs),
            rateSignature: formulaRateSignature(parsed.rateRequirements),
          },
          confirmedValues: context.confirmedValues,
          limit: 5,
        });
        context.searchResults = rows as unknown as Array<Record<string, unknown>>;
        result = {
          matches: rows.map((row) => ({
            formulaId: row.id,
            version: row.version,
            componentKey: row.componentKey,
            componentLabel: row.componentLabel,
            formula: parseStoredFormula(row),
          })),
          count: rows.length,
          note: "Results are VALIDATED unexpired formulas or NEEDS_REVIEW formulas created by this exact analysis. Cross-order pending formulas are excluded.",
        };
        break;
      }
      case "retrieve_formula": {
        const parsed = toolInputSchemas.retrieve_formula.parse(args);
        const row = context.searchResults.find((candidate) => candidate.id === parsed.formulaId) as (typeof context.searchResults[number] & Parameters<typeof parseStoredFormula>[0]) | undefined;
        if (!row) throw new Error("Formula must be returned by the approved formula search before retrieval.");
        const formula = parseStoredFormula(row);
        context.selectedFormula = row;
        formulaId = parsed.formulaId;
        result = { formulaId, version: row.version, formula };
        break;
      }
      case "search_market_rates": {
        const parsed = toolInputSchemas.search_market_rates.parse(args);
        const rates = context.availableRates
          .filter((rate) => rate.category === parsed.category && rate.unit === parsed.unit)
          .map((rate) => ({ rate, score: matchScore(parsed.itemDescription, rate.item) }))
          .filter((entry) => entry.score >= 0.5)
          .sort((left, right) => right.score - left.score || right.rate.researchedAt.localeCompare(left.rate.researchedAt) || left.rate.id.localeCompare(right.rate.id))
          .slice(0, 10)
          .map(({ rate }) => ({ id: rate.id, item: rate.item, amount: rate.amount, currency: rate.currency, unit: rate.unit, sourceName: rate.sourceName, sourceUrl: rate.sourceUrl, verificationStatus: rate.verificationStatus, locationMatch: rate.locationMatch }));
        result = { rates, count: rates.length, note: "Only verified internal rates or reviewed benchmarks are in this result." };
        break;
      }
      case "submit_formula_proposal": {
        const parsed = toolInputSchemas.submit_formula_proposal.parse(args);
        if (parsed.formula.componentKey !== context.componentKey) throw new Error("Formula proposal is outside the current component scope.");
        const validInputs = parsed.formula.inputs.every((input) =>
          context.availableInputs.some((available) => available.fieldKey === input.fieldKey && available.unit === input.unit),
        );
        const proposal = formulaDefinitionSchema.parse(parsed.formula);
        const groundedSourceCount = proposal.sources.filter((source) => context.groundedSources.has(source.url)).length;
        context.proposal = proposal;
        result = { accepted: true, proposalValidated: true, allInputsPresentInSubmission: validInputs, groundedSourceCount, status: "pending_backend_persistence", note: "The backend will persist the proposal after checking search citations. No price has been calculated by the model." };
        break;
      }
      case "request_formula_calculation": {
        const parsed = toolInputSchemas.request_formula_calculation.parse(args);
        if (parsed.componentKey !== context.componentKey) throw new Error("Calculation request is outside the current component scope.");
        const proposedRow = context.proposalRecord;
        if (parsed.formulaId === "current_proposal" && context.proposal) {
          context.calculationRequested = true;
          result = { accepted: true, componentKey: parsed.componentKey, delegatedTo: "trusted_backend_formula_engine", modelCalculatedPrice: false };
          break;
        }
        const row = [...context.searchResults, ...(proposedRow ? [proposedRow] : [])].find((candidate) => candidate.id === parsed.formulaId) as Record<string, unknown> | undefined;
        const isApproved = row?.status === "VALIDATED";
        const isCurrentPending = row?.status === "NEEDS_REVIEW" && row.sourceAnalysisId === context.analysisId;
        if (!row || (!isApproved && !isCurrentPending)) throw new Error("Only a matching approved formula or this order's own pending proposal can be calculated.");
        context.selectedFormula = row;
        context.calculationRequested = true;
        formulaId = parsed.formulaId;
        result = { accepted: true, componentKey: parsed.componentKey, formulaId, delegatedTo: "trusted_backend_formula_engine", modelCalculatedPrice: false };
        break;
      }
      case "get_pricing_status": {
        const parsed = toolInputSchemas.get_pricing_status.parse(args);
        if (parsed.componentKey !== context.componentKey) throw new Error("Status request is outside the current component scope.");
        result = {
          componentKey: parsed.componentKey,
          approvedMatchesFound: context.searchResults.filter((item) => item.status === "VALIDATED").length,
          proposalSubmitted: context.proposal !== null,
          calculationRequested: context.calculationRequested,
          pricingReady: false,
          adminReviewRequired: context.proposal !== null || context.searchResults.some((item) => item.status === "NEEDS_REVIEW"),
        };
        break;
      }
      default:
        throw new Error("Unknown pricing tool.");
    }
    await auditTool(context, { name, outcome: "SUCCESS", args, result, formulaId });
    return { output: result };
  } catch (error) {
    const safeResult = { error: error instanceof z.ZodError ? "Tool arguments failed validation." : error instanceof Error ? error.message : "Tool request failed." };
    await auditTool(context, { name, outcome: "REJECTED", args, result: safeResult, formulaId });
    return { output: safeResult };
  }
}

export function makePricingToolContext(input: Omit<PricingToolContext, "groundedSources" | "searchResults" | "proposal" | "proposalRecord" | "calculationRequested" | "selectedFormula">): PricingToolContext {
  return { ...input, groundedSources: new Map(), searchResults: [], proposal: null, proposalRecord: null, calculationRequested: false, selectedFormula: null };
}
