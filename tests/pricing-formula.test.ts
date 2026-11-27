import { describe, expect, it } from "vitest";

import {
  formulaDefinitionSchema,
  formulaGenerationResponseSchema,
  type FormulaDefinition,
  type FormulaExpression,
} from "@/lib/pricing/formula-contract";
import { executePricingFormula } from "@/lib/pricing/formula-engine";

const base: FormulaDefinition = {
  componentKey: "page-printing",
  calculationPattern: "per_piece",
  processCharacteristics: ["impression"],
  steps: [{ sequence: 1, operation: "multiply", description: "Multiply impression count by the sourced rate.", sourceUrls: ["https://example.com/rates"] }],
  testCases: [
    { name: "ten pages", inputs: { pages: { value: 10, unit: "page" } }, rates: { printRate: { amount: 2.5, currency: "PKR", unit: "page" } }, expectedAmount: 25, expectedCurrency: "PKR" },
    { name: "twenty pages", inputs: { pages: { value: 20, unit: "page" } }, rates: { printRate: { amount: 2.5, currency: "PKR", unit: "page" } }, expectedAmount: 50, expectedCurrency: "PKR" },
  ],
  componentLabel: "Page printing",
  description: "Printing cost per page.",
  inputs: [{ key: "pages", fieldKey: "pageCount", unit: "page", purpose: "Number of pages" }],
  rateRequirements: [{ key: "printRate", category: "PRINTING", itemDescription: "A4 page", unit: "page" }],
  expression: {
    op: "multiply",
    left: { op: "input", key: "pages" },
    right: { op: "rate", key: "printRate" },
  },
  assumptions: [],
  assumptionSources: [],
  sources: [{ name: "Rate source", url: "https://example.com/rates", evidence: "Listed page rate" }],
  outputUnit: "currency",
};

const validInputs = { pages: { value: 10, unit: "page" as const } };
const validRates = { printRate: { amount: 2.5, currency: "PKR", unit: "page" as const } };

