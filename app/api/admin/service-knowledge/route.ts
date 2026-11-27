import { NextResponse } from "next/server";
import { z } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import { listServiceKnowledgeVersions, researchServiceKnowledge } from "@/lib/ai/requirements/service-knowledge-service";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const NO_STORE = { "Cache-Control": "no-store" };
function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function GET(request: Request) {
  const user = await GetDBUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const params = new URL(request.url).searchParams;
  const parsed = z.object({ serviceKey: z.string().trim().min(1).max(120).optional(), country: z.string().trim().min(1).max(120).optional(), page: z.coerce.number().int().min(1).max(1000).optional() }).safeParse(Object.fromEntries(params));
  if (!parsed.success) return NextResponse.json({ error: "Invalid filters." }, { status: 400, headers: NO_STORE });
  try {
    return NextResponse.json(await listServiceKnowledgeVersions(parsed.data), { headers: NO_STORE });
  } catch (error) {
    console.error("Failed to list service knowledge.", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Unable to load service knowledge." }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers: NO_STORE });
  const user = await GetDBUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const limit = rateLimit(`admin-service-knowledge:${user.id}`, { limit: 3, windowMs: 10 * 60 * 1000 });
  if (!limit.success) return NextResponse.json({ error: "Please wait before researching again." }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSeconds) } });
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: NO_STORE });
  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 4_000) return NextResponse.json({ error: "Request is too large." }, { status: 413, headers: NO_STORE });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: NO_STORE });
  }
  const parsed = z.object({ serviceKey: z.string().trim().min(1).max(120), country: z.string().trim().min(1).max(120).default("Pakistan"), force: z.boolean().default(true) }).strict().safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Check the service and research region." }, { status: 400, headers: NO_STORE });
  try {
    const knowledge = await researchServiceKnowledge({ ...parsed.data, createdById: user.id });
    return NextResponse.json(knowledge, { status: knowledge.reused ? 200 : 201, headers: NO_STORE });
  } catch (error) {
    console.error("Service knowledge research failed.", { userId: user.id, ip: getClientIp(request), errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Service research is temporarily unavailable." }, { status: error instanceof Error && error.message === "Unknown printing service." ? 404 : 502, headers: NO_STORE });
  }
}
