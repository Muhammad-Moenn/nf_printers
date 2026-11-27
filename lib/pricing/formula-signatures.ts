import "server-only";

import { createHash } from "node:crypto";

import type { FormulaDefinition, FormulaUnit } from "@/lib/pricing/formula-contract";

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function normalizeItem(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function formulaInputSignature(inputs: Array<{ fieldKey: string; unit: FormulaUnit }>) {
  return digest(inputs
    .map(({ fieldKey, unit }) => ({ fieldKey, unit }))
    .sort((left, right) => left.fieldKey.localeCompare(right.fieldKey) || left.unit.localeCompare(right.unit)));
}

export function formulaRateSignature(rates: Array<{
  category: FormulaDefinition["rateRequirements"][number]["category"];
  itemDescription: string;
  unit: FormulaDefinition["rateRequirements"][number]["unit"];
}>) {
  return digest(rates
    .map(({ category, itemDescription, unit }) => ({
      category,
      item: normalizeItem(itemDescription),
      unit,
    }))
    .sort((left, right) =>
      left.category.localeCompare(right.category) ||
      left.item.localeCompare(right.item) ||
      left.unit.localeCompare(right.unit),
    ));
}

export function getFormulaSignatures(definition: FormulaDefinition) {
  return {
    inputSignature: formulaInputSignature(definition.inputs),
    rateSignature: formulaRateSignature(definition.rateRequirements),
    processSignature: formulaProcessSignature(definition.calculationPattern, definition.processCharacteristics),
  };
}

export function formulaProcessSignature(pattern: FormulaDefinition["calculationPattern"], characteristics: string[]) {
  return createHash("sha256").update(JSON.stringify({
    pattern,
    characteristics: [...new Set(characteristics.map(normalizeItem))].sort(),
  })).digest("hex");
}
