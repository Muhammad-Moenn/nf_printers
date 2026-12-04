import "server-only";

import { z } from "zod";

import { GeminiServiceError } from "@/lib/ai/gemini/errors";

const modelSchema = z.string().trim().min(1, "GEMINI_MODEL is required.");

const fallbackSchema = z
  .string()
  .trim()
  .min(1)
  .default("gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash");

/**
 * Resolves the required primary model lazily so importing this module never
 * throws during the Next.js build step (route data collection runs before the
 * server has runtime environment variables). A missing configuration surfaces
 * as a request-time configuration error instead.
 */
export function getGeminiModel(): string {
  const result = modelSchema.safeParse(process.env.GEMINI_MODEL);
  if (!result.success) {
    throw new GeminiServiceError("configuration", result.error);
  }
  return result.data;
}

/**
 * Optional comma-separated fallback models used only when the primary model is
 * temporarily unavailable. Defaults to the supported fallback chain so a
 * provider-side capacity spike does not immediately surface as a failed analysis.
 */
export function getGeminiModelFallbacks(): string[] {
  const primary = getGeminiModel();
  const parsed = fallbackSchema.safeParse(
    process.env.GEMINI_MODEL_FALLBACK || undefined
  );
  const raw = parsed.success ? parsed.data : "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash";
  return raw
    .split(",")
    .map((model) => model.trim())
    .filter((model) => model.length > 0 && model !== primary)
    .filter((model, index, all) => all.indexOf(model) === index);
}
