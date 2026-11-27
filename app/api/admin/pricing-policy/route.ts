import { NextResponse } from "next/server";

import { GetDBUser } from "@/app/actions/user_action";
import { getPricingPolicy, invalidatePricingPolicyCache, pricingPolicySchema } from "@/lib/pricing/policy";
import { prisma } from "@/lib/prisma";

const noStore = { "Cache-Control": "private, no-store" };

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

async function getAdmin(request: Request) {
  if (!sameOrigin(request)) return null;
  const user = await GetDBUser();
  return user?.role === "ADMIN" ? user : null;
}

export async function GET(request: Request) {
  const user = await getAdmin(request);
  if (!user) return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: noStore });
  return NextResponse.json(await getPricingPolicy(), { headers: noStore });
}

export async function PATCH(request: Request) {
  const user = await getAdmin(request);
  if (!user) return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: noStore });
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: noStore });
  }
  let raw: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 12_000) return NextResponse.json({ error: "Request is too large." }, { status: 413, headers: noStore });
    raw = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: noStore });
  }
  const parsed = pricingPolicySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "Invalid pricing policy." }, { status: 400, headers: noStore });
  await prisma.pricingPolicy.upsert({
    where: { key: "default" },
    create: { key: "default", settings: parsed.data },
    update: { settings: parsed.data },
  });
  invalidatePricingPolicyCache();
  return NextResponse.json(parsed.data, { headers: noStore });
}
