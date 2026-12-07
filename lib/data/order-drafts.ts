import "server-only";

import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import type { OrderDraftSnapshot } from "@/app/schemas/order-draft";
import type { RequirementAnalysisInput } from "@/lib/ai/requirements/schema";

const UPLOAD_THING_HOSTS = ["utfs.io"];
const MAX_FIELD_CHANGES = 100;

function isUploadThingUrl(value: string, key: string) {
  try {
    const url = new URL(value);
    const path = decodeURIComponent(url.pathname);
    return url.protocol === "https:" &&
      (UPLOAD_THING_HOSTS.includes(url.hostname) || url.hostname.endsWith(".ufs.sh")) &&
      path.endsWith(`/${key}`);
  } catch {
    return false;
  }
}

function snapshotsEqual(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function describeChanges(previous: OrderDraftSnapshot, next: OrderDraftSnapshot) {
  const previousValues = { ...previous.form, customFields: previous.customFields };
  const nextValues = { ...next.form, customFields: next.customFields };
  return Object.keys(nextValues).flatMap((fieldKey) => {
    const before = previousValues[fieldKey as keyof typeof previousValues];
    const after = nextValues[fieldKey as keyof typeof nextValues];
    return snapshotsEqual(before, after)
      ? []
      : [{
          fieldKey,
          before: before as Prisma.InputJsonValue,
          after: after as Prisma.InputJsonValue,
          changedAt: new Date().toISOString(),
        }];
  });
}

export async function validateOrderDraftDesignOwnership(
  snapshot: OrderDraftSnapshot,
  userId: string,
) {
  const designs = snapshot.form.designs;
  if (designs.some((design) => !isUploadThingUrl(design.url, design.key))) return false;
  const keys = designs.map((design) => design.key);
  if (new Set(keys).size !== keys.length) return false;
  if (!keys.length) return true;

  const [savedDesigns, uploadedFiles] = await Promise.all([
    prisma.designs.findMany({
      where: { userId, key: { in: keys } },
      select: { key: true, url: true },
    }),
    prisma.uploadedFile.findMany({
      where: { userId, key: { in: keys } },
      select: { key: true },
    }),
  ]);
  const owned = new Set([...savedDesigns, ...uploadedFiles].map((file) => file.key));
  if (keys.some((key) => !owned.has(key))) return false;
  const savedUrls = new Map(savedDesigns.map((file) => [file.key, file.url]));
  return designs.every((design) => {
    const savedUrl = savedUrls.get(design.key);
    return !savedUrl || savedUrl === design.url;
  });
}

export async function saveOrderDraft(input: {
  id?: string;
  userId: string;
  snapshot: OrderDraftSnapshot;
}) {
  if (!(await validateOrderDraftDesignOwnership(input.snapshot, input.userId))) {
    throw new Error("Invalid order draft files.");
  }

  if (!input.id) {
    const created = await prisma.orderDraft.create({
      data: {
        userId: input.userId,
        initialSnapshot: input.snapshot as unknown as Prisma.InputJsonValue,
        currentSnapshot: input.snapshot as unknown as Prisma.InputJsonValue,
        fieldChangeHistory: [],
      },
      select: { id: true, updatedAt: true, analysisStale: true },
    });
    return created;
  }

  const existing = await prisma.orderDraft.findFirst({
    where: { id: input.id, userId: input.userId, status: "ACTIVE" },
    select: {
      id: true,
      currentSnapshot: true,
      fieldChangeHistory: true,
      updatedAt: true,
      analysisStale: true,
    },
  });
  if (!existing) return null;

  const previous = existing.currentSnapshot as unknown as OrderDraftSnapshot;
  if (snapshotsEqual(previous, input.snapshot)) {
    return {
      id: existing.id,
      updatedAt: existing.updatedAt,
      analysisStale: existing.analysisStale,
    };
  }

  const changes = describeChanges(previous, input.snapshot);
  const history = Array.isArray(existing.fieldChangeHistory)
    ? existing.fieldChangeHistory
    : [];
  const updated = await prisma.orderDraft.updateMany({
    where: { id: input.id, userId: input.userId, status: "ACTIVE" },
    data: {
      currentSnapshot: input.snapshot as unknown as Prisma.InputJsonValue,
      fieldChangeHistory: [...history, ...changes].slice(-MAX_FIELD_CHANGES) as Prisma.InputJsonArray,
      analysisStale: true,
    },
  });
  if (updated.count !== 1) return null;
  const refreshed = await prisma.orderDraft.findUniqueOrThrow({
    where: { id: input.id },
    select: { id: true, updatedAt: true, analysisStale: true },
  });
  return refreshed;
}

export async function isActiveOrderDraftAnalysisStale(id: string, userId: string) {
  const draft = await prisma.orderDraft.findFirst({
    where: { id, userId, status: "ACTIVE" },
    select: { analysisStale: true },
  });
  return Boolean(draft?.analysisStale);
}

export async function listActiveOrderDrafts(userId: string) {
  return prisma.orderDraft.findMany({
    where: { userId, status: "ACTIVE" },
    orderBy: { updatedAt: "desc" },
    take: 10,
    select: { id: true, currentSnapshot: true, updatedAt: true, analysisStale: true },
  });
}

export function getActiveOrderDraft(id: string, userId: string) {
  return prisma.orderDraft.findFirst({
    where: { id, userId, status: "ACTIVE" },
    select: {
      id: true,
      currentSnapshot: true,
      updatedAt: true,
      fieldChangeHistory: true,
      analysisStale: true,
      analyses: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          currentSubmission: true,
          analysisResult: true,
          clarificationRound: true,
          status: true,
        },
      },
    },
  });
}

