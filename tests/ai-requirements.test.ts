import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceKnowledge } from "@/lib/ai/requirements/service-knowledge-schema";

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
  getDbUser: vi.fn(),
  getOwnedAnalysis: vi.fn(),
  createAnalysis: vi.fn(),
  saveClarification: vi.fn(),
  getActiveDraft: vi.fn(),
  syncDraftClarification: vi.fn(),
  readDesignFiles: vi.fn(),
  getCurrentServiceKnowledge: vi.fn(),
  researchServiceKnowledge: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@google/genai", () => ({
  GoogleGenAI: vi.fn().mockImplementation(() => ({
    models: { generateContent: mocks.generateContent },
  })),
  Type: { STRING: "STRING", NUMBER: "NUMBER", ARRAY: "ARRAY", OBJECT: "OBJECT" },
}));
vi.mock("@/app/actions/user_action", () => ({ GetDBUser: mocks.getDbUser }));
vi.mock("@/lib/data/printing-requirement-analyses", () => ({
  getOwnedRequirementAnalysis: mocks.getOwnedAnalysis,
  createRequirementAnalysis: mocks.createAnalysis,
  saveClarificationRound: mocks.saveClarification,
}));
vi.mock("@/lib/data/order-drafts", () => ({
  getActiveOrderDraft: mocks.getActiveDraft,
  syncOrderDraftClarification: mocks.syncDraftClarification,
}));
vi.mock("@/lib/storage/design-files", () => ({
  DesignReferenceError: class DesignReferenceError extends Error {},
  readOwnedDesignFiles: mocks.readDesignFiles,
}));
vi.mock("@/lib/ai/requirements/service-knowledge-service", () => ({
  getCurrentServiceKnowledge: mocks.getCurrentServiceKnowledge,
  researchServiceKnowledge: mocks.researchServiceKnowledge,
}));

import { handleAnalysisGet, handleAnalyzePost, handleClarifyPost } from "@/lib/ai/requirements/api-handlers";
import { InvalidRequirementError, analyzePrintingRequirement } from "@/lib/ai/requirements/analyzer";
import {
  getAnsweredFieldKeys,
  getRequirementAnalysisStatus,
  mergeClarificationPatch,
} from "@/lib/ai/requirements/clarifications";
import {
  hasValidDesignFileSignature,
  validateDesignFileSelection,
} from "@/lib/ai/requirements/design-file";
import { withGeminiRetry } from "@/lib/ai/gemini/errors";
import {
  findMissingRequirementFields,
  requirementAnalysisRequestSchema,
  validateRequirementValues,
} from "@/lib/ai/requirements/schema";
import { checkRequirementRules } from "@/lib/ai/requirements/rules";
import {
  createPrintingServiceRegistry,
  getPrintingServiceConfig,
  printingServiceRegistry,
  requirementOptions,
  type PrintingFieldConfig,
} from "@/lib/printing/requirement-config";
import type { RequirementAnalysisInput, RequirementAnalysisResult } from "@/lib/ai/requirements/schema";

const emptyModelReview = {
  normalizedValues: [],
  findings: [],
  clarificationQuestions: [],
  assumptions: [],
  summary: "The requirement was reviewed.",
};

function fixtureService() {
  const service = printingServiceRegistry.find((candidate) => candidate.enabled);
  if (!service) throw new Error("The test needs at least one configured service.");
  return service;
}

function completeValues(service: ReturnType<typeof fixtureService>) {
  const values: Record<string, string | number | string[]> = {};
  for (const field of [...service.fields, ...service.extraFields]) {
    if (field.visibleWhen && values[field.visibleWhen.key] !== field.visibleWhen.value) continue;
    if (!field.required && !field.requiredWhen) continue;
    if (field.type === "number") values[field.key] = field.min ?? 1;
    else if (field.type === "select") values[field.key] = field.options?.[0] ?? "configured-option";
    else if (field.type === "multiselect") values[field.key] = field.options?.length ? [field.options[0]] : [];
    else values[field.key] = `Test ${field.key}`;
  }
  return values;
}

function inputFor(values: Record<string, string | number | string[]>, overrides: Partial<RequirementAnalysisInput> = {}): RequirementAnalysisInput {
  return {
    serviceKey: fixtureService().key,
    values,
    extraServiceOptions: {},
    additionalNotes: "",
    locale: "en",
    ...overrides,
  };
}

function draftSnapshot() {
  return {
    form: {
      service: "Poster Printing", product: "Poster Printing", quantity: "10",
      quantityUnit: null, paperType: "", paperBrand: null, size: "",
      customWidth: null, customHeight: null, sizeUnit: null, gsm: "",
      colorMode: "", colorCount: null, sides: "", pageCount: null,
      country: null, city: null, designs: [], finishingOptions: [],
      requirements: "Original poster description.", deliveryDate: null, isReorder: false,
    },
    customFields: {},
  };
}

function readyReview() {
  mocks.generateContent.mockResolvedValue({ text: JSON.stringify(emptyModelReview) });
}

function serviceKnowledge(sourceUrl: string): ServiceKnowledge {
  return {
    overview: "A printing product with job-specific materials and finishing.",
    overviewSourceUrls: [sourceUrl],
    productVariants: [],
    productionStages: [],
    materials: [],
    equipment: [],
    designAndPrepress: [],
    wasteAndQuality: [],
    packagingAndDelivery: [],
    laborAndMachineCostDrivers: [],
    costComponents: [{
      key: "production",
      name: "Production",
      basis: "The service requires production steps selected for this job.",
      requirement: "job_dependent" as const,
      condition: "Depends on the selected job specifications.",
      units: ["copy", "job"],
      dependencies: [],
      sourceUrls: [sourceUrl],
    }],
    estimateInputs: [],
    rateCandidates: [],
    rateRanges: [],
  };
}

