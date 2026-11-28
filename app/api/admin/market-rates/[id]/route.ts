import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import { marketRateReviewSchema } from "@/app/schemas/market-rates";
import { reviewMarketRate } from "@/lib/data/market-rates";

const NO_STORE = { "Cache-Control": "no-store" };

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers: NO_STORE });
  const user = await GetDBUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: NO_STORE });
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: NO_STORE });
  }
  let raw: unknown;
  try {
    const body = await request.text();
    if (new TextEncoder().encode(body).byteLength > 2_000) return NextResponse.json({ error: "Request is too large." }, { status: 413, headers: NO_STORE });
    raw = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: NO_STORE });
  }
  try {
    const input = marketRateReviewSchema.parse(raw);
    const { id } = await params;
    const result = await reviewMarketRate({ observationId: id, reviewerId: user.id, ...input });
    if (result.kind === "not_found") return NextResponse.json({ error: "Rate not found." }, { status: 404, headers: NO_STORE });
    if (result.kind === "invalid_decision") return NextResponse.json({ error: "This review action does not match the rate source." }, { status: 409, headers: NO_STORE });
    if (result.kind === "expired") return NextResponse.json({ error: "This rate has expired. Add a new supplier observation before verifying it." }, { status: 409, headers: NO_STORE });
    return NextResponse.json({ success: true, status: result.status }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ZodError) return NextResponse.json({ error: "Invalid review decision." }, { status: 400, headers: NO_STORE });
    console.error("Failed to review market rate.", { userId: user.id, errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Unable to update the rate review." }, { status: 500, headers: NO_STORE });
  }
}
