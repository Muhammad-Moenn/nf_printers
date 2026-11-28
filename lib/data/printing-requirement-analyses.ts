import "server-only";

import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { getRequirementAnalysisStatus } from "@/lib/ai/requirements/clarifications";
import type { RequirementAnalysisInput, RequirementAnalysisResult } from "@/lib/ai/requirements/schema";

export type StoredRequirementAnalysis = {
  id: string;
  userId: string;
  serviceKey: string;
  originalSubmission: Prisma.JsonValue;
  currentSubmission: Prisma.JsonValue;
  analysisResult: Prisma.JsonValue;
  clarificationRound: number;
  status: "NEEDS_CLARIFICATION" | "NEEDS_REVIEW" | "READY_FOR_NEXT_PHASE";
  designFileKey: string | null;
};

export { getRequirementAnalysisStatus };

export async function createRequirementAnalysis(input: {
  userId: string;
  orderDraftId?: string;
  submission: RequirementAnalysisInput;
  result: RequirementAnalysisResult;
  status: StoredRequirementAnalysis["status"];
  designFileKey?: string;
}) {
  return prisma.$transaction(async (tx) => {
    if (input.orderDraftId) {
      const draft = await tx.orderDraft.findFirst({
        where: { id: input.orderDraftId, userId: input.userId, status: "ACTIVE" },
        select: { id: true },
      });
      if (!draft) throw new Error("Order draft not found.");
    }
    const saved = await tx.printingRequirementAnalysis.create({
      data: {
        userId: input.userId,
        serviceKey: input.submission.serviceKey,
        originalSubmission: input.submission as unknown as Prisma.InputJsonValue,
        currentSubmission: input.submission as unknown as Prisma.InputJsonValue,
        analysisResult: input.result as unknown as Prisma.InputJsonValue,
        status: input.status,
        ...(input.designFileKey ? { designFileKey: input.designFileKey } : {}),
        ...(input.orderDraftId ? { orderDraftId: input.orderDraftId } : {}),
      },
      select: { id: true },
    });
    if (input.orderDraftId) {
      await tx.orderDraft.update({
        where: { id: input.orderDraftId },
        data: { analysisStale: false },
      });
    }
    return saved;
  });
}

export function getOwnedRequirementAnalysis(id: string, userId?: string) {
  return prisma.printingRequirementAnalysis.findFirst({
    where: { id, ...(userId ? { userId } : {}) },
    select: {
      id: true,
      userId: true,
      orderDraftId: true,
      serviceKey: true,
      originalSubmission: true,
      currentSubmission: true,
      analysisResult: true,
      clarificationRound: true,
      status: true,
      designFileKey: true,
      updatedAt: true,
    },
  });
}

export async function saveProductionPlan(input: {
  analysisId: string;
  userId: string;
  expectedUpdatedAt: Date;
  result: RequirementAnalysisResult;
}) {
  const updated = await prisma.printingRequirementAnalysis.updateMany({
    where: {
      id: input.analysisId,
      userId: input.userId,
      updatedAt: input.expectedUpdatedAt,
    },
    data: {
      analysisResult: input.result as unknown as Prisma.InputJsonValue,
    },
  });
  return updated.count === 1;
}

export async function saveClarificationRound(input: {
  analysisId: string;
  userId: string;
  expectedRound: number;
  currentSubmission: RequirementAnalysisInput;
  result: RequirementAnalysisResult;
  status: StoredRequirementAnalysis["status"];
}) {
  const updated = await prisma.printingRequirementAnalysis.updateMany({
    where: {
      id: input.analysisId,
      userId: input.userId,
      clarificationRound: input.expectedRound,
      status: "NEEDS_CLARIFICATION",
    },
    data: {
      currentSubmission: input.currentSubmission as unknown as Prisma.InputJsonValue,
      analysisResult: input.result as unknown as Prisma.InputJsonValue,
      clarificationRound: input.expectedRound + 1,
      status: input.status,
    },
  });
  return updated.count === 1;
}
