import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
  getDbUser: vi.fn(),
  getOwnedAnalysis: vi.fn(),
  isAnalysisStale: vi.fn(),
  saveExternalRates: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@google/genai", () => ({
  Type: { STRING: "STRING", NUMBER: "NUMBER", ARRAY: "ARRAY", OBJECT: "OBJECT" },
}));
vi.mock("@/app/actions/user_action", () => ({ GetDBUser: mocks.getDbUser }));
vi.mock("@/lib/data/printing-requirement-analyses", () => ({
  getOwnedRequirementAnalysis: mocks.getOwnedAnalysis,
}));
vi.mock("@/lib/data/market-rates", () => ({ saveExternalMarketRates: mocks.saveExternalRates }));
vi.mock("@/lib/data/order-drafts", () => ({ isActiveOrderDraftAnalysisStale: mocks.isAnalysisStale }));
vi.mock("@/lib/rate-limit", () => ({
  getClientIp: () => "127.0.0.1",
  rateLimit: () => ({ success: true, retryAfterSeconds: 0 }),
}));
vi.mock("@/lib/ai/gemini/client", () => ({
  getGeminiClient: () => ({ models: { generateContent: mocks.generateContent } }),
  generateGeminiContent: (...args: unknown[]) => mocks.generateContent(...args),
  generateGeminiContentOnce: (...args: unknown[]) => mocks.generateContent(...args),
}));

import { handleMarketResearchPost } from "@/lib/ai/requirements/market-research-handler";

const candidate = {
  category: "paper",
  item: "A4 80 GSM paper",
  amount: 1250,
  currency: "PKR",
  unit: "ream",
  locationMatch: "city",
  locationNote: "Local shop listing",
  sourceUrl: "https://supplier.example/rates",
  evidence: "One ream listed at PKR 1,250",
};
const modelResult = {
  searchedCategories: ["paper"],
  categoriesWithoutCitedRate: [],
  rates: [candidate],
};
const productionPlan = {
  serviceKey: "document-printing",
  serviceLabel: "Document Printing",
  planVersion: 1,
  status: "COMPLETE",
  components: [{
    componentKey: "paper",
    componentLabel: "A4 paper",
    description: "Paper stock for the job",
    category: "paper",
    categoryLabel: "Paper",
    requirement: "required",
    condition: "",
    conditionFieldKey: null,
    conditionExpectedValue: null,
    origin: "customer_requested",
    productionProcess: "Sheet printing",
    quantity: { value: 100, unit: "sheet", basis: "Customer quantity", inputs: [], status: "derived" },
    specifications: [{
      name: "GSM",
      value: "80",
      unit: "gsm",
      source: "customer_field",
      evidenceFieldKey: "gsm",
      evidence: "80",
    }],
    dependencies: [],
    calculationMethod: { kind: "per_sheet", description: "Per sheet" },
    rateRequirement: {
      category: "PAPER",
      itemDescription: "A4 80 GSM paper",
      unit: "sheet",
      notes: "Local supplier",
    },
    rateStatus: "MISSING",
    rateEvidence: null,
    evidenceSource: "field",
    evidenceFieldKey: "paperType",
    evidence: "A4 paper",
    sourceUrls: [],
  }],
  excludedComponents: [],
  missingInputs: [],
  assumptions: ["Standard wastage applies."],
  summary: "Print the requested sheets.",
  generatedAt: "2026-01-01T00:00:00.000Z",
};

function request() {
  return new Request("https://printers.example/api/ai/market-research", {
    method: "POST",
    headers: {
      origin: "https://printers.example",
      host: "printers.example",
      "content-type": "application/json",
    },
    body: JSON.stringify({ analysisId: "analysis-1" }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDbUser.mockResolvedValue({ id: "owner-1", role: "CUSTOMER" });
  mocks.getOwnedAnalysis.mockResolvedValue({
    id: "analysis-1",
    serviceKey: "document-printing",
    status: "READY_FOR_NEXT_PHASE",
    currentSubmission: {
      serviceKey: "document-printing",
      values: { country: "Pakistan", city: "Lahore" },
    },
    analysisResult: {
      service: { key: "document-printing", label: "Document Printing" },
      normalizedValues: { country: "Pakistan", city: "Lahore" },
      fieldSources: { country: "customer", city: "customer" },
      extraServiceOptions: {},
      additionalNotes: "",
      designFile: null,
      hasDesignFile: false,
      missingFields: [],
      findings: [],
      clarificationQuestions: [],
      summary: "Requirements are ready.",
      readyForNextPhase: true,
      productionPlan,
    },
  });
  mocks.generateContent.mockResolvedValue({
    text: JSON.stringify(modelResult),
    candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: candidate.sourceUrl, title: "Supplier rates" } }] } }],
  });
  mocks.saveExternalRates.mockResolvedValue({ runId: "run-1", savedCount: 1 });
  mocks.isAnalysisStale.mockResolvedValue(false);
});