function serviceKnowledgeContext(knowledge = serviceKnowledge("https://research.example/default")) {
  return {
    id: "knowledge-version-1",
    serviceKey: fixtureService().key,
    serviceName: fixtureService().label,
    country: "Pakistan",
    version: 1,
    status: "RESEARCHED" as const,
    researchedAt: new Date("2026-11-22T00:00:00.000Z"),
    expiresAt: new Date("2027-05-22T00:00:00.000Z"),
    knowledge,
    reused: true,
    freshness: "fresh" as const,
    fallbackUsed: false,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readDesignFiles.mockResolvedValue([]);
  mocks.researchServiceKnowledge.mockResolvedValue(serviceKnowledgeContext());
  mocks.getCurrentServiceKnowledge.mockResolvedValue(null);
  readyReview();
});

describe("config-driven requirement analysis", () => {
  it("requires researched service inputs before marking requirements complete", async () => {
    const service = fixtureService();
    const knowledge = serviceKnowledge("https://research.example/valid");
    knowledge.estimateInputs = [{
      key: "finished-size",
      label: "Finished size",
      reason: "The finished dimensions determine material usage and cutting cost.",
      requirement: "required",
      condition: "",
      configuredFieldKey: null,
      question: "What finished size do you need?",
      appliesToComponentKeys: ["paper", "cutting"],
      sourceUrls: ["https://research.example/valid"],
    }];
    const result = await analyzePrintingRequirement(inputFor(completeValues(service)), [], {
      serviceKnowledge: knowledge,
    });

    expect(result.requirementsComplete).toBe(false);
    expect(result.missingFields).toContain("finished-size");
    expect(result.clarificationQuestions).toContainEqual({
      fieldKey: "finished-size",
      question: "What finished size do you need?",
    });
  });

  it.each([
    { name: "complete input", values: () => completeValues(fixtureService()), isComplete: true },
    { name: "incomplete input", values: () => ({}), isComplete: false },
  ])("handles $name", async ({ values, isComplete }) => {
    const service = fixtureService();
    const candidate = values();
    const validation = validateRequirementValues(candidate, service);
    expect(validation.success).toBe(true);
    if (!validation.success) return;
    expect(findMissingRequirementFields(validation.data.values, service).length === 0).toBe(isComplete);

    const result = await analyzePrintingRequirement(inputFor(candidate));
    expect(result.readyForNextPhase).toBe(isComplete);
    expect(mocks.generateContent).toHaveBeenCalledOnce();
  });

  it.each(["Book Printing", "Poster Printing", "Register Printing"])(
    "uses researched production requirements dynamically for %s",
    async (label) => {
      const service = printingServiceRegistry.find((candidate) => candidate.label === label);
      if (!service) throw new Error(`The catalog must include ${label}.`);
      const sourceUrl = `https://research.example/${service.key}`;
      const knowledge = serviceKnowledge(sourceUrl);
      const key = `${service.key}-production-detail`;
      knowledge.estimateInputs = [{
        key,
        label: "Production detail",
        reason: "The researched process needs this choice to calculate the component cost.",
        requirement: "required",
        condition: "",
        configuredFieldKey: null,
        question: "Which production option do you need?",
        appliesToComponentKeys: ["production"],
        sourceUrls: [sourceUrl],
      }];
      mocks.generateContent.mockResolvedValue({
        text: JSON.stringify({
          ...emptyModelReview,
          dynamicRequirements: [{
            key,
            label: "Production detail",
            requirement: "required",
            state: "missing",
            condition: "Needed for this production method.",
            basis: "The researched service process requires this job-specific choice.",
            evidenceSource: "service_knowledge",
            evidence: "",
            question: "Which production option do you need?",
            sourceUrls: [sourceUrl],
          }],
          clarificationQuestions: [{ fieldKey: key, question: "Which production option do you need?" }],
        }),
      });

      const result = await analyzePrintingRequirement(
        inputFor(completeValues(service), { serviceKey: service.key }),
        [],
        { serviceKnowledge: knowledge },
      );

      expect(result.dynamicRequirements).toEqual(expect.arrayContaining([
        expect.objectContaining({ key, requirement: "required", state: "missing" }),
      ]));
      expect(result.missingFields).toContain(key);
      expect(result.clarificationQuestions).toContainEqual({
        fieldKey: key,
        question: "Which production option do you need?",
      });
      expect(result).toMatchObject({ requirementsComplete: false, pricingReady: false, adminReviewRequired: false });
    },
  );

  it("does not ask for a non-price service-knowledge detail", async () => {
    const service = fixtureService();
    const sourceUrl = "https://research.example/valid";
    const knowledge = serviceKnowledge(sourceUrl);
    const key = "design-style";
    mocks.generateContent.mockResolvedValue({
      text: JSON.stringify({
        ...emptyModelReview,
        dynamicRequirements: [{
          key,
          label: "Design style",
          requirement: "required",
          state: "missing",
          condition: "",
          basis: "An aesthetic preference that does not change a cost component.",
          evidenceSource: "service_knowledge",
          evidence: "",
          question: "What design style do you prefer?",
          sourceUrls: [sourceUrl],
        }],
        clarificationQuestions: [{ fieldKey: key, question: "What design style do you prefer?" }],
      }),
    });

    const result = await analyzePrintingRequirement(inputFor(completeValues(service)), [], {
      serviceKnowledge: knowledge,
    });

    expect(result.dynamicRequirements).toEqual(expect.arrayContaining([
      expect.objectContaining({ key, requirement: "required", state: "missing" }),
    ]));
    expect(result.clarificationQuestions.map((question) => question.fieldKey)).not.toContain(key);
    expect(result.missingFields).not.toContain(key);
    expect(result.priceCriticalFieldKeys).not.toContain(key);
    expect(result).toMatchObject({ requirementsComplete: true, pricingReady: false, adminReviewRequired: true });
  });

  it("ignores service-knowledge citations that were not returned by research", async () => {
    const service = fixtureService();
    const knowledge = serviceKnowledge("https://research.example/valid");
    mocks.generateContent.mockResolvedValue({
      text: JSON.stringify({
        ...emptyModelReview,
        dynamicRequirements: [{
          key: "uncited-detail",
          label: "Uncited detail",
          requirement: "required",
          state: "missing",
          condition: "",
          basis: "Model generated this detail.",
          evidenceSource: "service_knowledge",
          evidence: "",
          question: "Choose a value.",
          sourceUrls: ["https://fake.example/invented"],
        }],
      }),
    });
    const result = await analyzePrintingRequirement(inputFor(completeValues(service)), [], {
      serviceKnowledge: knowledge,
    });
    expect(result.dynamicRequirements).toEqual([]);
    expect(result.missingFields).toEqual([]);
  });

  it.each(["1", "2", "3", "4"])("accepts configured color count %s", (colorCount) => {
    const service = fixtureService();
    const values = completeValues(service);
    if (!service.fields.some((field) => field.key === "colorCount")) return;
    values.colorCount = colorCount;
    const mode = colorCount === "1" ? "Black & White" : colorCount === "2" ? "Two Color (CMYK)" : "Full Color (CMYK)";
    values.colorMode = mode;
    expect(validateRequirementValues(values, service).success).toBe(true);
  });

  it.each(requirementOptions.sides)("accepts configured side option %s", (sides) => {
    const service = fixtureService();
    const field = service.fields.find((item) => item.key === "sides");
    if (!field) return;
    expect(field.options).toContain(sides);
    expect(validateRequirementValues({ ...completeValues(service), sides }, service).success).toBe(true);
  });

  it("validates custom dimensions and conditional required fields", () => {
    const service = fixtureService();
    const values = { ...completeValues(service), size: "Custom", width: 210, height: 297, sizeUnit: "mm" };
    const parsed = validateRequirementValues(values, service);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.missingFields).not.toContain("width");

    const missingValues = Object.fromEntries(
      Object.entries(values).filter(([key]) => key !== "width"),
    );
    const missing = validateRequirementValues(missingValues, service);
    expect(missing.success).toBe(true);
    if (missing.success) expect(missing.data.missingFields).toContain("width");
  });

  it("accepts custom select values only when the form marks that field custom", () => {
    const service = fixtureService();
    const values = { ...completeValues(service), paperType: "Customer supplied stock" };
    expect(validateRequirementValues(values, service).success).toBe(false);
    expect(validateRequirementValues(values, service, ["paperType"]).success).toBe(true);
  });

  it("keeps description and design file optional", async () => {
    const service = fixtureService();
    const values = completeValues(service);
    const base = inputFor(values);
    expect(await analyzePrintingRequirement(base)).toMatchObject({ hasDesignFile: false, additionalNotes: "" });
    readyReview();
    const pdf = new TextEncoder().encode("%PDF-1.7\n");
    const withFile = await analyzePrintingRequirement(
      inputFor(values, { additionalNotes: "Use the attached design." }),
      {
        mimeType: "application/pdf",
        base64: Buffer.from(pdf).toString("base64"),
        metadata: { name: "design.pdf", mimeType: "application/pdf", size: pdf.length },
      },
    );
    expect(withFile).toMatchObject({ hasDesignFile: true, additionalNotes: "Use the attached design." });
  });

  it("rejects unsupported, oversized, and signature-mismatched files", () => {
    expect(validateDesignFileSelection({ name: "design.gif", type: "image/gif", size: 10 }).success).toBe(false);
    expect(validateDesignFileSelection({ name: "design.pdf", type: "application/pdf", size: 10 * 1024 * 1024 + 1 }).success).toBe(false);
    expect(hasValidDesignFileSignature(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "application/pdf")).toBe(false);
  });

  it("rejects deterministic conflicting color values before Gemini", async () => {
    const service = fixtureService();
    const values = { ...completeValues(service), colorCount: "4", colorMode: "Black & White" };
    if (!service.fields.some((field) => field.key === "colorCount")) return;
    await expect(analyzePrintingRequirement(inputFor(values))).rejects.toBeInstanceOf(InvalidRequirementError);
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(checkRequirementRules(values, service, {}).length).toBeGreaterThan(0);
  });

  it("preserves confirmed values when applying a clarification patch", () => {
    const previous = inputFor({ ...completeValues(fixtureService()), product: "Confirmed product", quantity: 20 });
    const merged = mergeClarificationPatch(previous, {
      values: { quantity: 50 },
      extraServiceOptions: {},
    });
    expect(merged.values.product).toBe("Confirmed product");
    expect(merged.values.quantity).toBe(50);
  });

  it("stores an answer to a dynamic service detail in notes without creating a fake form field", () => {
    const service = fixtureService();
    const previous = inputFor(completeValues(service), { additionalNotes: "Original customer request." });
    const key = "cover-material";
    const merged = mergeClarificationPatch(previous, {
      values: { [key]: "300 gsm coated board" },
      extraServiceOptions: {},
    }, {
      clarificationQuestions: [{ fieldKey: key, question: "What cover material do you prefer?" }],
      findings: [],
      configuredFieldKeys: [...service.fields, ...service.extraFields].map((field) => field.key),
    });

    expect(merged.values).not.toHaveProperty(key);
    expect(merged.additionalNotes).toContain("Original customer request.");
    expect(merged.additionalNotes).toContain(
      "AI asked (cover-material): What cover material do you prefer?\nCustomer answered: 300 gsm coated board",
    );
    expect(getAnsweredFieldKeys({ values: { [key]: "300 gsm coated board" }, extraServiceOptions: {} })).toContain(key);
  });

  it("never lets Gemini replace a customer-confirmed field", async () => {
    mocks.generateContent.mockResolvedValue({
      text: JSON.stringify({
        ...emptyModelReview,
        normalizedValues: [{ fieldKey: "product", value: "AI replacement" }],
      }),
    });
    const service = fixtureService();
    const input = inputFor({ ...completeValues(service), product: "Confirmed product" });
    const result = await analyzePrintingRequirement(input);
    expect(result.normalizedValues.product).toBe("Confirmed product");
    expect(result.fieldSources.product).toBe("customer");
  });

  it("does not ask again for quantity or city explicitly extracted from the poster description", async () => {
    const posterService = printingServiceRegistry.find((candidate) => candidate.label === "Poster Printing");
    if (!posterService) throw new Error("The catalog must include Poster Printing.");
    const notes = "I need 300 posters printed for my business. I want them in a large size with good-quality paper and full-color printing. The colors and text should look clear, and my logo should be printed properly. We do not need lamination. I will share the poster design. Please produce them in Multan.";
    mocks.generateContent.mockResolvedValue({
      text: JSON.stringify({
        ...emptyModelReview,
        normalizedValues: [
          { fieldKey: "quantity", value: 300, evidenceSource: "notes", evidence: "300 posters", confidence: "high" },
          { fieldKey: "city", value: "Multan", evidenceSource: "notes", evidence: "in Multan", confidence: "high" },
        ],
        clarificationQuestions: [
          { fieldKey: "quantity", question: "How many posters do you need?" },
          { fieldKey: "city", question: "Which city should receive the order?" },
          { fieldKey: "size", question: "Which exact size should we use for the large poster?" },
        ],
      }),
    });

    const result = await analyzePrintingRequirement(inputFor({}, {
      serviceKey: posterService.key,
      additionalNotes: notes,
    }));

    expect(result.normalizedValues).toMatchObject({ quantity: 300, city: "Multan" });
    expect(result.clarificationQuestions.map((question) => question.fieldKey)).not.toContain("quantity");
    expect(result.clarificationQuestions.map((question) => question.fieldKey)).not.toContain("city");
    expect(result.clarificationQuestions.map((question) => question.fieldKey)).toContain("size");
  });

  it("caps clarification rounds and identifies answered fields", () => {
    const previous: RequirementAnalysisResult = {
      service: { key: "fixture", label: "Fixture" },
      normalizedValues: {},
      fieldSources: {},
      fieldStatuses: {},
      fieldProvenance: {},
      analysisHistory: [],
      assumptions: [],
      extraServiceOptions: {},
      additionalNotes: "",
      designFile: null,
      designDetectedFields: [],
      productionComponents: [],
      dynamicRequirements: [],
      hasDesignFile: false,
      missingFields: [],
      findings: [],
      clarificationQuestions: [{ fieldKey: "quantity", question: "How many are needed?" }],
      summary: "Review needed.",
      readyForNextPhase: false,
    };
    const answerKeys = getAnsweredFieldKeys({ values: { quantity: 100 }, extraServiceOptions: {} });
    expect(answerKeys).toContain("quantity");
    expect(getRequirementAnalysisStatus(previous, 2)).toBe("NEEDS_CLARIFICATION");
    expect(getRequirementAnalysisStatus(previous, 3)).toBe("NEEDS_REVIEW");
  });

  it("adds and removes a service using registry configuration only", () => {
    const base = fixtureService();
    const extra: PrintingFieldConfig = {
      key: "specialInstructions",
      label: { en: "Special instructions", ur: "خصوصی ہدایات" },
      labelKey: "specialInstructions",
      type: "text",
      required: true,
      maxLength: 100,
    };
    const registry = createPrintingServiceRegistry(
      [{ title: `${base.label} Config Fixture`, slug: "config-fixture" }],
      { "config-fixture": { fields: base.fields, extraFields: [extra] } },
    );
    const added = getPrintingServiceConfig("config-fixture", registry);
    expect(added?.extraFields).toContain(extra);
    if (!added) throw new Error("The config fixture service should exist.");
    expect(validateRequirementValues({ ...completeValues(base), specialInstructions: "Handle carefully" }, added).success).toBe(true);
    expect(getPrintingServiceConfig("config-fixture", registry.filter((item) => item.key !== "config-fixture"))).toBeUndefined();
  });
});

