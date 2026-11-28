import { Prisma } from "@prisma/client";

import type { FormulaDefinition, FormulaExpression, FormulaUnit } from "@/lib/pricing/formula-contract";

export type FormulaInputValue = { value: number; unit: FormulaUnit };
export type FormulaRateValue = {
  amount: number;
  currency: string;
  unit: Exclude<FormulaUnit, "scalar">;
};

type Dimension = Record<string, number>;
type Evaluated = { value: Prisma.Decimal; dimension: Dimension };

function normalizeDimension(dimension: Dimension): Dimension {
  return Object.fromEntries(Object.entries(dimension).filter(([, exponent]) => exponent !== 0).sort(([left], [right]) => left.localeCompare(right)));
}

function dimensionKey(dimension: Dimension) {
  return JSON.stringify(normalizeDimension(dimension));
}

function unitDimension(unit: FormulaUnit): Dimension {
  return unit === "scalar" ? {} : { [unit]: 1 };
}

function addDimensions(left: Dimension, right: Dimension, direction: 1 | -1): Dimension {
  const result = { ...left };
  for (const [key, exponent] of Object.entries(right)) result[key] = (result[key] ?? 0) + exponent * direction;
  return normalizeDimension(result);
}

function moneyDimension(currency: string): Dimension {
  return { [`currency:${currency}`]: 1 };
}

function combineValues(op: FormulaExpression["op"], left: Evaluated, right: Evaluated): Evaluated {
  switch (op) {
    case "add":
    case "subtract":
    case "min":
    case "max": {
      if (dimensionKey(left.dimension) !== dimensionKey(right.dimension)) throw new Error("Formula tried to combine incompatible units.");
      const value = op === "add" ? left.value.plus(right.value)
        : op === "subtract" ? left.value.minus(right.value)
          : op === "min" ? Prisma.Decimal.min(left.value, right.value) : Prisma.Decimal.max(left.value, right.value);
      return { value, dimension: left.dimension };
    }
    case "multiply": return { value: left.value.times(right.value), dimension: addDimensions(left.dimension, right.dimension, 1) };
    case "divide":
      if (right.value.isZero()) throw new Error("Formula divided by zero.");
      return { value: left.value.dividedBy(right.value), dimension: addDimensions(left.dimension, right.dimension, -1) };
    default: throw new Error("Unsupported formula operation.");
  }
}

function evaluateExpression(
  node: FormulaExpression,
  inputs: Readonly<Record<string, FormulaInputValue>>,
  rates: Readonly<Record<string, FormulaRateValue>>,
): Evaluated {
  switch (node.op) {
    case "constant": return { value: new Prisma.Decimal(String(node.value)), dimension: {} };
    case "input": {
      const input = inputs[node.key];
      if (!input || !Number.isFinite(input.value)) throw new Error(`Required formula input '${node.key}' is unavailable.`);
      return { value: new Prisma.Decimal(String(input.value)), dimension: unitDimension(input.unit) };
    }
    case "rate": {
      const rate = rates[node.key];
      if (!rate || !Number.isFinite(rate.amount) || rate.amount <= 0) throw new Error(`Required rate '${node.key}' is unavailable.`);
      return { value: new Prisma.Decimal(String(rate.amount)), dimension: addDimensions(moneyDimension(rate.currency), unitDimension(rate.unit), -1) };
    }
    case "round": {
      const evaluated = evaluateExpression(node.value, inputs, rates);
      return { value: evaluated.value.toDecimalPlaces(node.decimals ?? 2, Prisma.Decimal.ROUND_HALF_UP), dimension: evaluated.dimension };
    }
    case "ceil": {
      const evaluated = evaluateExpression(node.value, inputs, rates);
      return { value: evaluated.value.toDecimalPlaces(0, Prisma.Decimal.ROUND_CEIL), dimension: evaluated.dimension };
    }
    case "floor": {
      const evaluated = evaluateExpression(node.value, inputs, rates);
      return { value: evaluated.value.toDecimalPlaces(0, Prisma.Decimal.ROUND_FLOOR), dimension: evaluated.dimension };
    }
    case "percentage": {
      const value = evaluateExpression(node.value, inputs, rates);
      const percent = evaluateExpression(node.percent, inputs, rates);
      if (Object.keys(normalizeDimension(percent.dimension)).length > 0) throw new Error("Percentage must be a unitless value.");
      return { value: value.value.times(percent.value).dividedBy(100), dimension: value.dimension };
    }
    default: {
      const binary = node as Extract<FormulaExpression, { left: FormulaExpression }>;
      return combineValues(node.op, evaluateExpression(binary.left, inputs, rates), evaluateExpression(binary.right, inputs, rates));
    }
  }
}

export function executePricingFormula(input: {
  formula: FormulaDefinition;
  inputs: Readonly<Record<string, FormulaInputValue>>;
  rates: Readonly<Record<string, FormulaRateValue>>;
}) {
  const expressionResult = evaluateExpression(input.formula.expression, input.inputs, input.rates);
  const dimensionEntries = Object.entries(normalizeDimension(expressionResult.dimension));
  if (dimensionEntries.length !== 1 || dimensionEntries[0][0].slice(0, 9) !== "currency:" || dimensionEntries[0][1] !== 1) {
    throw new Error("Formula output must be exactly one currency amount.");
  }
  if (!expressionResult.value.isFinite() || expressionResult.value.isNegative() || expressionResult.value.gt("1000000000000")) {
    throw new Error("Formula output is outside the supported range.");
  }
  return { amount: expressionResult.value.toNumber(), currency: dimensionEntries[0][0].slice(9) };
}
