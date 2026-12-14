import "server-only";

import { ThinkingLevel, Type, type Schema } from "@google/genai";

import { generateGeminiContentOnce } from "@/lib/ai/gemini/client";
import { GeminiServiceError, withGeminiRetry } from "@/lib/ai/gemini/errors";
import type { RequirementAnalysisInput, RequirementAnalysisResult } from "@/lib/ai/requirements/schema";
import {
  PRICING_LINE_ITEM_KEYS,
  PRICING_PHYSICAL_MATERIAL_KEYS,
  deriveTotalPriceEstimate,
  pricingEstimateSchema,
  type PricingModelEstimate,
  type TotalPriceEstimate,
} from "@/lib/ai/pricing/estimate-math";
import { buildPricingPrompt } from "@/lib/ai/pricing/pricing-prompt";

export type { TotalPriceEstimate } from "@/lib/ai/pricing/estimate-math";

const pricingResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    currency: { type: Type.STRING },
    lineItems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          key: { type: Type.STRING, enum: [...PRICING_LINE_ITEM_KEYS] },
          label: { type: Type.STRING },
          quantity: { type: Type.NUMBER },
          unit: { type: Type.STRING },
          unitCost: { type: Type.NUMBER },
          amount: { type: Type.NUMBER },
          note: { type: Type.STRING },
        },
        required: ["key", "label", "quantity", "unit", "unitCost", "amount"],
        propertyOrdering: ["key", "label", "quantity", "unit", "unitCost", "amount", "note"],
      },
    },
    physicalAudit: {
      type: Type.OBJECT,
      properties: {
        orderQuantity: { type: Type.NUMBER },
        materials: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              material: { type: Type.STRING, enum: [...PRICING_PHYSICAL_MATERIAL_KEYS] },
              itemType: { type: Type.STRING, enum: ["multi_page", "single_sheet"] },
              leavesPerUnit: { type: Type.NUMBER },
              finishedWidthIn: { type: Type.NUMBER },
              finishedHeightIn: { type: Type.NUMBER },
              parentSheet: { type: Type.STRING },
              parentSheetWidthIn: { type: Type.NUMBER },
              parentSheetHeightIn: { type: Type.NUMBER },
              upsPerSheet: { type: Type.INTEGER },
              netParentSheets: { type: Type.NUMBER },
              grossParentSheets: { type: Type.NUMBER },
              wastagePercent: { type: Type.NUMBER },
              bulkUnit: { type: Type.STRING, enum: ["ream", "packet", "sheet"] },
              bulkUnits: { type: Type.NUMBER },
              gsm: { type: Type.NUMBER },
              totalWeightKg: { type: Type.NUMBER },
            },
            required: [
              "material",
              "itemType",
              "leavesPerUnit",
              "finishedWidthIn",
              "finishedHeightIn",
              "parentSheet",
              "parentSheetWidthIn",
              "parentSheetHeightIn",
              "upsPerSheet",
              "netParentSheets",
              "grossParentSheets",
              "wastagePercent",
              "bulkUnit",
              "bulkUnits",
              "gsm",
              "totalWeightKg",
            ],
            propertyOrdering: [
              "material",
              "itemType",
              "leavesPerUnit",
              "finishedWidthIn",
              "finishedHeightIn",
              "parentSheet",
              "parentSheetWidthIn",
              "parentSheetHeightIn",
              "upsPerSheet",
              "netParentSheets",
              "grossParentSheets",
              "wastagePercent",
              "bulkUnit",
              "bulkUnits",
              "gsm",
              "totalWeightKg",
            ],
          },
        },
        materialShare: { type: Type.NUMBER },
        sanityCheck: { type: Type.STRING },
      },
      required: ["orderQuantity", "materials", "materialShare", "sanityCheck"],
      propertyOrdering: ["orderQuantity", "materials", "materialShare", "sanityCheck"],
    },
    uncertaintyPercent: { type: Type.NUMBER },
    confidence: { type: Type.STRING, enum: ["low", "medium", "high"] },
    rationale: { type: Type.STRING },
    assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
    sourceUrls: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["currency", "lineItems", "physicalAudit", "uncertaintyPercent", "confidence", "rationale"],
  propertyOrdering: ["currency", "lineItems", "physicalAudit", "uncertaintyPercent", "confidence", "rationale", "assumptions", "sourceUrls"],
};

function expectedCurrency(input: {
  confirmedValues: Record<string, unknown>;
  result: RequirementAnalysisResult;
}) {
  const raw = input.confirmedValues.currency ?? input.result.normalizedValues.currency;
  return typeof raw === "string" && /^[A-Z]{3}$/.test(raw.trim()) ? raw.trim() : "PKR";
}

/**
 * Asks Gemini for a bottom-up production cost estimate, then applies commission
 * and the uncertainty range deterministically on the server.
 */
export async function estimateTotalPrice(input: {
  submission: RequirementAnalysisInput;
  result: RequirementAnalysisResult;
  confirmedValues: Record<string, unknown>;
}): Promise<TotalPriceEstimate> {
  const currency = expectedCurrency({
    confirmedValues: input.confirmedValues,
    result: input.result,
  });
  const prompt = buildPricingPrompt({
    service: input.result.service,
    extraServiceOptions: input.submission.extraServiceOptions,
    additionalNotes: input.submission.additionalNotes,
    confirmedValues: input.confirmedValues,
    currency,
  });

  const response = await withGeminiRetry(() => generateGeminiContentOnce({
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: pricingResponseSchema,
      temperature: 0.1,
      maxOutputTokens: 4_096,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      httpOptions: { timeout: 45_000 },
    },
  }), undefined, { retryTimeout: false });

  let parsed: PricingModelEstimate;
  try {
    parsed = pricingEstimateSchema.parse(JSON.parse(response.text ?? "{}"));
  } catch (error) {
    throw new GeminiServiceError("malformed_output", error);
  }

  try {
    return deriveTotalPriceEstimate({ estimate: parsed, currency });
  } catch (error) {
    throw new GeminiServiceError("malformed_output", error);
  }
}
