import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/data/pricing-formulas", () => ({
  parseStoredFormula: vi.fn(),
  searchApprovedFormulaMatches: mocks.search,
}));
vi.mock("@/lib/data/pricing-audit", () => ({ recordPricingFormulaToolAudit: mocks.audit }));

import { executePricingFunctionCall, makePricingToolContext, pricingFunctionDeclarations } from "@/lib/ai/pricing/pricing-tools";

const context = () => makePricingToolContext({
  analysisId: "analysis-current",
  userId: "customer-current",
  serviceKey: "book-printing",
  componentKey: "paper-stock",
  componentLabel: "Paper stock",
  confirmedValues: { quantity: 50 },
  availableInputs: [{ fieldKey: "quantity", value: 50, unit: "copy" }],
  availableRates: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.audit.mockResolvedValue(undefined);
});

describe("controlled Gemini pricing tools", () => {
  it("exposes only the scoped server-side pricing tool set", () => {
    expect(pricingFunctionDeclarations.map((tool) => tool.name)).toEqual([
      "search_approved_formulas",
      "retrieve_formula",
      "search_market_rates",
      "submit_formula_proposal",
      "request_formula_calculation",
      "get_pricing_status",
    ]);
  });

  it("declares the complete formula proposal and expression structure to Gemini", () => {
    const submit = pricingFunctionDeclarations.find((tool) => tool.name === "submit_formula_proposal");
    const parameters = submit?.parameters as {
      properties?: { formula?: { properties?: Record<string, unknown> } };
    } | undefined;
    const formulaProperties = parameters?.properties?.formula?.properties;
    expect(formulaProperties).toHaveProperty("steps");
    expect(formulaProperties).toHaveProperty("testCases");
    expect(formulaProperties).toHaveProperty("assumptionSources");
    expect(formulaProperties).toHaveProperty("calculationPattern");
    expect(formulaProperties).toHaveProperty("processCharacteristics");
    const expression = formulaProperties?.expression as { properties?: Record<string, unknown> } | undefined;
    expect(expression?.properties).toHaveProperty("left");
    expect(expression?.properties).toHaveProperty("right");
    expect(expression?.properties).toHaveProperty("value");
    expect(expression?.properties).toHaveProperty("key");
  });

  it("accepts a fully grounded formula proposal", async () => {
    const current = context();
    const source = { name: "Paper production guide", url: "https://example.com/paper", evidence: "Sheets are priced per sheet." };
    const result = await executePricingFunctionCall({
      name: "submit_formula_proposal",
      args: {
        formula: {
          componentKey: "paper-stock",
          calculationPattern: "per_sheet",
          processCharacteristics: ["offset"],
          steps: [{ sequence: 1, operation: "multiply", description: "Multiply sheets by the paper rate.", sourceUrls: [source.url] }],
          testCases: [
            { name: "500 sheets", inputs: { quantity: { value: 500, unit: "sheet" } }, rates: { paper: { amount: 2, currency: "PKR", unit: "sheet" } }, expectedAmount: 1000, expectedCurrency: "PKR" },
            { name: "1000 sheets", inputs: { quantity: { value: 1000, unit: "sheet" } }, rates: { paper: { amount: 2, currency: "PKR", unit: "sheet" } }, expectedAmount: 2000, expectedCurrency: "PKR" },
          ],
          componentLabel: "Paper stock",
          description: "Sheet paper cost.",
          inputs: [{ key: "quantity", fieldKey: "quantity", unit: "sheet", purpose: "Number of sheets." }],
          rateRequirements: [{ key: "paper", category: "PAPER", itemDescription: "A4 paper", unit: "sheet" }],
          expression: { op: "multiply", left: { op: "input", key: "quantity" }, right: { op: "rate", key: "paper" } },
          assumptions: [],
          assumptionSources: [],
          sources: [source],
          applicability: { conditions: [] },
          outputUnit: "currency",
        },
      },
    }, current);

    expect(result.output).toMatchObject({ accepted: true, proposalValidated: true });
    expect(current.proposal?.componentKey).toBe("paper-stock");
  });

  it("scopes a registry search to server-owned service and component context and audits it", async () => {
    mocks.search.mockResolvedValue([]);
    const current = context();
    const result = await executePricingFunctionCall({
      name: "search_approved_formulas",
      args: {
        componentKey: "paper-stock",
        inputs: [{ fieldKey: "quantity", unit: "copy" }],
        rateRequirements: [{ category: "PAPER", itemDescription: "A4 paper", unit: "ream" }],
      },
    }, current);

    expect(mocks.search).toHaveBeenCalledWith(expect.objectContaining({
      analysisId: "analysis-current",
      serviceKey: "book-printing",
      componentKey: "paper-stock",
      limit: 5,
    }));
    expect(result.output).toMatchObject({ count: 0 });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      userId: "customer-current",
      toolName: "search_approved_formulas",
      outcome: "SUCCESS",
    }));
  });

  it("rejects cross-component searches and cross-order pending calculations", async () => {
    const current = context();
    const search = await executePricingFunctionCall({
      name: "search_approved_formulas",
      args: { componentKey: "binding", inputs: [], rateRequirements: [] },
    }, current);
    expect(search.output).toHaveProperty("error");
    expect(mocks.search).not.toHaveBeenCalled();

    current.searchResults = [{ id: "pending-other", status: "NEEDS_REVIEW", sourceAnalysisId: "analysis-other" }];
    const calculation = await executePricingFunctionCall({
      name: "request_formula_calculation",
      args: { componentKey: "paper-stock", formulaId: "pending-other" },
    }, current);
    expect(calculation.output).toHaveProperty("error");
    expect(current.calculationRequested).toBe(false);
    expect(mocks.audit).toHaveBeenCalledTimes(2);
    expect(mocks.audit).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "REJECTED" }));
  });

  it("accepts the current analysis pending proposal for backend calculation", async () => {
    const current = context();
    current.searchResults = [{ id: "pending-current", status: "NEEDS_REVIEW", sourceAnalysisId: "analysis-current" }];
    const calculation = await executePricingFunctionCall({
      name: "request_formula_calculation",
      args: { componentKey: "paper-stock", formulaId: "pending-current" },
    }, current);
    expect(calculation.output).toMatchObject({ delegatedTo: "trusted_backend_formula_engine", modelCalculatedPrice: false });
    expect(current.calculationRequested).toBe(true);
  });
});