describe("Gemini retries and route ownership", () => {
  it.each([
    { user: null, origin: "https://printers.example", status: 401 },
    { user: { id: "employee-a", role: "EMPLOYEE" }, origin: "https://printers.example", status: 403 },
    { user: { id: "customer-a", role: "CUSTOMER" }, origin: "https://attacker.example", status: 403 },
  ])("rejects analysis requests before Gemini for unauthorized contexts ($status)", async ({ user, origin, status }) => {
    mocks.getDbUser.mockResolvedValue(user);
    const response = await handleAnalyzePost(new Request("https://printers.example/api/ai/analyze", {
      method: "POST",
      headers: { origin, host: "printers.example", "content-type": "application/json" },
      body: "{}",
    }));
    if (!response) throw new Error("The analysis route should return a response.");
    expect(response.status).toBe(status);
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(mocks.createAnalysis).not.toHaveBeenCalled();
  });

  it("rejects oversized analysis bodies before parsing or calling Gemini", async () => {
    mocks.getDbUser.mockResolvedValue({ id: "customer-a", role: "CUSTOMER" });
    const response = await handleAnalyzePost(new Request("https://printers.example/api/ai/analyze", {
      method: "POST",
      headers: {
        origin: "https://printers.example",
        host: "printers.example",
        "content-type": "application/json",
        "content-length": String(33 * 1024),
      },
      body: "{}",
    }));
    if (!response) throw new Error("The analysis route should return a response.");
    expect(response.status).toBe(413);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it.each([
    { name: "timeout", error: Object.assign(new Error("request timeout"), { name: "TimeoutError" }) },
    { name: "quota", error: Object.assign(new Error("quota exceeded"), { status: 429 }) },
  ])("retries one mocked $name failure", async ({ error }) => {
    mocks.generateContent.mockRejectedValueOnce(error).mockResolvedValueOnce({ text: "ok" });
    const value = await withGeminiRetry(() => mocks.generateContent(), async () => {});
    expect(value).toEqual({ text: "ok" });
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  it("retries malformed model output once without making a real API call", async () => {
    mocks.generateContent.mockResolvedValueOnce({ text: "{" }).mockResolvedValueOnce({ text: "{\"ok\":true}" });
    const parsed = await withGeminiRetry(async () => {
      const response = await mocks.generateContent();
      return JSON.parse(response.text);
    }, async () => {});
    expect(parsed).toEqual({ ok: true });
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  it("does not reveal whether another customer's analysis exists", async () => {
    mocks.getDbUser.mockResolvedValue({ id: "customer-a", role: "CUSTOMER" });
    mocks.getOwnedAnalysis.mockResolvedValue(null);
    const response = await handleAnalysisGet(
      new Request("https://printers.example/api/ai/analysis/private-id"),
      { params: Promise.resolve({ id: "private-id" }) },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Requirement analysis not found." });
    expect(mocks.getOwnedAnalysis).toHaveBeenCalledWith("private-id", "customer-a");
  });

  it("analyzes and persists the structured New Order submission without file re-upload", async () => {
    const service = fixtureService();
    const input = inputFor(completeValues(service));
    const parsedRequest = requirementAnalysisRequestSchema.safeParse({ mode: "start", input });
    expect(parsedRequest.success, JSON.stringify(parsedRequest.success ? null : parsedRequest.error.issues)).toBe(true);
    mocks.getDbUser.mockResolvedValue({ id: "customer-a", role: "CUSTOMER" });
    mocks.createAnalysis.mockResolvedValue({ id: "analysis-1" });
    const response = await handleAnalyzePost(new Request("https://printers.example/api/ai/analyze", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({ mode: "start", input }),
    }));

    if (!response) throw new Error("The analyze route should return a response.");
    const payload = await response.json();
    expect(response.status, JSON.stringify(payload)).toBe(200);
    expect(payload).toMatchObject({ analysisId: "analysis-1", status: "READY_FOR_NEXT_PHASE" });
    expect(mocks.readDesignFiles).toHaveBeenCalledWith([], "customer-a");
    expect(mocks.createAnalysis).toHaveBeenCalledWith(expect.objectContaining({
      userId: "customer-a",
      submission: input,
    }));
  });

  it("does not analyze when service research is unavailable and no cached knowledge exists", async () => {
    const service = fixtureService();
    const input = inputFor(completeValues(service));
    mocks.getDbUser.mockResolvedValue({ id: "customer-no-research", role: "CUSTOMER" });
    mocks.researchServiceKnowledge.mockRejectedValue(Object.assign(new Error("quota exceeded"), { status: 429 }));

    const response = await handleAnalyzePost(new Request("https://printers.example/api/ai/analyze", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({ mode: "start", input }),
    }));

    if (!response) throw new Error("The analyze route should return a response.");
    expect(response.status).toBe(429);
    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(mocks.createAnalysis).not.toHaveBeenCalled();
  });

  it("persists stale cached service knowledge with the analysis", async () => {
    const service = fixtureService();
    const input = inputFor(completeValues(service));
    mocks.getDbUser.mockResolvedValue({ id: "customer-stale-knowledge", role: "CUSTOMER" });
    mocks.createAnalysis.mockResolvedValue({ id: "analysis-stale" });
    mocks.researchServiceKnowledge.mockResolvedValue({
      ...serviceKnowledgeContext(),
      researchedAt: new Date("2025-01-01T00:00:00.000Z"),
      expiresAt: new Date("2025-06-30T00:00:00.000Z"),
      freshness: "stale" as const,
      fallbackUsed: true,
    });

    const response = await handleAnalyzePost(new Request("https://printers.example/api/ai/analyze", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({ mode: "start", input }),
    }));

    if (!response) throw new Error("The analyze route should return a response.");
    expect(response.status).toBe(200);
    expect(mocks.createAnalysis).toHaveBeenCalledWith(expect.objectContaining({
      result: expect.objectContaining({
        serviceKnowledgeSnapshot: expect.objectContaining({
          freshness: "stale",
          fallbackUsed: true,
        }),
      }),
    }));
  });

  it("persists a validated production plan with the completed analysis", async () => {
    const service = fixtureService();
    const input = inputFor(completeValues(service), {
      additionalNotes: "Print 100 copies on art paper.",
    });
    const planProposal = {
      components: [{
        componentKey: "production",
        componentLabel: "Print production",
        description: "Print the confirmed copies.",
        category: "production",
        categoryLabel: "Production",
        requirement: "required",
        origin: "customer_requested",
        productionProcess: "Offset printing",
        quantityUnit: "copy",
        specifications: [],
        dependencies: [],
        rateCategory: "PRINTING",
        rateItemDescription: "Offset printing",
        evidenceSource: "notes",
        evidence: "Print 100 copies on art paper.",
        sourceUrls: [],
      }],
      excludedComponents: [],
      missingInputs: [],
      assumptions: [],
      summary: "Print the confirmed copies.",
    };
    mocks.getDbUser.mockResolvedValue({ id: "customer-plan", role: "CUSTOMER" });
    mocks.createAnalysis.mockResolvedValue({ id: "analysis-plan" });
    mocks.generateContent
      .mockResolvedValueOnce({ text: JSON.stringify(emptyModelReview) })
      .mockResolvedValueOnce({ text: JSON.stringify(planProposal) });

    const response = await handleAnalyzePost(new Request("https://printers.example/api/ai/analyze", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({ mode: "start", input }),
    }));
    if (!response) throw new Error("The analyze route should return a response.");
    const payload = await response.json();

    expect(response.status, JSON.stringify(payload)).toBe(200);
    expect(payload).toMatchObject({
      analysisId: "analysis-plan",
      status: "READY_FOR_NEXT_PHASE",
      productionPlan: {
        planVersion: 1,
        status: "COMPLETE",
        components: [expect.objectContaining({ componentKey: "production" })],
      },
    });
    expect(mocks.createAnalysis).toHaveBeenCalledWith(expect.objectContaining({
      result: expect.objectContaining({
        productionPlan: expect.objectContaining({ status: "COMPLETE" }),
      }),
    }));
  });

  it("keeps a complete analysis out of staff review when plan generation needs a retry", async () => {
    const service = fixtureService();
    const input = inputFor(completeValues(service));
    mocks.getDbUser.mockResolvedValue({ id: "customer-plan-retry", role: "CUSTOMER" });
    mocks.createAnalysis.mockResolvedValue({ id: "analysis-plan-retry" });
    mocks.generateContent
      .mockResolvedValueOnce({ text: JSON.stringify(emptyModelReview) })
      .mockResolvedValueOnce({ text: JSON.stringify(emptyModelReview) });

    const response = await handleAnalyzePost(new Request("https://printers.example/api/ai/analyze", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({ mode: "start", input }),
    }));
    if (!response) throw new Error("The analyze route should return a response.");
    const payload = await response.json();

    expect(response.status, JSON.stringify(payload)).toBe(200);
    expect(payload).toMatchObject({
      analysisId: "analysis-plan-retry",
      status: "READY_FOR_NEXT_PHASE",
      requirementsComplete: true,
      pricingReady: false,
      adminReviewRequired: false,
      productionPlan: null,
    });
    expect(mocks.createAnalysis).toHaveBeenCalledWith(expect.objectContaining({
      result: expect.objectContaining({
        requirementsComplete: true,
        adminReviewRequired: false,
        productionPlan: null,
      }),
    }));
  });

  it("persists researched dynamic questions inside the existing New Order analysis record", async () => {
    const service = printingServiceRegistry.find((candidate) => candidate.label === "Poster Printing");
    if (!service) throw new Error("The catalog must include Poster Printing.");
    const sourceUrl = "https://research.example/poster-production";
    const key = "poster-stock-finish";
    const input = inputFor(completeValues(service), { serviceKey: service.key });
    const knowledge = serviceKnowledge(sourceUrl);
    knowledge.estimateInputs = [{
      key,
      label: "Stock finish",
      reason: "The researched finish changes the production cost.",
      requirement: "required",
      condition: "",
      configuredFieldKey: null,
      question: "What surface finish should the poster use?",
      appliesToComponentKeys: ["production"],
      sourceUrls: [sourceUrl],
    }];
    mocks.getDbUser.mockResolvedValue({ id: "customer-dynamic", role: "CUSTOMER" });
    mocks.createAnalysis.mockResolvedValue({ id: "analysis-dynamic" });
    mocks.researchServiceKnowledge.mockResolvedValue(serviceKnowledgeContext(knowledge));
    mocks.generateContent.mockResolvedValue({
      text: JSON.stringify({
        ...emptyModelReview,
        dynamicRequirements: [{
          key,
          label: "Stock finish",
          requirement: "required",
          state: "missing",
          condition: "",
          basis: "The researched production detail needs a customer choice.",
          evidenceSource: "service_knowledge",
          evidence: "",
          question: "What surface finish should the poster use?",
          sourceUrls: [sourceUrl],
        }],
      }),
    });

    const response = await handleAnalyzePost(new Request("https://printers.example/api/ai/analyze", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({ mode: "start", input }),
    }));
    if (!response) throw new Error("The analyze route should return a response.");
    const payload = await response.json();

    expect(response.status, JSON.stringify(payload)).toBe(200);
    expect(payload).toMatchObject({
      analysisId: "analysis-dynamic",
      status: "NEEDS_CLARIFICATION",
      requirementsComplete: false,
      pricingReady: false,
      adminReviewRequired: false,
      clarificationQuestions: [{ fieldKey: key, question: "What surface finish should the poster use?" }],
    });
    expect(mocks.createAnalysis).toHaveBeenCalledWith(expect.objectContaining({
      result: expect.objectContaining({
        dynamicRequirements: [expect.objectContaining({ key, sourceUrls: [sourceUrl] })],
        requirementsComplete: false,
      }),
    }));
  });

  it("requires confirmation before changing customer values and persists clarification history", async () => {
    const service = fixtureService();
    const values = { ...completeValues(service), quantity: 10 };
    const input = inputFor(values);
    const previous: RequirementAnalysisResult = {
      service: { key: service.key, label: service.label },
      normalizedValues: values,
      fieldSources: Object.fromEntries(Object.keys(input.values).map((key) => [key, "customer"])),
      fieldStatuses: Object.fromEntries(Object.keys(input.values).map((key) => [key, "customer_confirmed"])),
      fieldProvenance: Object.fromEntries(Object.keys(input.values).map((key) => [key, "customer_entered"])),
      analysisHistory: [],
      assumptions: [],
      extraServiceOptions: {},
      additionalNotes: "",
      designFile: null,
      designDetectedFields: [],
      productionComponents: [],
      dynamicRequirements: [],
      hasDesignFile: false,
      missingFields: [],
      findings: [],
      clarificationQuestions: [{ fieldKey: "quantity", question: "Please confirm the quantity." }],
      summary: "Please confirm the quantity.",
      readyForNextPhase: false,
    };
    mocks.getDbUser.mockResolvedValue({ id: "customer-a", role: "CUSTOMER" });
    mocks.getOwnedAnalysis.mockResolvedValue({
      id: "analysis-clarify",
      userId: "customer-a",
      serviceKey: service.key,
      originalSubmission: input,
      currentSubmission: input,
      analysisResult: previous,
      clarificationRound: 0,
      status: "NEEDS_CLARIFICATION",
      designFileKey: null,
      orderDraftId: "draft-clarify",
    });
    mocks.saveClarification.mockResolvedValue(true);
    mocks.getActiveDraft.mockResolvedValue({ currentSnapshot: draftSnapshot() });
    mocks.syncDraftClarification.mockResolvedValue(true);

    const post = (confirmedFieldKeys: string[]) => handleClarifyPost(new Request("https://printers.example/api/ai/clarify", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({
        mode: "clarify",
        analysisId: "analysis-clarify",
        patch: {
          values: { quantity: 20 },
          extraServiceOptions: {},
          customFieldKeys: [],
          confirmedFieldKeys,
        },
      }),
    }));

    const rejected = await post([]);
    if (!rejected) throw new Error("The clarify route should return a response.");
    expect(rejected.status).toBe(400);
    expect(mocks.generateContent).not.toHaveBeenCalled();

    const accepted = await post(["quantity"]);
    if (!accepted) throw new Error("The clarify route should return a response.");
    const payload = await accepted.json();
    expect(accepted.status, JSON.stringify(payload)).toBe(200);
    expect(payload.currentSubmission.values.quantity).toBe(20);
    expect(payload.currentSubmission.additionalNotes).toContain(
      "AI asked (quantity): Please confirm the quantity.\nCustomer answered: 20",
    );
    expect(payload.clarificationHistory).toEqual(expect.arrayContaining([
      expect.objectContaining({ fieldKey: "quantity", sender: "customer", text: "20", confirmed: true }),
    ]));
    expect(mocks.saveClarification).toHaveBeenCalledWith(expect.objectContaining({
      currentSubmission: expect.objectContaining({
        values: expect.objectContaining({ quantity: 20 }),
        additionalNotes: expect.stringContaining("AI asked (quantity): Please confirm the quantity.\nCustomer answered: 20"),
      }),
      result: expect.objectContaining({ clarificationHistory: expect.any(Array) }),
    }));
    expect(mocks.syncDraftClarification).toHaveBeenCalledWith(expect.objectContaining({
      id: "draft-clarify",
      userId: "customer-a",
      submission: expect.objectContaining({
        additionalNotes: expect.stringContaining("AI asked (quantity): Please confirm the quantity.\nCustomer answered: 20"),
      }),
    }));
  });

  it("persists dynamic clarification answers in the current requirement and structured history", async () => {
    const service = fixtureService();
    const values = completeValues(service);
    const input = inputFor(values, { additionalNotes: "Original request text." });
    const key = "production-stock-choice";
    const previous: RequirementAnalysisResult = {
      service: { key: service.key, label: service.label },
      normalizedValues: values,
      fieldSources: Object.fromEntries(Object.keys(input.values).map((fieldKey) => [fieldKey, "customer"])),
      fieldStatuses: Object.fromEntries(Object.keys(input.values).map((fieldKey) => [fieldKey, "customer_confirmed"])),
      fieldProvenance: Object.fromEntries(Object.keys(input.values).map((fieldKey) => [fieldKey, "customer_entered"])),
      analysisHistory: [],
      assumptions: [],
      extraServiceOptions: {},
      additionalNotes: input.additionalNotes,
      designFile: null,
      designDetectedFields: [],
      productionComponents: [],
      dynamicRequirements: [],
      hasDesignFile: false,
      missingFields: [key],
      findings: [],
      clarificationQuestions: [{ fieldKey: key, question: "Which stock should we use?" }],
      summary: "A job-specific production detail needs clarification.",
      readyForNextPhase: false,
      requirementsComplete: false,
      pricingReady: false,
      adminReviewRequired: false,
    };
    mocks.getDbUser.mockResolvedValue({ id: "customer-dynamic-answer", role: "CUSTOMER" });
    mocks.getOwnedAnalysis.mockResolvedValue({
      id: "analysis-dynamic-answer",
      userId: "customer-dynamic-answer",
      serviceKey: service.key,
      originalSubmission: input,
      currentSubmission: input,
      analysisResult: previous,
      clarificationRound: 0,
      status: "NEEDS_CLARIFICATION",
      designFileKey: null,
    });
    mocks.saveClarification.mockResolvedValue(true);

    const response = await handleClarifyPost(new Request("https://printers.example/api/ai/clarify", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({
        mode: "clarify",
        analysisId: "analysis-dynamic-answer",
        patch: { values: { [key]: "Matte coated stock" }, extraServiceOptions: {} },
      }),
    }));

    if (!response) throw new Error("The clarify route should return a response.");
    const payload = await response.json();
    expect(response.status, JSON.stringify(payload)).toBe(200);
    expect(payload.currentSubmission.values).not.toHaveProperty(key);
    expect(payload.currentSubmission.additionalNotes).toContain(
      "AI asked (production-stock-choice): Which stock should we use?\nCustomer answered: Matte coated stock",
    );
    expect(payload.clarificationHistory).toEqual(expect.arrayContaining([
      expect.objectContaining({ fieldKey: key, sender: "customer", text: "Matte coated stock", confirmed: true }),
    ]));
    expect(mocks.saveClarification).toHaveBeenCalledWith(expect.objectContaining({
      currentSubmission: expect.objectContaining({
        additionalNotes: expect.stringContaining("Matte coated stock"),
      }),
      result: expect.objectContaining({ clarificationHistory: expect.any(Array) }),
    }));
  });

  it("accepts a long general requirement answer without failing history validation", async () => {
    const service = fixtureService();
    const values = completeValues(service);
    const input = inputFor(values);
    const previous: RequirementAnalysisResult = {
      service: { key: service.key, label: service.label },
      normalizedValues: values,
      fieldSources: Object.fromEntries(Object.keys(input.values).map((key) => [key, "customer"])),
      fieldStatuses: Object.fromEntries(Object.keys(input.values).map((key) => [key, "customer_confirmed"])),
      fieldProvenance: Object.fromEntries(Object.keys(input.values).map((key) => [key, "customer_entered"])),
      analysisHistory: [],
      assumptions: [],
      extraServiceOptions: {},
      additionalNotes: "",
      designFile: null,
      designDetectedFields: [],
      productionComponents: [],
      dynamicRequirements: [],
      hasDesignFile: false,
      missingFields: [],
      findings: [],
      clarificationQuestions: [],
      summary: "Add any other requirement details.",
      readyForNextPhase: false,
    };
    mocks.getDbUser.mockResolvedValue({ id: "customer-a", role: "CUSTOMER" });
    mocks.getOwnedAnalysis.mockResolvedValue({
      id: "analysis-notes",
      userId: "customer-a",
      serviceKey: service.key,
      originalSubmission: input,
      currentSubmission: input,
      analysisResult: previous,
      clarificationRound: 0,
      status: "NEEDS_CLARIFICATION",
      designFileKey: null,
    });
    mocks.saveClarification.mockResolvedValue(true);
    const longAnswer = "Please add a matte finish and deliver before the event. ".repeat(30).trim();
    expect(longAnswer.length).toBeGreaterThan(500);

    const response = await handleClarifyPost(new Request("https://printers.example/api/ai/clarify", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({
        mode: "clarify",
        analysisId: "analysis-notes",
        patch: { values: {}, extraServiceOptions: {}, additionalNotes: longAnswer },
      }),
    }));

    if (!response) throw new Error("The clarify route should return a response.");
    const payload = await response.json();
    expect(response.status, JSON.stringify(payload)).toBe(200);
    expect(payload.currentSubmission.additionalNotes).toContain(longAnswer);
    expect(payload.clarificationHistory).toEqual(expect.arrayContaining([
      expect.objectContaining({ fieldKey: "additionalNotes", sender: "customer", text: longAnswer }),
    ]));
  });

  it("passes only owner-scoped existing artwork bytes to mocked Gemini", async () => {
    const service = fixtureService();
    const input = { ...inputFor(completeValues(service)), designKeys: ["owned-design"] };
    const bytes = new TextEncoder().encode("%PDF-1.7\n");
    mocks.getDbUser.mockResolvedValue({ id: "customer-a", role: "CUSTOMER" });
    mocks.readDesignFiles.mockResolvedValue([{
      key: "owned-design",
      bytes,
      mimeType: "application/pdf",
      metadata: { name: "design.pdf", mimeType: "application/pdf", size: bytes.length },
    }]);
    mocks.createAnalysis.mockResolvedValue({ id: "analysis-2" });
    const response = await handleAnalyzePost(new Request("https://printers.example/api/ai/analyze", {
      method: "POST",
      headers: { origin: "https://printers.example", host: "printers.example", "content-type": "application/json" },
      body: JSON.stringify({ mode: "start", input }),
    }));

    if (!response) throw new Error("The analyze route should return a response.");
    const payload = await response.json();
    expect(response.status, JSON.stringify(payload)).toBe(200);
    expect(mocks.readDesignFiles).toHaveBeenCalledWith(["owned-design"], "customer-a");
    expect(mocks.createAnalysis).toHaveBeenCalledWith(expect.objectContaining({ designFileKey: "owned-design" }));
    expect(mocks.generateContent).toHaveBeenCalledWith(expect.objectContaining({
      contents: expect.arrayContaining([expect.objectContaining({
        parts: expect.arrayContaining([expect.objectContaining({
          inlineData: { mimeType: "application/pdf", data: Buffer.from(bytes).toString("base64") },
        })]),
      })]),
    }));
  });
});
