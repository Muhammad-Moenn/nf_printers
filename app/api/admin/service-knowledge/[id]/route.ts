import { NextResponse } from "next/server";
import { z } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import { reviewServiceKnowledge } from "@/lib/ai/requirements/service-knowledge-service";

const NO_STORE = { "Cache-Control": "no-store" };
function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers: NO_STORE });
  const user = await GetDBUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: NO_STORE });
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: NO_STORE });
  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 2_000) return NextResponse.json({ error: "Request is too large." }, { status: 413, headers: NO_STORE });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: NO_STORE });
  }
  const parsed = z.object({ decision: z.enum(["VERIFY", "REJECT", "REQUEST_REFRESH"]), notes: z.string().trim().max(1000).optional() }).strict().safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Check the review decision and notes." }, { status: 400, headers: NO_STORE });
  try {
    const result = await reviewServiceKnowledge({ versionId: (await context.params).id, reviewerId: user.id, ...parsed.data });
    if (result.kind === "not_found") return NextResponse.json({ error: "Knowledge version not found." }, { status: 404, headers: NO_STORE });
    if (result.kind === "invalid_decision") return NextResponse.json({ error: "This knowledge version cannot be verified." }, { status: 409, headers: NO_STORE });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    console.error("Service knowledge review failed.", { userId: user.id, errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Unable to save the review." }, { status: 500, headers: NO_STORE });
  }
}
