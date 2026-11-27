import "server-only";

import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

export type PricingCalculationAuditRow = {
  analysisId: string;
  orderId?: string | null;
  formulaId?: string | null;
  formulaKey: string;
  formulaVersion: number;
  componentKey: string;
  status: "CALCULATED" | "NEEDS_REVIEW";
  amount: number | null;
  currency: string | null;
  inputs: Record<string, unknown>;
  rates: Array<Record<string, unknown>>;
  unresolved: string[];
  createdById: string;
};

export async function recordPricingCalculationAudits(rows: PricingCalculationAuditRow[]) {
  if (rows.length === 0) return;
  await prisma.pricingCalculationAudit.createMany({
    data: rows.map((row) => ({
      analysisId: row.analysisId,
      orderId: row.orderId ?? null,
      formulaId: row.formulaId ?? null,
      formulaKey: row.formulaKey,
      formulaVersion: row.formulaVersion,
      componentKey: row.componentKey,
      status: row.status,
      amount: row.amount === null ? null : new Prisma.Decimal(row.amount),
      currency: row.currency,
      inputs: row.inputs as Prisma.InputJsonValue,
      rates: row.rates as Prisma.InputJsonValue,
      unresolved: row.unresolved as Prisma.InputJsonValue,
      createdById: row.createdById,
    })),
  });
}

export async function recordPricingFormulaToolAudit(input: {
  analysisId: string;
  userId: string;
  formulaId?: string | null;
  toolName: string;
  outcome: string;
  input: Record<string, unknown>;
  result: Record<string, unknown>;
}) {
  await prisma.pricingFormulaToolAudit.create({
    data: {
      analysisId: input.analysisId,
      userId: input.userId,
      formulaId: input.formulaId ?? null,
      toolName: input.toolName.slice(0, 80),
      outcome: input.outcome.slice(0, 40),
      input: input.input as Prisma.InputJsonValue,
      result: input.result as Prisma.InputJsonValue,
    },
  });
}
