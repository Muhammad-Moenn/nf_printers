import { NextResponse } from "next/server";
import { z } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import { listAdminPricingFormulas } from "@/lib/data/pricing-formulas";

const noStore = { "Cache-Control": "private, no-store" };
const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  status: z.enum(["VALIDATED", "NEEDS_REVIEW", "CORRECTION_REQUESTED", "REJECTED", "RETIRED"]).optional(),
}).strict();

export async function GET(request: Request) {
  const user = await GetDBUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: noStore });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: noStore });
  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return NextResponse.json({ error: "Invalid filters." }, { status: 400, headers: noStore });
  try {
    return NextResponse.json(await listAdminPricingFormulas(query.data.page, query.data.status), { headers: noStore });
  } catch (error) {
    console.error("Failed to list pricing formulas.", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Unable to load formulas." }, { status: 500, headers: noStore });
  }
}
