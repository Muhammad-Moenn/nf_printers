import type { FormulaApplicabilityCondition } from "@/lib/pricing/formula-contract";
import { strictNumeric } from "@/lib/pricing/numeric";

function normalized(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

export function evaluateFormulaApplicability(
  conditions: FormulaApplicabilityCondition[],
  lookup: (fieldKey: string) => unknown,
): string[] {
  const reasons: string[] = [];
  for (const condition of conditions) {
    const raw = lookup(condition.fieldKey);
    if (raw === undefined || raw === null || String(raw).trim() === "") {
      reasons.push(
        `Formula applicability condition for '${condition.fieldKey}' cannot be verified from customer-confirmed values.`,
      );
      continue;
    }
    let met = false;
    if (condition.operator === "EQUALS") {
      met = normalized(raw) === normalized(condition.value);
    } else if (condition.operator === "IN") {
      met = Array.isArray(condition.value)
        && condition.value.some((value) => normalized(value) === normalized(raw));
    } else {
      const numeric = strictNumeric(raw);
      const limit = typeof condition.value === "number" ? condition.value : null;
      met = numeric !== null
        && limit !== null
        && (condition.operator === "MIN" ? numeric >= limit : numeric <= limit);
    }
    if (!met) {
      reasons.push(
        `Formula applicability condition for '${condition.fieldKey}' is not met${condition.note ? ` (${condition.note})` : ""}.`,
      );
    }
  }
  return reasons;
}
