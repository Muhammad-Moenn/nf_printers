import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import { getOwnedRequirementAnalysis } from "@/lib/data/printing-requirement-analyses";
import { isActiveOrderDraftAnalysisStale } from "@/lib/data/order-drafts";
import { getClientIp, rateLimit } from "@/lib/rate-limit";
import { requirementAnalysisInputSchema, requirementAnalysisResultSchema } from "@/lib/ai/requirements/schema";
import {
  MarketResearchNotReadyError,
  researchAndStoreMarketRates,
} from "@/lib/ai/requirements/market-research-service";
import { GeminiServiceError } from "@/lib/ai/gemini/errors";

const requestSchema = z.object({ analysisId: z.string().trim().min(1).max(120) }).strict();
const NO_STORE = { "Cache-Control": "no-store" };
function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

export async function handleMarketResearchPost(request: Request) {
  const startedAt = Date.now();
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return error("Invalid request.", 400);
  }
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  try {
    if (!origin || !host || new URL(origin).host !== host) return error("Invalid request.", 403);
  } catch {
    return error("Invalid request.", 403);
  }
  const user = await GetDBUser();
  if (!user) return error("Sign in to continue.", 401);
  const limit = rateLimit(`market-research:${user.id}`, { limit: 3, windowMs: 10 * 60 * 1000 });
  if (!limit.success) return NextResponse.json({ error: "Please wait before researching rates again." }, {
    status: 429,
    headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSeconds) },
  });

  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 2_000) return error("Invalid request.", 413);
    body = JSON.parse(text);
  } catch {
    return error("Invalid request.", 400);
  }
  const parsedRequest = requestSchema.safeParse(body);
  if (!parsedRequest.success) return error("Invalid request.", 400);

  const stored = await getOwnedRequirementAnalysis(parsedRequest.data.analysisId, user.id);
  if (!stored) return error("Analysis not found.", 404);
  const submission = requirementAnalysisInputSchema.safeParse(stored.currentSubmission);
  const result = requirementAnalysisResultSchema.safeParse(stored.analysisResult);
  if (!submission.success || !result.success) return error("Requirements are not ready for research.", 409);
  const requirementsComplete = result.data.requirementsComplete ?? result.data.readyForNextPhase;
  if (!requirementsComplete) return error("Complete requirement clarification first.", 409);
  if (stored.orderDraftId && await isActiveOrderDraftAnalysisStale(stored.orderDraftId, user.id)) {
    return error("Requirements changed. Run the analysis again before researching rates.", 409);
  }

  const city = String(submission.data.values.city ?? "").trim();
  const country = String(submission.data.values.country ?? "").trim();
  if (!city || !country) return error("Add a country and city before researching rates.", 400);

  try {
    const research = await researchAndStoreMarketRates({
      analysisId: stored.id,
      userId: user.id,
      serviceKey: stored.serviceKey,
      submission: submission.data,
      analysisResult: result.data,
    });
    console.info("Local market research results", {
      userId: user.id,
      clientIp: getClientIp(request),
      location: { city, country },
      researchedAt: research.researchedAt.toISOString(),
      rates: research.rates,
      missingCategories: research.missingCategories,
      savedCount: research.savedCount,
    });
    return NextResponse.json({ count: research.savedCount, missingCategories: research.missingCategories }, { headers: NO_STORE });
  } catch (cause) {
    if (cause instanceof MarketResearchNotReadyError) {
      return error("Requirements are not ready for research.", 409);
    }
    console.error("Local market research failed.", {
      operation: "market_research",
      analysisId: stored.id,
      userId: user.id,
      durationMs: Date.now() - startedAt,
      failure: cause instanceof GeminiServiceError ? cause.kind : cause instanceof Error ? cause.name : "unknown",
      ...(cause instanceof GeminiServiceError ? {
        status: cause.status,
        upstreamStatus: cause.upstreamStatus,
        retryable: cause.retryable,
      } : {}),
    });
    if (cause instanceof GeminiServiceError) {
      const status = cause.kind === "rate_limit" ? 503 : cause.status;
      return NextResponse.json(
        { error: "Market research is temporarily unavailable. Please try again shortly." },
        {
          status,
          headers: {
            ...NO_STORE,
            ...(cause.retryable ? { "Retry-After": "30" } : {}),
          },
        },
      );
    }
    return error("Market research is temporarily unavailable.", 502);
  }
}
