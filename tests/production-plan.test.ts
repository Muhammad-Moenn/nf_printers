import { describe, expect, it } from "vitest";

import {
  finalizeProductionPlan,
  type ProductionPlanModel,
} from "@/lib/ai/requirements/production-plan-schema";
import type {
  RequirementAnalysisInput,
  RequirementAnalysisResult,
} from "@/lib/ai/requirements/schema";
import {
  serviceKnowledgeSchema,
  type ServiceKnowledge,
} from "@/lib/ai/requirements/service-knowledge-schema";

const SOURCE_URL = "https://print.example/register-production";

function submission(
  values: Record<string, unknown>,
  notes = "",
): RequirementAnalysisInput {
  return {
    serviceKey: "register-printing",
    values,
    extraServiceOptions: {},
    additionalNotes: notes,
    locale: "en",
  } as RequirementAnalysisInput;
}

function analysis(
  values: Record<string, unknown>,
  overrides: Partial<RequirementAnalysisResult> = {},
): RequirementAnalysisResult {
  return {
    service: { key: "register-printing", label: "Register Printing" },
    normalizedValues: values as RequirementAnalysisResult["normalizedValues"],
    fieldSources: Object.fromEntries(Object.keys(values).map((key) => [key, "customer"])),
    fieldStatuses: {},
    fieldProvenance: Object.fromEntries(Object.keys(values).map((key) => [key, "customer_entered"])),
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
    summary: "Order requirements.",
    readyForNextPhase: true,
    requirementsComplete: true,
    pricingReady: false,
    adminReviewRequired: false,
    ...overrides,
  } as RequirementAnalysisResult;
}

function component(
  overrides: Partial<ProductionPlanModel["components"][number]> = {},
): ProductionPlanModel["components"][number] {
  return {
    componentKey: "paper_stock",
    componentLabel: "Paper stock",
    description: "Paper required for the register pages.",
    category: "paper",
    categoryLabel: "Paper",
    requirement: "required",
    condition: "",
    conditionFieldKey: "",
    conditionExpectedValue: "",
    origin: "customer_requested",
    productionProcess: "Sheet fed printing",
    quantityUnit: "sheet",
    calculationMethod: "",
    specifications: [],
    dependencies: [],
    rateCategory: "PAPER",
    rateItemDescription: "Art paper",
    rateNotes: "",
    evidenceSource: "field",
    evidenceFieldKey: "paperType",
    evidence: "Art Paper",
    sourceUrls: [],
    ...overrides,
  };
}

function proposal(
  overrides: Partial<ProductionPlanModel> = {},
): ProductionPlanModel {
  return {
    components: [component()],
    excludedComponents: [],
    missingInputs: [],
    assumptions: ["Quantities are derived from confirmed values."],
    summary: "Paper is printed and finished for the register.",
    ...overrides,
  };
}

function finish(
  input: {
    submission: RequirementAnalysisInput;
    result: RequirementAnalysisResult;
    model?: ProductionPlanModel;
    knowledge?: ServiceKnowledge | null;
    planVersion?: number;
  },
) {
  return finalizeProductionPlan({
    proposal: input.model ?? proposal(),
    serviceKey: "register-printing",
    serviceLabel: "Register Printing",
    submission: input.submission,
    result: input.result,
    knowledge: input.knowledge,
    generatedAt: "2026-01-01T00:00:00.000Z",
    planVersion: input.planVersion ?? 1,
  });
}

function knowledge(rateItem = "Art paper"): ServiceKnowledge {
  return serviceKnowledgeSchema.parse({
    overview: "Register printing uses printed sheets and optional lamination.",
    overviewSourceUrls: [SOURCE_URL],
    productVariants: [],
    productionStages: [
      {
        key: "lamination",
        name: "Lamination",
        description: "Protective film applied to printed sheets.",
        requirement: "optional",
        condition: "Only when the customer selects lamination.",
        dependencies: ["printing"],
        equipment: [],
        sourceUrls: [SOURCE_URL],
      },
    ],
    materials: [],
    equipment: [],
    designAndPrepress: [],
    wasteAndQuality: [],
    packagingAndDelivery: [],
    laborAndMachineCostDrivers: [],
    costComponents: [],
    rateCandidates: [
      {
        category: "paper",
        item: rateItem,
        amount: 12_500,
        currency: "PKR",
        unit: "sheet",
        confidence: "medium",
        locationMatch: "city",
        locationNote: "Lahore",
        sourceUrl: SOURCE_URL,
        evidence: "Art paper listed at PKR 12,500 per sheet.",
      },
    ],
  });
}

