import {
  formulaDefinitionSchema,
  type FormulaDefinition,
} from "@/lib/pricing/formula-contract";
import { executePricingFormula } from "@/lib/pricing/formula-engine";

function evaluateReference(node: FormulaDefinition["expression"], inputs: FormulaDefinition["testCases"][number]["inputs"], rates: FormulaDefinition["testCases"][number]["rates"]): number {
  switch (node.op) {
    case "constant": return node.value;
    case "input": return inputs[node.key]?.value ?? NaN;
    case "rate": return rates[node.key]?.amount ?? NaN;
    case "round": {
      const scale = 10 ** (node.decimals ?? 2);
      return Math.round((evaluateReference(node.value, inputs, rates) + Number.EPSILON) * scale) / scale;
    }
    case "ceil": return Math.ceil(evaluateReference(node.value, inputs, rates));
    case "floor": return Math.floor(evaluateReference(node.value, inputs, rates));
    case "percentage": return evaluateReference(node.value, inputs, rates) * evaluateReference(node.percent, inputs, rates) / 100;
    case "add": return evaluateReference(node.left, inputs, rates) + evaluateReference(node.right, inputs, rates);
    case "subtract": return evaluateReference(node.left, inputs, rates) - evaluateReference(node.right, inputs, rates);
    case "multiply": return evaluateReference(node.left, inputs, rates) * evaluateReference(node.right, inputs, rates);
    case "divide": return evaluateReference(node.left, inputs, rates) / evaluateReference(node.right, inputs, rates);
    case "min": return Math.min(evaluateReference(node.left, inputs, rates), evaluateReference(node.right, inputs, rates));
    case "max": return Math.max(evaluateReference(node.left, inputs, rates), evaluateReference(node.right, inputs, rates));
  }
}

export type FormulaValidationResult = {
  valid: boolean;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
  testCaseResults: Array<{ name: string; passed: boolean; expected: number; actual: number | null }>;
};

export function validateFormulaDefinition(value: unknown): { definition: FormulaDefinition | null; result: FormulaValidationResult } {
  const parsed = formulaDefinitionSchema.safeParse(value);
  if (!parsed.success) return {
    definition: null,
    result: { valid: false, checks: [{ name: "schema", passed: false, detail: parsed.error.issues[0]?.message ?? "Formula schema is invalid." }], testCaseResults: [] },
  };
  const definition = parsed.data;
  const checks: FormulaValidationResult["checks"] = [
    { name: "schema", passed: true, detail: "Formula schema and operation whitelist are valid." },
    { name: "grounding", passed: definition.sources.length > 0 && definition.steps.length > 0 && definition.steps.every((step) => step.sourceUrls.length > 0), detail: "Every ordered calculation step cites researched process sources." },
    { name: "test_coverage", passed: definition.testCases.length >= 2, detail: "At least two built-in test cases are required." },
  ];
  const testCaseResults: FormulaValidationResult["testCaseResults"] = [];
  for (const testCase of definition.testCases) {
    try {
      const execution = executePricingFormula({ formula: definition, inputs: testCase.inputs, rates: testCase.rates });
      const independent = evaluateReference(definition.expression, testCase.inputs, testCase.rates);
      const tolerance = Math.max(0.01, Math.abs(testCase.expectedAmount) * 0.000001);
      const passed = execution.currency === testCase.expectedCurrency &&
        Math.abs(execution.amount - testCase.expectedAmount) <= tolerance &&
        Math.abs(independent - execution.amount) <= tolerance &&
        Number.isFinite(independent) && independent >= 0;
      testCaseResults.push({ name: testCase.name, passed, expected: testCase.expectedAmount, actual: execution.amount });
    } catch {
      testCaseResults.push({ name: testCase.name, passed: false, expected: testCase.expectedAmount, actual: null });
    }
  }
  checks.push({
    name: "built_in_test_cases",
    passed: testCaseResults.length >= 2 && testCaseResults.every((test) => test.passed),
    detail: `${testCaseResults.filter((test) => test.passed).length}/${testCaseResults.length} test cases passed deterministic and independent recalculation.`,
  });
  checks.push({
    name: "determinism",
    passed: testCaseResults.every((test) => test.passed),
    detail: "Each test case produced the same backend and independent arithmetic result.",
  });
  return { definition, result: { valid: checks.every((check) => check.passed), checks, testCaseResults } };
}
