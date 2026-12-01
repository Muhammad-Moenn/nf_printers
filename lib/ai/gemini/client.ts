import "server-only";

import { GoogleGenAI, type GenerateContentParameters } from "@google/genai";
import { z } from "zod";

import {
  classifyGeminiError,
  GeminiServiceError,
  withGeminiRetry,
} from "@/lib/ai/gemini/errors";
import { getGeminiModel, getGeminiModelFallbacks } from "@/lib/ai/gemini/models";

let geminiClient: GoogleGenAI | undefined;

/** Returns the shared server-side Gemini SDK client. */
export function getGeminiClient(): GoogleGenAI {
  if (geminiClient) return geminiClient;

  const apiKeyResult = z
    .string()
    .trim()
    .min(1)
    .safeParse(process.env.GEMINI_API_KEY);
  if (!apiKeyResult.success) {
    throw new GeminiServiceError("configuration", apiKeyResult.error);
  }

  geminiClient = new GoogleGenAI({
    apiKey: apiKeyResult.data,
    // The application owns retries so a slow request cannot fan out into the
    // SDK's default five network attempts.
    httpOptions: { timeout: 20_000, retryOptions: { attempts: 1 } },
  });
  return geminiClient;
}

export function geminiModelCandidates(): string[] {
  return [getGeminiModel(), ...getGeminiModelFallbacks()];
}

const MAX_CONCURRENT_REQUESTS = Math.max(
  1,
  Number.parseInt(process.env.GEMINI_MAX_CONCURRENT ?? "2", 10) || 2,
);
let activeRequests = 0;
const pendingRequests: Array<() => void> = [];

async function acquireRequestSlot() {
  if (activeRequests < MAX_CONCURRENT_REQUESTS) {
    activeRequests += 1;
    return;
  }
  // The releasing request hands its slot directly to this waiter, so the
  // active count must not be incremented again here.
  await new Promise<void>((resolve) => pendingRequests.push(resolve));
}

function releaseRequestSlot() {
  const next = pendingRequests.shift();
  if (next) {
    next();
    return;
  }
  activeRequests = Math.max(0, activeRequests - 1);
}

/**
 * Generates content with the configured model. Transient provider failures are
 * retried, and if the primary model stays unavailable an alternate model is
 * tried so a capacity spike in one model does not fail the whole request.
 */
export async function generateGeminiContent(
  params: Omit<GenerateContentParameters, "model">,
  options: {
    retryTimeout?: boolean;
    delay?: (milliseconds: number) => Promise<void>;
  } = {},
) {
  return withGeminiRetry(
    () => generateGeminiContentOnce(params),
    options.delay,
    { retryTimeout: options.retryTimeout },
  );
}

/**
 * Single attempt with model fallback. Callers that already own a retry loop
 * should use this so the fallback is not nested inside another retry.
 */
export async function generateGeminiContentOnce(
  params: Omit<GenerateContentParameters, "model">,
) {
  const models = geminiModelCandidates();
  let lastError: unknown;
  for (let index = 0; index < models.length; index += 1) {
    await acquireRequestSlot();
    try {
      return await getGeminiClient().models.generateContent({
        ...params,
        model: models[index],
      });
    } catch (error) {
      lastError = error;
      const classified = classifyGeminiError(error);
      const isLastModel = index === models.length - 1;
      // A rate/quota limit applies to the whole key, so trying another model
      // only burns more quota. Fail fast and let the caller surface Retry-After.
      const canFallback =
        !isLastModel && classified.kind === "provider" && classified.retryable;
      if (!canFallback) throw classified;
    } finally {
      releaseRequestSlot();
    }
  }
  throw classifyGeminiError(lastError);
}