describe("dynamic production plan", () => {
  it("derives component quantities from confirmed fields and stays complete", () => {
    const values = {
      quantity: 100,
      paperType: "Art Paper",
      gsm: "130",
      size: "A4",
      extraServices: ["Lamination"],
    };
    const plan = finish({
      submission: submission(values),
      result: analysis(values),
      knowledge: knowledge(),
      model: proposal({
        components: [
          component({
            specifications: [
              {
                name: "Paper",
                value: "Art Paper",
                unit: "gsm",
                source: "customer_field",
                evidenceFieldKey: "paperType",
                evidence: "Art Paper",
                sourceUrls: [],
              },
            ],
          }),
          component({
            componentKey: "lamination",
            componentLabel: "Lamination",
            description: "Protective lamination on the printed sheets.",
            productionProcess: "Lamination",
            category: "finishing",
            categoryLabel: "Finishing",
            evidenceFieldKey: "extraServices",
            evidence: "Lamination",
            rateCategory: "LAMINATION",
            rateItemDescription: "Lamination",
          }),
        ],
      }),
    });

    expect(plan.status).toBe("COMPLETE");
    expect(plan.components).toHaveLength(2);
    expect(plan.components[0].quantity).toMatchObject({
      value: 100,
      unit: "sheet",
      status: "derived",
    });
    expect(plan.components[0].rateEvidence).toMatchObject({
      amount: 12_500,
      currency: "PKR",
      verificationStatus: "UNVERIFIED_BENCHMARK",
    });
    expect(plan.components[0].calculationMethod.formulaKey).toBe("register-printing:paper_stock");
    expect(plan.components[0].rateStatus).toBe("MATCHED_UNVERIFIED_BENCHMARK");
    expect(plan.missingInputs).toHaveLength(0);
  });

  it("marks the plan incomplete when a component quantity cannot be derived", () => {
    const values = { paperType: "Art Paper", gsm: "130" };
    const plan = finish({
      submission: submission(values),
      result: analysis(values),
    });

    expect(plan.status).toBe("INCOMPLETE");
    expect(plan.components[0].quantity.status).toBe("missing");
    expect(plan.missingInputs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "paper_stock:quantity" }),
      ]),
    );
  });

  it("excludes optional finishing that the customer did not select", () => {
    const values = { quantity: 50, paperType: "Art Paper" };
    const plan = finish({
      submission: submission(values),
      result: analysis(values),
      knowledge: knowledge(),
      model: proposal({
        components: [
          component(),
          component({
            componentKey: "lamination",
            componentLabel: "Lamination",
            description: "Protective lamination on the printed sheets.",
            productionProcess: "Lamination",
            category: "finishing",
            categoryLabel: "Finishing",
            requirement: "optional",
            origin: "ai_necessity",
            evidenceSource: "service_knowledge",
            evidenceFieldKey: "",
            evidence: "Lamination is an optional production stage.",
            sourceUrls: [SOURCE_URL],
            rateCategory: "LAMINATION",
            rateItemDescription: "Lamination",
          }),
        ],
      }),
    });

    expect(plan.components.map((item) => item.componentKey)).toEqual(["paper_stock"]);
    expect(plan.excludedComponents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          componentKey: "lamination",
          reason: expect.stringContaining("not selected"),
        }),
      ]),
    );
  });

  it("excludes a finishing component the customer explicitly declined", () => {
    const values = { quantity: 50, paperType: "Art Paper" };
    const plan = finish({
      submission: submission(values, "No lamination, please."),
      result: analysis(values, { additionalNotes: "No lamination, please." }),
      knowledge: knowledge(),
      model: proposal({
        components: [
          component(),
          component({
            componentKey: "lamination",
            componentLabel: "Lamination",
            description: "Protective lamination on the printed sheets.",
            productionProcess: "Lamination",
            category: "finishing",
            categoryLabel: "Finishing",
            origin: "ai_necessity",
            evidenceSource: "service_knowledge",
            evidenceFieldKey: "",
            evidence: "Lamination is a production stage.",
            sourceUrls: [SOURCE_URL],
            rateCategory: "LAMINATION",
            rateItemDescription: "Lamination",
          }),
        ],
      }),
    });

    expect(plan.components.map((item) => item.componentKey)).toEqual(["paper_stock"]);
    expect(plan.excludedComponents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          componentKey: "lamination",
          reason: expect.stringContaining("explicitly declined"),
        }),
      ]),
    );
  });

  it("rejects unverifiable design evidence when no design file is attached", () => {
    const values = { quantity: 50, paperType: "Art Paper" };
    const plan = finish({
      submission: submission(values),
      result: analysis(values),
      model: proposal({
        components: [
          component({
            componentKey: "spot_uv",
            componentLabel: "Spot UV",
            category: "finishing",
            evidenceSource: "design",
            evidenceFieldKey: "",
            evidence: "The design file shows a spot UV area.",
            sourceUrls: [],
          }),
        ],
      }),
    });

    expect(plan.components).toHaveLength(0);
    expect(plan.excludedComponents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ componentKey: "spot_uv" }),
      ]),
    );
    expect(plan.excludedComponents[0].reason).toContain("could not be verified");
  });

  it("keeps component plans order-specific for the same service", () => {
    const baseValues = { quantity: 100, paperType: "Art Paper", gsm: "130" };
    const withoutFinishing = finish({
      submission: submission(baseValues),
      result: analysis(baseValues),
    });
    const withBindingValues = { ...baseValues, extraServices: ["Binding"] };
    const withBinding = finish({
      submission: submission(withBindingValues),
      result: analysis(withBindingValues),
      model: proposal({
        components: [
          component(),
          component({
            componentKey: "perfect_binding",
            componentLabel: "Perfect binding",
            description: "Binding the printed sections into a register.",
            productionProcess: "Perfect binding",
            category: "binding",
            categoryLabel: "Binding",
            evidenceFieldKey: "extraServices",
            evidence: "Binding",
            rateCategory: "BINDING",
            rateItemDescription: "Perfect binding",
          }),
        ],
      }),
    });

    expect(withoutFinishing.components).toHaveLength(1);
    expect(withBinding.components).toHaveLength(2);
    expect(withBinding.components[1].componentKey).toBe("perfect_binding");
  });

  it("only includes conditional components when the confirming value matches", () => {
    const baseValues = { quantity: 50, paperType: "Art Paper" };
    const conditional = component({
      componentKey: "perforation",
      componentLabel: "Perforation",
      description: "Perforate the register sheets.",
      productionProcess: "Perforation",
      category: "finishing",
      categoryLabel: "Finishing",
      requirement: "conditional",
      condition: "Only for single-sided register sheets.",
      conditionFieldKey: "sides",
      conditionExpectedValue: "Single Side",
      evidenceFieldKey: "sides",
      evidence: "Single Side",
      rateCategory: "OTHER_FINISHING",
      rateItemDescription: "Perforation",
    });
    const model = proposal({ components: [component(), conditional] });

    const matching = finish({
      submission: submission({ ...baseValues, sides: "Single Side" }),
      result: analysis({ ...baseValues, sides: "Single Side" }),
      model,
    });
    const nonMatching = finish({
      submission: submission({ ...baseValues, sides: "Double Side" }),
      result: analysis({ ...baseValues, sides: "Double Side" }),
      model,
    });

    expect(matching.components.map((item) => item.componentKey)).toContain("perforation");
    expect(nonMatching.components.map((item) => item.componentKey)).not.toContain("perforation");
    expect(nonMatching.excludedComponents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ componentKey: "perforation" }),
      ]),
    );
  });

  it("flags a component without a supported rate category", () => {
    const values = { quantity: 50, paperType: "Art Paper" };
    const plan = finish({
      submission: submission(values),
      result: analysis(values),
      model: proposal({ components: [component({ rateCategory: null })] }),
    });

    expect(plan.status).toBe("INCOMPLETE");
    expect(plan.missingInputs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "paper_stock:rate-requirement" }),
      ]),
    );
  });

  it("flags unsupported dependencies and duplicate components", () => {
    const values = { quantity: 100, paperType: "Art Paper" };
    const plan = finish({
      submission: submission(values),
      result: analysis(values),
      model: proposal({
        components: [
          component({ dependencies: ["ghost_stage"] }),
          component({ componentKey: "paper_stock_duplicate", componentLabel: "Paper stock" }),
        ],
      }),
    });

    expect(plan.components).toHaveLength(1);
    expect(plan.components[0].dependencies).toEqual([]);
    expect(plan.missingInputs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "paper_stock:unknown-dependency:ghost_stage" }),
      ]),
    );
    expect(plan.excludedComponents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          componentKey: "paper_stock_duplicate",
          reason: expect.stringContaining("duplicate"),
        }),
      ]),
    );
    expect(plan.status).toBe("INCOMPLETE");
  });
});
