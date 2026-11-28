import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";

import { GetDBUser } from "@/app/actions/user_action";
import { createAdminFormulaVersion, reviewPricingFormula } from "@/lib/data/pricing-formulas";
import { prisma } from "@/lib/prisma";
import { calculateRequirementPrice } from "@/lib/pricing/pricing-engine";

const noStore = { "Cache-Control": "private, no-store" };
const bodySchema = z.object({
  decision: z.enum(["APPROVE", "REJECT", "RETIRE", "REQUEST_CORRECTIONS", "EDIT"]),
  notes: z.string().trim().max(1000).optional(),
  definition: z.unknown().optional(),
}).strict();

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers: noStore });
  const user = await GetDBUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: noStore });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: noStore });
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: noStore });
  }
  let raw: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 50_000) return NextResponse.json({ error: "Request is too large." }, { status: 413, headers: noStore });
    raw = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400, headers: noStore });
  }
  const parsed = bodySchema.safeParse(raw);
  const { id } = await context.params;
  if (!parsed.success || id.length > 120) return NextResponse.json({ error: "Invalid review decision." }, { status: 400, headers: noStore });
  try {
    if (parsed.data.definition !== undefined) {
      const edited = await createAdminFormulaVersion({ formulaId: id, adminId: user.id, definition: parsed.data.definition });
      if (!edited) return NextResponse.json({ error: "Formula not found." }, { status: 404, headers: noStore });
      if (edited.invalid) return NextResponse.json({ error: "Formula version failed validation.", validation: edited.validation }, { status: 400, headers: noStore });
      return NextResponse.json({ success: true, status: "NEEDS_REVIEW", version: edited.version }, { headers: noStore });
    }
    if (parsed.data.decision === "EDIT") return NextResponse.json({ error: "A validated structured formula definition is required for an edit." }, { status: 400, headers: noStore });
    const result = await reviewPricingFormula({ formulaId: id, reviewerId: user.id, decision: parsed.data.decision, notes: parsed.data.notes });
    if (result.kind === "not_found") return NextResponse.json({ error: "Formula not found." }, { status: 404, headers: noStore });
    if (result.kind === "notes_required") return NextResponse.json({ error: "Add correction notes before requesting changes." }, { status: 400, headers: noStore });
    if (result.kind === "invalid_status") return NextResponse.json({ error: "This formula is no longer awaiting review." }, { status: 409, headers: noStore });
    if (result.kind !== "updated") return NextResponse.json({ error: "Formula cannot be approved until its structure is valid." }, { status: 409, headers: noStore });
    let repricedOrderCount = 0;
    if (parsed.data.decision === "APPROVE") {
      const repricedAnalyses = new Set<string>();
      let cursor: string | undefined;
      while (true) {
        const page = await prisma.pricingEstimate.findMany({
          where: { adminReviewRequired: true },
          orderBy: { id: "desc" },
          take: 250,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          select: { id: true, analysisId: true, orderId: true, formulaSnapshots: true },
        });
        const linked = page.filter((estimate) => Array.isArray(estimate.formulaSnapshots) && estimate.formulaSnapshots.some((entry) =>
          entry && typeof entry === "object" && !Array.isArray(entry) && (entry as Record<string, unknown>).formulaId === id,
        ));
        for (const estimate of linked) {
          if (repricedAnalyses.has(estimate.analysisId)) continue;
          repricedAnalyses.add(estimate.analysisId);
          const owner = await prisma.printingRequirementAnalysis.findUnique({ where: { id: estimate.analysisId }, select: { userId: true } });
          if (!owner) continue;
          try {
            const repriced = await calculateRequirementPrice({ analysisId: estimate.analysisId, userId: owner.userId });
            if (estimate.orderId && repriced.amount !== null && repriced.currency) {
              const currentOrder = await prisma.order.findUnique({ where: { id: estimate.orderId }, select: { pricingFeatures: true } });
              const oldFeatures = currentOrder?.pricingFeatures && typeof currentOrder.pricingFeatures === "object" && !Array.isArray(currentOrder.pricingFeatures)
                ? currentOrder.pricingFeatures as Record<string, unknown>
                : {};
              const oldDynamic = oldFeatures.dynamicPricing && typeof oldFeatures.dynamicPricing === "object" && !Array.isArray(oldFeatures.dynamicPricing)
                ? oldFeatures.dynamicPricing as Record<string, unknown>
                : {};
              const updatedOrder = await prisma.order.updateMany({
                where: { id: estimate.orderId, pricingStatus: "PENDING_REVIEW" },
                data: {
                  amount: String(repriced.amount), currency: repriced.currency,
                  estimatedAmount: repriced.amount,
                  pricingBreakdown: repriced.components as unknown as Prisma.InputJsonValue,
                  pricingFeatures: { ...oldFeatures, dynamicPricing: { ...oldDynamic, status: repriced.status, requirementsComplete: repriced.requirementsComplete, pricingReady: repriced.pricingReady, adminReviewRequired: repriced.adminReviewRequired, estimateId: repriced.estimateId ?? null, estimateVersion: repriced.estimateVersion ?? null, amount: repriced.amount, currency: repriced.currency, lowAmount: repriced.lowAmount, highAmount: repriced.highAmount, uncertaintyPercent: repriced.uncertaintyPercent, uncertaintyDrivers: repriced.uncertaintyDrivers, unresolved: repriced.unresolved, components: repriced.components } } as unknown as Prisma.InputJsonValue,
                  priceEstimatedAt: new Date(),
                },
              });
              repricedOrderCount += updatedOrder.count;
            }
          } catch (error) {
            console.error("Formula approval reprice failed.", { analysisId: estimate.analysisId, errorName: error instanceof Error ? error.name : "UnknownError" });
          }
        }
        if (page.length < 250) break;
        cursor = page[page.length - 1]?.id;
        if (!cursor) break;
      }
    }
    return NextResponse.json({ success: true, status: result.status, repricedOrderCount }, { headers: noStore });
  } catch (error) {
    console.error("Failed to review pricing formula.", { userId: user.id, errorName: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Unable to review formula." }, { status: 500, headers: noStore });
  }
}
