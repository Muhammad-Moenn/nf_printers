import "server-only";

import { NextResponse } from "next/server";
import { ZodError, z } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import { orderDraftSaveSchema, orderDraftSnapshotSchema } from "@/app/schemas/order-draft";
import {
  cancelOrderDraft,
  getActiveOrderDraft,
  listActiveOrderDrafts,
  markOrderDraftSubmitted,
  saveOrderDraft,
} from "@/lib/data/order-drafts";
import {
  requirementAnalysisInputSchema,
  requirementAnalysisResultSchema,
  requirementAnalysisResponseSchema,
} from "@/lib/ai/requirements/schema";
import { getRequirementAnalysisStatus } from "@/lib/ai/requirements/clarifications";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 32 * 1024;
const draftIdSchema = z.string().trim().min(1).max(120);

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function readBody(request: Request) {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return { error: jsonError("Invalid request body.", 400) } as const;
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return { error: jsonError("Request is too large.", 413) } as const;
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return { error: jsonError("Request is too large.", 413) } as const;
  }
  try {
    return { body: JSON.parse(raw) as unknown } as const;
  } catch {
    return { error: jsonError("Invalid request body.", 400) } as const;
  }
}

async function customerFor(request: Request, mutate = false) {
  const user = await GetDBUser();
  if (!user) return { error: jsonError("Unauthorized", 401) } as const;
  if (user.role !== "CUSTOMER") return { error: jsonError("Forbidden", 403) } as const;
  if (mutate && !sameOrigin(request)) return { error: jsonError("Forbidden", 403) } as const;
  const limited = rateLimit(`order-drafts:${user.id}`, { limit: 600, windowMs: 10 * 60 * 1000 });
  if (!limited.success) {
    return {
      error: NextResponse.json({ error: "Too many draft updates. Please try again later." }, {
        status: 429,
        headers: { ...NO_STORE, "Retry-After": String(limited.retryAfterSeconds) },
      }),
    } as const;
  }
  return { user } as const;
}

export async function handleDraftListGet(request: Request) {
  const result = await customerFor(request);
  if ("error" in result) return result.error;
  try {
    const drafts = await listActiveOrderDrafts(result.user.id);
    return NextResponse.json({
      drafts: drafts.map((draft) => ({
        id: draft.id,
        snapshot: orderDraftSnapshotSchema.parse(draft.currentSnapshot),
        updatedAt: draft.updatedAt.toISOString(),
        analysisStale: draft.analysisStale,
      })),
    }, { headers: NO_STORE });
  } catch (error) {
    console.error("Order draft list failed.", { userId: result.user.id, clientIp: getClientIp(request) });
    return jsonError(error instanceof ZodError ? "Saved draft could not be loaded." : "Unable to load saved drafts.", 500);
  }
}

export async function handleDraftSavePost(request: Request) {
  const result = await customerFor(request, true);
  if ("error" in result) return result.error;
  let body: Awaited<ReturnType<typeof readBody>>;
  try {
    body = await readBody(request);
  } catch {
    return jsonError("Invalid request body.", 400);
  }
  if ("error" in body) return body.error;
  const parsed = orderDraftSaveSchema.safeParse(body.body);
  if (!parsed.success) return jsonError("Check the order draft fields and attached files.", 400);

  try {
    const saved = await saveOrderDraft({
      id: parsed.data.id,
      userId: result.user.id,
      snapshot: parsed.data.snapshot,
    });
    if (!saved) return jsonError("Order draft not found.", 404);
    return NextResponse.json({
      id: saved.id,
      updatedAt: saved.updatedAt.toISOString(),
      analysisStale: saved.analysisStale,
    }, { headers: NO_STORE });
  } catch (error) {
    console.error("Order draft save failed.", { userId: result.user.id, clientIp: getClientIp(request) });
    return jsonError(error instanceof ZodError ? "Check the order draft fields and attached files." : "Unable to save this order draft.", 400);
  }
}

export async function handleDraftGet(request: Request, id: string) {
  const result = await customerFor(request);
  if ("error" in result) return result.error;
  const parsedId = draftIdSchema.safeParse(id);
  if (!parsedId.success) return jsonError("Order draft not found.", 404);
  try {
    const draft = await getActiveOrderDraft(parsedId.data, result.user.id);
    if (!draft) return jsonError("Order draft not found.", 404);
    const analysisRecord = draft.analyses[0];
    const analysis = draft.analysisStale || !analysisRecord
      ? null
      : requirementAnalysisResponseSchema.parse({
          ...requirementAnalysisResultSchema.parse(analysisRecord.analysisResult),
          analysisId: analysisRecord.id,
          clarificationRound: analysisRecord.clarificationRound,
          status: getRequirementAnalysisStatus(
            requirementAnalysisResultSchema.parse(analysisRecord.analysisResult),
            analysisRecord.clarificationRound,
          ),
          currentSubmission: requirementAnalysisInputSchema.parse(analysisRecord.currentSubmission),
        });
    return NextResponse.json({
      id: draft.id,
      snapshot: orderDraftSnapshotSchema.parse(draft.currentSnapshot),
      updatedAt: draft.updatedAt.toISOString(),
      analysisStale: draft.analysisStale,
      analysis,
    }, { headers: NO_STORE });
  } catch (error) {
    console.error("Order draft load failed.", { userId: result.user.id, clientIp: getClientIp(request) });
    return jsonError(error instanceof ZodError ? "Saved draft could not be loaded." : "Unable to load this order draft.", 500);
  }
}

export async function handleDraftDelete(request: Request, id: string) {
  const result = await customerFor(request, true);
  if ("error" in result) return result.error;
  const parsedId = draftIdSchema.safeParse(id);
  if (!parsedId.success) return jsonError("Order draft not found.", 404);
  try {
    const removed = await cancelOrderDraft(parsedId.data, result.user.id);
    return removed ? new NextResponse(null, { status: 204, headers: NO_STORE }) : jsonError("Order draft not found.", 404);
  } catch {
    return jsonError("Unable to remove this order draft.", 500);
  }
}

export async function handleDraftSubmit(request: Request, id: string) {
  const result = await customerFor(request, true);
  if ("error" in result) return result.error;
  const parsedId = draftIdSchema.safeParse(id);
  if (!parsedId.success) return jsonError("Order draft not found.", 404);
  try {
    const submitted = await markOrderDraftSubmitted(parsedId.data, result.user.id);
    return submitted ? new NextResponse(null, { status: 204, headers: NO_STORE }) : jsonError("Order draft not found.", 404);
  } catch {
    console.error("Order draft submit failed.", { userId: result.user.id, clientIp: getClientIp(request) });
    return jsonError("Unable to update this order draft.", 500);
  }
}
