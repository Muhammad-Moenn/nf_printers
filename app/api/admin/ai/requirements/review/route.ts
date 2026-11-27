import { NextResponse } from "next/server";
import { z } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import { prisma } from "@/lib/prisma";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(500).default(1),
}).strict();

export async function GET(request: Request) {
  const user = await GetDBUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") {
    return NextResponse.json({ error: "Forbidden" }, {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const url = new URL(request.url);
  const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid page number." }, {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const pageSize = 20;
  let items;
  let total: number;
  try {
    [items, total] = await Promise.all([
      prisma.printingRequirementAnalysis.findMany({
        where: { status: "NEEDS_REVIEW" },
        orderBy: { updatedAt: "desc" },
        skip: (parsed.data.page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          serviceKey: true,
          originalSubmission: true,
          currentSubmission: true,
          analysisResult: true,
          clarificationRound: true,
          createdAt: true,
          updatedAt: true,
          user: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
      }),
      prisma.printingRequirementAnalysis.count({ where: { status: "NEEDS_REVIEW" } }),
    ]);
  } catch (error) {
    console.error("Failed to load staff requirement reviews.", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Unable to load requirement reviews." }, {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    });
  }

  return NextResponse.json({ items, page: parsed.data.page, pageSize, total }, {
    headers: { "Cache-Control": "no-store" },
  });
}
