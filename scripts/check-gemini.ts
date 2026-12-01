import "dotenv/config";

import { getGeminiClient } from "@/lib/ai/gemini/client";
import { getGeminiModel } from "@/lib/ai/gemini/models";

async function checkGeminiConnectivity() {
  const model = getGeminiModel();
  const response = await getGeminiClient().models.generateContent({
    model,
    contents: "Reply with the exact text GEMINI_OK.",
  });

  if (!response.text?.trim()) {
    throw new Error("Gemini returned an empty response.");
  }

  console.log(`Gemini API connectivity confirmed (model: ${model}).`);
}

checkGeminiConnectivity().catch((error: unknown) => {
  const status =
    typeof error === "object" && error !== null && "status" in error &&
    typeof error.status === "number"
      ? ` (HTTP ${error.status})`
      : "";
  const name = error instanceof Error ? error.name : "UnknownError";
  const code = typeof error === "object" && error !== null && "status" in error &&
    typeof error.status === "number"
    ? error.status
    : undefined;
  console.error(code === 503
    ? `Gemini API is temporarily unavailable${status} [${name}]. Retry after the provider recovers.`
    : `Gemini API connectivity failed${status} [${name}]. Check the configured API key, model, and Google AI Studio project access.`);
  process.exitCode = 1;
});
