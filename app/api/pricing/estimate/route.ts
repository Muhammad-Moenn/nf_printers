import { NextResponse } from "next/server";
import { z } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import { calculateRequirementPrice } from "@/lib/pricing/pricing-engine";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const requestSchema = z.object({ analysisId: z.string().trim().min(1).max(120) }).strict();
const NO_STORE = { "Cache-Control": "private, no-store" };

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Invalid request.", 403);
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return error("Invalid request body.", 400);
  const user = await GetDBUser();
  if (!user) return error("Sign in to continue.", 401);
  let raw: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 4_000) return error("Request is too large.", 413);
    raw = JSON.parse(text);
  } catch {
    return error("Invalid request body.", 400);
  }
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) return error("Invalid estimate request.", 400);
  const windowMs = 10 * 60 * 1000;
  const analysisLimit = rateLimit(`pricing-estimate:analysis:${user.id}:${parsed.data.analysisId}`, { limit: 5, windowMs });
  const userLimit = analysisLimit.success
    ? rateLimit(`pricing-estimate:user:${user.id}`, { limit: 20, windowMs })
    : analysisLimit;
  if (!analysisLimit.success || !userLimit.success) {
    const limitedBy = !analysisLimit.success ? "analysis" : "user";
    const retryAfterSeconds = !analysisLimit.success
      ? analysisLimit.retryAfterSeconds
      : userLimit.retryAfterSeconds;
    console.warn("Pricing estimate request rate limited.", {
      userId: user.id,
      clientIp: getClientIp(request),
      analysisId: parsed.data.analysisId,
      limitedBy,
      retryAfterSeconds,
    });
    return NextResponse.json({
      error: "Please wait before requesting another estimate.",
      retryAfterSeconds,
    }, {
      status: 429,
      headers: { ...NO_STORE, "Retry-After": String(retryAfterSeconds) },
    });
  }

  try {
    const result = await calculateRequirementPrice({ analysisId: parsed.data.analysisId, userId: user.id });
    console.info("Pricing estimate completed.", {
      userId: user.id,
      clientIp: getClientIp(request),
      analysisId: parsed.data.analysisId,
      status: result.status,
      unresolvedCount: result.unresolved.length,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "";
    if (message === "Analysis not found.") return error("Analysis not found.", 404);
    if (message.includes("Run the analysis again")) return error("Requirements changed. Run the analysis again before pricing.", 409);
    if (message.includes("not ready") || message.includes("required for pricing")) return error("Requirements are not ready for pricing.", 409);
    console.error("Validated pricing estimate failed.", {
      userId: user.id,
      clientIp: getClientIp(request),
      errorName: cause instanceof Error ? cause.name : "UnknownError",
    });
    return error("Unable to calculate the validated estimate right now.", 502);
  }
}
