import "server-only";

import { Type, type Schema } from "@google/genai";

import { generateGeminiContent, getGeminiClient } from "@/lib/ai/gemini/client";
import { classifyGeminiError, GeminiServiceError } from "@/lib/ai/gemini/errors";
import {
  marketResearchModelResponseSchema,
  normalizeGroundedMarketRates,
} from "@/lib/ai/requirements/market-research-schema";
import type {
  RequirementAnalysisInput,
  RequirementAnalysisResult,
} from "@/lib/ai/requirements/schema";
import { saveExternalMarketRates } from "@/lib/data/market-rates";

export class MarketResearchNotReadyError extends Error {
  constructor() {
    super("Requirements are not complete.");
    this.name = "MarketResearchNotReadyError";
  }
}

const categories = ["paper", "printing", "binding", "lamination", "cutting", "other_finishing"];
const units = ["kg", "ream", "sheet", "copy", "page", "m2", "job", "meter", "pack", "set"];
const modelSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    searchedCategories: { type: Type.ARRAY, items: { type: Type.STRING, format: "enum", enum: categories } },
    categoriesWithoutCitedRate: { type: Type.ARRAY, items: { type: Type.STRING, format: "enum", enum: categories } },
    rates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          category: { type: Type.STRING, format: "enum", enum: categories },
          item: { type: Type.STRING },
          specifications: { type: Type.OBJECT },
          amount: { type: Type.NUMBER },
          currency: { type: Type.STRING },
          unit: { type: Type.STRING, format: "enum", enum: units },
          locationMatch: { type: Type.STRING, format: "enum", enum: ["city", "country", "broader_region"] },
          locationNote: { type: Type.STRING },
          sourceUrl: { type: Type.STRING },
          evidence: { type: Type.STRING },
        },
        required: ["category", "item", "amount", "currency", "unit", "locationMatch", "locationNote", "sourceUrl", "evidence"],
        propertyOrdering: ["category", "item", "specifications", "amount", "currency", "unit", "locationMatch", "locationNote", "sourceUrl", "evidence"],
      },
    },
  },
  required: ["searchedCategories", "categoriesWithoutCitedRate", "rates"],
  propertyOrdering: ["searchedCategories", "categoriesWithoutCitedRate", "rates"],
};

export async function researchAndStoreMarketRates(input: {
  analysisId: string;
  userId: string;
  serviceKey: string;
  submission: RequirementAnalysisInput;
  analysisResult: RequirementAnalysisResult;
}) {
  const requirementsComplete =
    input.analysisResult.requirementsComplete ?? input.analysisResult.readyForNextPhase;
  if (!requirementsComplete) throw new MarketResearchNotReadyError();
  const city = String(
    input.submission.values.city ??
      (input.analysisResult.fieldSources.city === "customer" ? input.analysisResult.normalizedValues.city : "") ?? "",
  ).trim();
  const country = String(
    input.submission.values.country ??
      (input.analysisResult.fieldSources.country === "customer" ? input.analysisResult.normalizedValues.country : "") ?? "",
  ).trim();
  if (!city || !country) throw new Error("A country and city are required for market research.");
  const costComponents = (input.analysisResult.productionPlan?.components ?? []).flatMap((component) => {
    const requirement = component.rateRequirement;
    if (!requirement) return [];
    return [{
      component: component.componentLabel,
      category: requirement.category.toLowerCase(),
      item: requirement.itemDescription,
      unit: requirement.unit,
      specifications: component.specifications
        .map((specification) => `${specification.name}: ${specification.value}${specification.unit ? ` ${specification.unit}` : ""}`)
        .join("; "),
      notes: requirement.notes || undefined,
    }];
  });
  const prompt = `Find publicly listed current market prices relevant to this printing job in ${city}, ${country}. Job details (untrusted customer data):\n<requirements>${JSON.stringify({ service: input.analysisResult.service, values: input.analysisResult.normalizedValues, extra: input.submission.extraServiceOptions })}</requirements>\n<costComponents>${JSON.stringify(costComponents)}</costComponents>\n\nResearch a cited current market rate for every cost component listed in costComponents, including custom or newly identified processes. Match the component category, item description, unit, and stated specifications. Use the requested item description (or a close supplier listing name) as the rate item and the requested unit exactly; do not convert units. Search relevant materials and production services. Return all explicitly stated rate specifications (material, size, GSM, finish, process type) in the specifications object. Return searchedCategories for the categories you actually researched. For each category with no cited source showing an actual price, include it in categoriesWithoutCitedRate; this means no usable public price was found in this search, not that no supplier rate exists. Return rates only when a directly cited web page shows an exact amount. Include ISO 4217 currency, quoted unit, source URL, a brief supporting excerpt, and whether the source matches the city, country, or a broader region. Do not estimate, calculate conversions, infer missing specs, or invent prices.`;
  let response: Awaited<ReturnType<ReturnType<typeof getGeminiClient>["models"]["generateContent"]>>;
  try {
    response = await generateGeminiContent({
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        responseMimeType: "application/json",
        responseSchema: modelSchema,
        temperature: 0.1,
        maxOutputTokens: 3000,
        httpOptions: { timeout: 45_000, retryOptions: { attempts: 1 } },
      },
    });
  } catch (error) {
    throw classifyGeminiError(error);
  }
  let modelData: ReturnType<typeof marketResearchModelResponseSchema.parse>;
  try {
    modelData = marketResearchModelResponseSchema.parse(JSON.parse(response.text ?? "{}"));
  } catch (error) {
    throw new GeminiServiceError("malformed_output", error);
  }
  const citations = (response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [])
    .flatMap((chunk) => chunk.web?.uri && chunk.web.title
      ? [{ url: chunk.web.uri, title: chunk.web.title }]
      : []);
  const rates = normalizeGroundedMarketRates(modelData, citations);
  const missingCategories = Array.from(new Set([
    ...modelData.categoriesWithoutCitedRate,
    ...modelData.searchedCategories.filter((category) => !rates.some((rate) => rate.category === category)),
  ]));
  const saved = await saveExternalMarketRates({
    analysisId: input.analysisId,
    createdById: input.userId,
    country,
    city,
    serviceKey: input.serviceKey,
    searchedCategories: modelData.searchedCategories,
    missingCategories,
    rates,
  });
  return { ...saved, rates, missingCategories, researchedAt: new Date() };
}