export async function cancelOrderDraft(id: string, userId: string) {
  const updated = await prisma.orderDraft.updateMany({
    where: { id, userId, status: "ACTIVE" },
    data: { status: "CANCELLED" },
  });
  return updated.count === 1;
}

/**
 * Moves an active draft out of the resumable drafts list once it has been added
 * to the cart. The record is kept so the submitted order can still link to it.
 */
export async function markOrderDraftSubmitted(id: string, userId: string) {
  const updated = await prisma.orderDraft.updateMany({
    where: {
      id,
      userId,
      status: { in: ["ACTIVE", "SUBMITTED"] },
      order: { is: null },
    },
    data: { status: "SUBMITTED" },
  });
  return updated.count === 1;
}

export async function markOrderDraftAnalyzed(id: string, userId: string) {
  const updated = await prisma.orderDraft.updateMany({
    where: { id, userId, status: "ACTIVE" },
    data: { analysisStale: false },
  });
  return updated.count === 1;
}

export async function syncOrderDraftClarification(input: {
  id: string;
  userId: string;
  submission: RequirementAnalysisInput;
}) {
  const draft = await prisma.orderDraft.findFirst({
    where: { id: input.id, userId: input.userId, status: "ACTIVE" },
    select: { currentSnapshot: true, fieldChangeHistory: true },
  });
  if (!draft) return false;
  const snapshot = draft.currentSnapshot as unknown as OrderDraftSnapshot;
  const next = structuredClone(snapshot);
  if (!next.form.specs) next.form.specs = {};
  if (!next.customFields) next.customFields = {};
  const values = input.submission.values;
  for (const [key, value] of Object.entries(values)) {
    switch (key) {
      case "product": next.form.product = String(value); break;
      case "quantity": next.form.quantity = String(value); break;
      case "quantityUnit": next.form.quantityUnit = String(value); break;
      case "paperType": next.form.paperType = String(value); break;
      case "paperBrand": next.form.paperBrand = String(value); break;
      case "size": next.form.size = String(value); break;
      case "width": next.form.customWidth = Number(value); break;
      case "height": next.form.customHeight = Number(value); break;
      case "sizeUnit": next.form.sizeUnit = String(value) as "mm" | "cm" | "in"; break;
      case "gsm": next.form.gsm = String(value); break;
      case "colorMode": next.form.colorMode = String(value); break;
      case "colorCount": next.form.colorCount = Number(value); break;
      case "sides": next.form.sides = String(value); break;
      case "pageCount": next.form.pageCount = Number(value); break;
      case "country": next.form.country = String(value); break;
      case "city": next.form.city = String(value); break;
      case "extraServices": next.form.finishingOptions = Array.isArray(value) ? value.map(String) : []; break;
      default: next.form.specs[key] = value; break;
    }
  }
  next.form.requirements = input.submission.additionalNotes;
  for (const key of Object.keys(values)) {
    next.customFields[key] = input.submission.customFieldKeys?.includes(key) ?? false;
  }
  const changes = describeChanges(snapshot, next);
  await prisma.$transaction(async (tx) => {
    await tx.orderDraft.update({
      where: { id: input.id },
      data: {
      currentSnapshot: next as unknown as Prisma.InputJsonValue,
      fieldChangeHistory: [
        ...(Array.isArray(draft.fieldChangeHistory) ? draft.fieldChangeHistory : []),
        ...changes,
      ].slice(-MAX_FIELD_CHANGES) as Prisma.InputJsonArray,
      analysisStale: false,
      },
    });
  });
  return true;
}