describe("formula contract", () => {
  it("accepts a safe structured formula", () => {
    expect(formulaDefinitionSchema.safeParse(base).success).toBe(true);
  });

  it("rejects unknown operations instead of executing them", () => {
    const result = formulaDefinitionSchema.safeParse({
      ...base,
      expression: { op: "eval", code: "process.exit(1)" },
    });
    expect(result.success).toBe(false);
  });

  it("rejects unknown input and rate references", () => {
    expect(formulaDefinitionSchema.safeParse({
      ...base,
      expression: { op: "input", key: "missing" },
    }).success).toBe(false);
    expect(formulaDefinitionSchema.safeParse({
      ...base,
      expression: { op: "rate", key: "missing" },
    }).success).toBe(false);
  });

  it("rejects duplicate input and rate keys", () => {
    expect(formulaDefinitionSchema.safeParse({
      ...base,
      inputs: [base.inputs[0], { ...base.inputs[0], fieldKey: "otherPageCount" }],
    }).success).toBe(false);
    expect(formulaDefinitionSchema.safeParse({
      ...base,
      rateRequirements: [base.rateRequirements[0], { ...base.rateRequirements[0], itemDescription: "Other page" }],
    }).success).toBe(false);
  });

  it("rejects expressions deeper than the supported limit", () => {
    let expression: FormulaExpression = { op: "constant", value: 1 };
    for (let index = 0; index < 13; index += 1) {
      expression = { op: "add", left: expression, right: { op: "constant", value: 1 } };
    }
    expect(formulaDefinitionSchema.safeParse({ ...base, expression }).success).toBe(false);
  });

  it("requires HTTPS sources", () => {
    expect(formulaDefinitionSchema.safeParse({
      ...base,
      sources: [{ ...base.sources[0], url: "http://example.com/rates" }],
    }).success).toBe(false);
  });

  it("accepts structured applicability conditions", () => {
    const parsed = formulaDefinitionSchema.safeParse({
      ...base,
      applicability: {
        conditions: [
          { fieldKey: "pageCount", operator: "MIN", value: 8 },
          { fieldKey: "binding", operator: "EQUALS", value: "saddle" },
        ],
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.applicability?.conditions).toHaveLength(2);
  });

  it("requires researched steps and at least two deterministic test cases for generated formulas", () => {
    expect(formulaGenerationResponseSchema.safeParse({ components: [base] }).success).toBe(true);
    expect(formulaGenerationResponseSchema.safeParse({ components: [{ ...base, testCases: [] }] }).success).toBe(false);
    expect(formulaGenerationResponseSchema.safeParse({ components: [{ ...base, steps: [] }] }).success).toBe(false);
  });

  it("rejects malformed applicability conditions", () => {
    const parsed = formulaDefinitionSchema.safeParse({
      ...base,
      applicability: {
        conditions: [{ fieldKey: "binding", operator: "IN", value: "saddle" }],
      },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("formula execution", () => {
  it("calculates a currency amount from inputs and rates", () => {
    expect(executePricingFormula({ formula: base, inputs: validInputs, rates: validRates }))
      .toEqual({ amount: 25, currency: "PKR" });
  });

  it("rounds to the requested precision", () => {
    const formula: FormulaDefinition = {
      ...base,
      expression: {
        op: "round",
        value: base.expression,
        decimals: 1,
      },
    };
    const result = executePricingFormula({
      formula,
      inputs: { pages: { value: 3, unit: "page" } },
      rates: { printRate: { amount: 1.234, currency: "PKR", unit: "page" } },
    });
    expect(result).toEqual({ amount: 3.7, currency: "PKR" });
  });

  it("supports ceiling, floor and percentage with decimal-safe arithmetic", () => {
    const percentFormula: FormulaDefinition = {
      ...base,
      expression: {
        op: "percentage",
        value: { op: "multiply", left: { op: "input", key: "pages" }, right: { op: "rate", key: "printRate" } },
        percent: { op: "constant", value: 12.5 },
      },
    };
    expect(executePricingFormula({ formula: percentFormula, inputs: validInputs, rates: validRates }))
      .toEqual({ amount: 3.125, currency: "PKR" });
    const ceilingFormula: FormulaDefinition = { ...base, expression: { op: "ceil", value: base.expression } };
    expect(executePricingFormula({ formula: ceilingFormula, inputs: validInputs, rates: validRates }))
      .toEqual({ amount: 25, currency: "PKR" });
  });

  it("rejects incompatible units", () => {
    const formula: FormulaDefinition = {
      ...base,
      expression: { op: "add", left: base.expression, right: { op: "input", key: "pages" } },
    };
    expect(() => executePricingFormula({ formula, inputs: validInputs, rates: validRates }))
      .toThrow("incompatible units");
  });

  it("rejects division by zero", () => {
    const formula: FormulaDefinition = {
      ...base,
      expression: { op: "divide", left: { op: "constant", value: 1 }, right: { op: "constant", value: 0 } },
    };
    expect(() => executePricingFormula({ formula, inputs: validInputs, rates: validRates }))
      .toThrow("divided by zero");
  });

  it("rejects a non-currency output", () => {
    const formula: FormulaDefinition = {
      ...base,
      expression: { op: "add", left: { op: "input", key: "pages" }, right: { op: "input", key: "pages" } },
    };
    expect(() => executePricingFormula({ formula, inputs: validInputs, rates: validRates }))
      .toThrow("exactly one currency amount");
  });

  it("rejects missing inputs and rates", () => {
    expect(() => executePricingFormula({ formula: base, inputs: {}, rates: validRates }))
      .toThrow("unavailable");
    expect(() => executePricingFormula({ formula: base, inputs: validInputs, rates: {} }))
      .toThrow("unavailable");
  });

  it("rejects negative and out-of-range outputs", () => {
    const currencyAmount: FormulaExpression = {
      op: "multiply",
      left: { op: "rate", key: "printRate" },
      right: { op: "input", key: "pages" },
    };
    const negative: FormulaDefinition = {
      ...base,
      expression: {
        op: "subtract",
        left: currencyAmount,
        right: { op: "multiply", left: currencyAmount, right: { op: "constant", value: 2 } },
      },
    };
    expect(() => executePricingFormula({ formula: negative, inputs: validInputs, rates: validRates }))
      .toThrow("outside the supported range");

    const oversized: FormulaDefinition = {
      ...base,
      expression: {
        op: "multiply",
        left: {
          op: "multiply",
          left: currencyAmount,
          right: { op: "constant", value: 1_000_000_000 },
        },
        right: { op: "constant", value: 1_000_000_000 },
      },
    };
    expect(() => executePricingFormula({ formula: oversized, inputs: validInputs, rates: validRates }))
      .toThrow("outside the supported range");
  });
});
