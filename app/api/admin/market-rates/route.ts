import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import {
  createInternalMarketRateSchema,
  marketRateListQuerySchema,
} from "@/app/schemas/market-rates";
import {
  createInternalMarketRate,
  listMarketRates,
} from "@/lib/data/market-rates";
import { rateLimit } from "@/lib/rate-limit";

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
  const parsed = marketRateListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Invalid filters." }, { status: 400, headers: NO_STORE });
  try {
    return NextResponse.json(await listMarketRates(parsed.data), { headers: NO_STORE });
  } catch (error) {
    console.error("Failed to load market rates.", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Unable to load market rates." }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers: NO_STORE });
  const user = await GetDBUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const limit = rateLimit(`admin-market-rate-create:${user.id}`, { limit: 20, windowMs: 60_000 });
  if (!limit.success) return NextResponse.json({ error: "Please wait before adding more rates." }, {
    status: 429,
    headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSeconds) },
  });
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: NO_STORE });
  }
  let raw: unknown;
  try {
    const body = await request.text();
    if (new TextEncoder().encode(body).byteLength > 8_000) return NextResponse.json({ error: "Request is too large." }, { status: 413, headers: NO_STORE });
    raw = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: NO_STORE });
  }
  try {
    const input = createInternalMarketRateSchema.parse(raw);
    const saved = await createInternalMarketRate(input, user.id);
    return NextResponse.json(saved, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof ZodError) return NextResponse.json({ error: "Check the supplier and rate details." }, { status: 400, headers: NO_STORE });
    console.error("Failed to add internal supplier rate.", { userId: user.id, errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Unable to save the supplier rate." }, { status: 500, headers: NO_STORE });
  }
}