describe("location-based market research", () => {
  it("saves only cited candidates against the owner's ready analysis", async () => {
    const response = await handleMarketResearchPost(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 1, missingCategories: [] });
    expect(mocks.getOwnedAnalysis).toHaveBeenCalledWith("analysis-1", "owner-1");
    expect(mocks.saveExternalRates).toHaveBeenCalledWith(expect.objectContaining({
      analysisId: "analysis-1",
      createdById: "owner-1",
      country: "Pakistan",
      city: "Lahore",
      serviceKey: "document-printing",
      searchedCategories: ["paper"],
      missingCategories: [],
      rates: [expect.objectContaining({ sourceName: "Supplier rates", verificationStatus: "UNVERIFIED_BENCHMARK" })],
    }));
  });

  it("includes researched production components in the market research prompt", async () => {
    const response = await handleMarketResearchPost(request());

    expect(response.status).toBe(200);
    const prompt = String(mocks.generateContent.mock.calls[0]?.[0]?.contents ?? "");
    expect(prompt).toContain("<costComponents>");
    expect(prompt).toContain("A4 80 GSM paper");
    expect(prompt).toContain("\"unit\":\"sheet\"");
    expect(prompt).toContain("GSM: 80 gsm");
  });

  it("does not search when the analysis is not ready", async () => {
    mocks.getOwnedAnalysis.mockResolvedValue({ id: "analysis-1", status: "NEEDS_CLARIFICATION" });
    const response = await handleMarketResearchPost(request());
    expect(response.status).toBe(409);
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(mocks.saveExternalRates).not.toHaveBeenCalled();
  });

  it("gates research on explicit requirement completeness over legacy readiness", async () => {
    mocks.getOwnedAnalysis.mockResolvedValue({
      id: "analysis-1",
      serviceKey: "document-printing",
      status: "READY_FOR_NEXT_PHASE",
      currentSubmission: {
        serviceKey: "document-printing",
        values: { country: "Pakistan", city: "Lahore" },
      },
      analysisResult: {
        service: { key: "document-printing", label: "Document Printing" },
        normalizedValues: { country: "Pakistan", city: "Lahore" },
        fieldSources: { country: "customer", city: "customer" },
        extraServiceOptions: {},
        additionalNotes: "",
        designFile: null,
        hasDesignFile: false,
        missingFields: [],
        findings: [],
        clarificationQuestions: [],
        summary: "Still missing production details.",
        readyForNextPhase: true,
        requirementsComplete: false,
      },
    });
    const response = await handleMarketResearchPost(request());
    expect(response.status).toBe(409);
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(mocks.saveExternalRates).not.toHaveBeenCalled();
  });

  it("blocks research when the active draft changed since the analysis", async () => {
    mocks.getOwnedAnalysis.mockResolvedValue({
      id: "analysis-1",
      serviceKey: "document-printing",
      status: "READY_FOR_NEXT_PHASE",
      orderDraftId: "draft-1",
      currentSubmission: {
        serviceKey: "document-printing",
        values: { country: "Pakistan", city: "Lahore" },
      },
      analysisResult: {
        service: { key: "document-printing", label: "Document Printing" },
        normalizedValues: { country: "Pakistan", city: "Lahore" },
        fieldSources: { country: "customer", city: "customer" },
        extraServiceOptions: {},
        additionalNotes: "",
        designFile: null,
        hasDesignFile: false,
        missingFields: [],
        findings: [],
        clarificationQuestions: [],
        summary: "Requirements are ready.",
        readyForNextPhase: true,
      },
    });
    mocks.isAnalysisStale.mockResolvedValue(true);
    const response = await handleMarketResearchPost(request());
    expect(response.status).toBe(409);
    expect(mocks.isAnalysisStale).toHaveBeenCalledWith("draft-1", "owner-1");
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(mocks.saveExternalRates).not.toHaveBeenCalled();
  });

  it("returns a retryable service error when Gemini rate limits market research", async () => {
    mocks.generateContent.mockRejectedValue(Object.assign(new Error("quota exceeded"), { status: 429 }));

    const response = await handleMarketResearchPost(request());

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(await response.json()).toEqual({
      error: "Market research is temporarily unavailable. Please try again shortly.",
    });
    expect(mocks.saveExternalRates).not.toHaveBeenCalled();
  });
});
