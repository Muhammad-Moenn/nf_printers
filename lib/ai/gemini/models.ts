import "server-only";

import { z } from "zod";

/** Model selection is required at server startup; no browser bundle sees it. */
export const GEMINI_MODEL = z
  .string()
  .trim()
  .min(1, "GEMINI_MODEL is required.")
  .parse(process.env.GEMINI_MODEL);

/**
 * Optional comma-separated fallback models used only when the primary model is
 * temporarily unavailable. Defaults to two supported alternatives so a
 * provider-side capacity spike does not immediately surface as a failed analysis.
 */
export const GEMINI_MODEL_FALLBACKS = z
  .string()
  .trim()
  .min(1)
  .default("gemini-3.5-flash-lite,gemini-3.1-flash-lite")
  .parse(process.env.GEMINI_MODEL_FALLBACK || undefined)
  .split(",")
  .map((model) => model.trim())
  .filter((model) => model.length > 0 && model !== GEMINI_MODEL)
  .filter((model, index, all) => all.indexOf(model) === index);

