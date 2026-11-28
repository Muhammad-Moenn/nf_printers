import { describe, expect, it } from "vitest";

import { evaluateFormulaApplicability } from "@/lib/pricing/applicability";

function lookup(values: Record<string, unknown>) {
  return (fieldKey: string) => values[fieldKey];
}

describe("formula applicability", () => {
  it("accepts EQUALS and IN conditions", () => {
    const reasons = evaluateFormulaApplicability([
      { fieldKey: "binding", operator: "EQUALS", value: "Saddle" },
      { fieldKey: "colorMode", operator: "IN", value: ["CMYK", "RGB"] },
    ], lookup({ binding: "saddle", colorMode: "cmyk" }));
    expect(reasons).toEqual([]);
  });

  it("rejects mismatched string conditions with the review note", () => {
    const reasons = evaluateFormulaApplicability([
      { fieldKey: "binding", operator: "EQUALS", value: "perfect", note: "Perfect binding only" },
    ], lookup({ binding: "saddle" }));
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("Perfect binding only");
  });

  it("evaluates MIN and MAX numeric conditions", () => {
    expect(evaluateFormulaApplicability([
      { fieldKey: "pageCount", operator: "MIN", value: 8 },
      { fieldKey: "pageCount", operator: "MAX", value: 48 },
    ], lookup({ pageCount: "32" }))).toEqual([]);

    expect(evaluateFormulaApplicability([
      { fieldKey: "pageCount", operator: "MIN", value: 8 },
    ], lookup({ pageCount: "4" }))).toHaveLength(1);
  });

  it("flags conditions that cannot be verified from confirmed values", () => {
    const reasons = evaluateFormulaApplicability([
      { fieldKey: "missingField", operator: "EQUALS", value: "x" },
    ], lookup({}));
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("cannot be verified");
  });

  it("returns no reasons for an empty condition list", () => {
    expect(evaluateFormulaApplicability([], lookup({}))).toEqual([]);
  });
});
