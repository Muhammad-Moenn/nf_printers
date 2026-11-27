import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { formulaInputSignature, formulaRateSignature } from "@/lib/pricing/formula-signatures";

describe("formula registry signatures", () => {
  it("normalizes field ordering while preserving units", () => {
    const left = formulaInputSignature([
      { fieldKey: "quantity", unit: "copy" },
      { fieldKey: "pageCount", unit: "page" },
    ]);
    const right = formulaInputSignature([
      { fieldKey: "pageCount", unit: "page" },
      { fieldKey: "quantity", unit: "copy" },
    ]);
    expect(left).toBe(right);
    expect(formulaInputSignature([{ fieldKey: "quantity", unit: "page" }])).not.toBe(left);
  });

  it("normalizes equivalent rate descriptions but distinguishes category and unit", () => {
    const left = formulaRateSignature([{ category: "PAPER", itemDescription: "A4 Paper 80 GSM", unit: "ream" }]);
    const equivalent = formulaRateSignature([{ category: "PAPER", itemDescription: " a4-paper 80 gsm ", unit: "ream" }]);
    expect(left).toBe(equivalent);
    expect(formulaRateSignature([{ category: "PAPER", itemDescription: "A4 Paper 80 GSM", unit: "sheet" }])).not.toBe(left);
    expect(formulaRateSignature([{ category: "PRINTING", itemDescription: "A4 Paper 80 GSM", unit: "ream" }])).not.toBe(left);
  });
});
