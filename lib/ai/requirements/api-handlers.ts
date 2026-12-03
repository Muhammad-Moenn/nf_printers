import "server-only";

import { NextResponse } from "next/server";
import { z, ZodError } from "zod";

import { GetDBUser } from "@/app/actions/user_action";
import {
  analyzePrintingRequirement,
  identifyPrintingServiceFromDescription,
  InvalidRequirementError,
  ServiceIdentificationError,
  type RequirementDesignFileInput,
} from "@/lib/ai/requirements/analyzer";
import {
  classifyGeminiError,
  GeminiServiceError,
  isRetryableGeminiError,
} from "@/lib/ai/gemini/errors";
import {
  requirementAnalysisInputSchema,
  requirementAnalysisRequestSchema,
  requirementAnalysisResultCoreSchema,
  requirementAnalysisResponseSchema,
  requirementAnalysisResultSchema,
  requirementAnalysisVersionSchema,
  type RequirementAnalysisInput,
  type RequirementAnalysisResult,
} from "@/lib/ai/requirements/schema";
import {
  getAnsweredFieldKeys,
  getRequirementAnalysisStatus,
  buildClarificationNotes,
  mergeClarificationPatch,
} from "@/lib/ai/requirements/clarifications";
import { getPrintingServiceConfig } from "@/lib/printing/requirement-config";
import { generateProductionPlan } from "@/lib/ai/requirements/production-plan";
import {
  getCurrentServiceKnowledge,
  type ServiceKnowledgeContext,
} from "@/lib/ai/requirements/service-knowledge-service";
import type { ServiceKnowledge } from "@/lib/ai/requirements/service-knowledge-schema";
import {
  createRequirementAnalysis,
  getOwnedRequirementAnalysis,
  saveClarificationRound,
} from "@/lib/data/printing-requirement-analyses";
import { getActiveOrderDraft, syncOrderDraftClarification } from "@/lib/data/order-drafts";
import { orderDraftSnapshotSchema } from "@/app/schemas/order-draft";
import { validateDesignFileSelection } from "@/lib/ai/requirements/design-file";
import {
  DesignFileUnavailableError,
  DesignReferenceError,
  readOwnedDesignFiles,
} from "@/lib/storage/design-files";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const MAX_ANALYZE_BODY_BYTES = 32 * 1024;
const MAX_CLARIFY_BODY_BYTES = 32 * 1024;
const MAX_CLARIFICATION_ROUNDS = 3;
const RATE_LIMIT = { limit: 8, windowMs: 10 * 60 * 1000 };
const NO_STORE = { "Cache-Control": "no-store" };
const analysisIdSchema = z.string().trim().min(1).max(120);

type RequestContext = { params: Promise<{ id: string }> };

function jsonError(message: string, status: number, headers?: HeadersInit) {
  return NextResponse.json({ error: message }, {
    status,
    headers: { ...NO_STORE, ...headers },
  });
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

function rateLimitedResponse(userId: string) {
  const limit = rateLimit(`ai-requirements:${userId}`, RATE_LIMIT);
  return limit.success
    ? null
    : jsonError("Too many analysis requests. Please try again later.", 429, {
        "Retry-After": String(limit.retryAfterSeconds),
      });
}

function retryAfterSeconds(error: GeminiServiceError) {
  return error.retryAfterMs !== undefined
    ? Math.max(1, Math.ceil(error.retryAfterMs / 1_000))
    : 5;
}

function errorResponse(error: unknown, request: Request, userId: string) {
  if (error instanceof ZodError) {
    return jsonError("Check the requirement fields and available options.", 400);
  }
  if (error instanceof InvalidRequirementError) {
    return jsonError("Check the requirement fields and available options.", 400);
  }
  if (error instanceof ServiceIdentificationError) {
    return jsonError(error.safeMessage, 422);
  }
  if (error instanceof DesignReferenceError) {
    return jsonError("Select valid PDF, PNG, or JPG design files owned by your account.", 400);
  }
  if (error instanceof DesignFileUnavailableError) {
    console.error("Design file download unavailable.", {
      userId,
      clientIp: getClientIp(request),
    });
    return jsonError(
      "We couldn't load your design file. Please try again.",
      503,
      { "Retry-After": "5" },
    );
  }
  if (error instanceof GeminiServiceError) {
    const cause = error.cause;
    console.error("Printing requirement AI provider failed.", {
      userId,
      clientIp: getClientIp(request),
      failureKind: error.kind,
      upstreamStatus: error.upstreamStatus,
      causeName: cause instanceof Error ? cause.name : undefined,
      causeMessage: cause instanceof Error ? cause.message.slice(0, 300) : undefined,
    });
    return jsonError(
      error.safeMessage,
      error.status,
      error.retryable ? { "Retry-After": String(retryAfterSeconds(error)) } : undefined,
    );
  }

  const classified = classifyGeminiError(error);
  console.error("Printing requirement request failed.", {
    userId,
    clientIp: getClientIp(request),
    failureKind: classified.kind,
    upstreamStatus: classified.upstreamStatus,
  });
  return jsonError(
    isRetryableGeminiError(classified)
      ? classified.safeMessage
      : "Unable to analyze the requirement right now.",
    classified.status,
    isRetryableGeminiError(classified)
      ? { "Retry-After": String(retryAfterSeconds(classified)) }
      : undefined,
  );
}

function responseFor(input: {
  result: RequirementAnalysisResult;
  analysisId: string;
  clarificationRound: number;
  status: "NEEDS_CLARIFICATION" | "NEEDS_REVIEW" | "READY_FOR_NEXT_PHASE";
  currentSubmission: RequirementAnalysisInput;
}) {
  const result = requirementAnalysisResultSchema.parse(input.result);
  const fieldProvenance = { ...result.fieldProvenance };
  for (const key of new Set([
    ...Object.keys(result.normalizedValues),
    ...result.assumptions.map((assumption) => assumption.fieldKey),
  ])) {
    if (fieldProvenance[key]) continue;
    fieldProvenance[key] = result.fieldStatuses[key] === "assumption"
      ? "assumption"
      : result.fieldSources[key] === "customer"
        ? "customer_entered"
        : "ai_extracted";
  }
  return requirementAnalysisResponseSchema.parse({
    ...result,
    fieldProvenance,
    requirementsComplete: result.requirementsComplete ?? result.readyForNextPhase,
    pricingReady: result.pricingReady ?? false,
    adminReviewRequired: result.adminReviewRequired ?? input.status === "NEEDS_REVIEW",
    analysisId: input.analysisId,
    clarificationRound: input.clarificationRound,
    status: input.status,
    currentSubmission: input.currentSubmission,
  });
}

function serviceKnowledgeSnapshot(context: ServiceKnowledgeContext | null) {
  if (!context) return undefined;
  return {
    version: context.version,
    status: context.status === "VERIFIED" ? "VERIFIED" as const : "RESEARCHED" as const,
    researchedAt: context.researchedAt.toISOString(),
    expiresAt: context.expiresAt.toISOString(),
    freshness: context.freshness,
    fallbackUsed: false,
  } as const;
}

async function withProductionPlan(input: {
  submission: RequirementAnalysisInput;
  analyzed: RequirementAnalysisResult;
  serviceKnowledge?: ServiceKnowledge;
  previousPlanVersion: number;
}) {
  const requirementsComplete =
    input.analyzed.requirementsComplete ?? input.analyzed.readyForNextPhase;
  if (!requirementsComplete) return input.analyzed;
  const service = getPrintingServiceConfig(input.submission.serviceKey);
  if (!service) return input.analyzed;
  try {
    const plan = await generateProductionPlan({
      service,
      submission: input.submission,
      result: input.analyzed,
      knowledge: input.serviceKnowledge,
      planVersion: input.previousPlanVersion + 1,
    });
    if (!plan) {
      return {
        ...input.analyzed,
        productionPlan: null,
        adminReviewRequired: Boolean(input.analyzed.adminReviewRequired),
      };
    }
    return {
      ...input.analyzed,
      productionPlan: plan,
      adminReviewRequired: Boolean(input.analyzed.adminReviewRequired) ||
        plan.status !== "COMPLETE" ||
        plan.missingInputs.length > 0,
    };
  } catch (error) {
    console.warn("Production plan generation unavailable; continuing with analysis.", {
      serviceKey: input.submission.serviceKey,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return {
      ...input.analyzed,
      productionPlan: null,
      adminReviewRequired: Boolean(input.analyzed.adminReviewRequired),
    };
  }
}

function appendAnalysisVersion(input: {
  history: z.infer<typeof requirementAnalysisVersionSchema>[];
  submission: RequirementAnalysisInput;
  result: RequirementAnalysisResult;
  status: "NEEDS_CLARIFICATION" | "NEEDS_REVIEW" | "READY_FOR_NEXT_PHASE";
  clarificationRound: number;
}) {
  const { analysisHistory: _history, ...resultSnapshot } = input.result;
  const nextVersion = requirementAnalysisVersionSchema.parse({
    version: (input.history.at(-1)?.version ?? 0) + 1,
    clarificationRound: input.clarificationRound,
    status: input.status,
    submission: input.submission,
    result: requirementAnalysisResultCoreSchema.parse(resultSnapshot),
    createdAt: new Date().toISOString(),
  });
  return [...input.history, nextVersion].slice(-4);
}

async function loadDesignFileInputs(
  keys: readonly string[],
  userId: string,
  metadataHints: readonly { key: string; name?: string; type?: string }[] = [],
) {
  const ownedFiles = metadataHints.length > 0
    ? await readOwnedDesignFiles(keys, userId, metadataHints)
    : await readOwnedDesignFiles(keys, userId);
  return {
    files: ownedFiles.map((file) => ({
      mimeType: file.mimeType,
      base64: Buffer.from(file.bytes).toString("base64"),
      metadata: file.metadata,
    } satisfies RequirementDesignFileInput)),
    firstKey: ownedFiles[0]?.key,
  };
}

function validateClarificationPatch(
  current: RequirementAnalysisInput,
  previous: RequirementAnalysisResult,
  patch: Extract<z.infer<typeof requirementAnalysisRequestSchema>, { mode: "clarify" }> ["patch"],
) {
  const service = getPrintingServiceConfig(current.serviceKey);
  if (!service) return false;
  const fields = new Map(
    [...service.fields, ...service.extraFields].map((field) => [field.key, field]),
  );
  const permittedKeys = new Set([
    ...previous.clarificationQuestions.map((item) => item.fieldKey),
    ...previous.missingFields,
    ...previous.findings.map((item) => item.fieldKey),
    ...previous.assumptions.map((item) => item.fieldKey),
    ...Object.entries(previous.fieldSources)
      .filter(([, source]) => source === "ai")
      .map(([key]) => key),
  ]);
  if (Object.keys(patch.values).some((key) => !permittedKeys.has(key))) return false;
  if (Object.keys(patch.extraServiceOptions).length > 0 && !permittedKeys.has("extraServices")) return false;
  if (patch.customFieldKeys.some((key) =>
    !Object.hasOwn(patch.values, key) || fields.get(key)?.type !== "select",
  )) return false;
  if (patch.confirmedFieldKeys.some((key) =>
    !Object.hasOwn(patch.values, key) || previous.fieldSources[key] !== "customer",
  )) return false;
  if (patch.rejectedRecommendationKeys.some((key) =>
    !previous.assumptions.some((assumption) => assumption.fieldKey === key),
  )) return false;

  const confirmedKeys = new Set(patch.confirmedFieldKeys);
  for (const [key, value] of Object.entries(patch.values)) {
    const existingValue = current.values[key];
    if (
      previous.fieldSources[key] === "customer" &&
      existingValue !== undefined &&
      JSON.stringify(existingValue) !== JSON.stringify(value) &&
      !confirmedKeys.has(key)
    ) {
      return false;
    }
  }
  return true;
}

function appendClarificationHistory(
  previous: RequirementAnalysisResult,
  patch: Extract<z.infer<typeof requirementAnalysisRequestSchema>, { mode: "clarify" }> ["patch"],
  round: number,
) {
  const now = new Date().toISOString();
  const additions = Object.entries(patch.values).flatMap(([fieldKey, value]) => {
    const question = previous.clarificationQuestions.find((item) => item.fieldKey === fieldKey)?.question
      ?? previous.findings.find((item) => item.fieldKey === fieldKey)?.message
      ?? `Please confirm ${fieldKey}.`;
    const answer = Array.isArray(value) ? value.join(", ") : String(value);
    const assumption = previous.assumptions.find((item) => item.fieldKey === fieldKey);
    const recommendationAccepted = assumption !== undefined &&
      JSON.stringify(assumption.value) === JSON.stringify(value);
    return [
      {
        round,
        fieldKey,
        sender: "assistant" as const,
        text: question,
        ...(assumption ? { recommendation: { value: assumption.value, explanation: assumption.reason } } : {}),
        createdAt: now,
      },
      {
        round,
        fieldKey,
        sender: "customer" as const,
        text: answer,
        confirmed: true,
        provenance: "customer_confirmed" as const,
        ...(assumption ? {
          recommendationOutcome: recommendationAccepted ? "accepted" as const : "rejected" as const,
        } : {}),
        createdAt: now,
      },
    ];
  });
  const noteMessages = patch.additionalNotes ? [
    {
      round,
      fieldKey: "additionalNotes",
      sender: "assistant" as const,
      text: "__additional_requirement_prompt__",
      createdAt: now,
    },
    {
      round,
      fieldKey: "additionalNotes",
      sender: "customer" as const,
      text: patch.additionalNotes,
      confirmed: true,
      provenance: "customer_confirmed" as const,
      createdAt: now,
    },
  ] : [];
  const rejectedMessages = patch.rejectedRecommendationKeys
    .filter((fieldKey) => !Object.hasOwn(patch.values, fieldKey))
    .flatMap((fieldKey) => {
      const recommendation = previous.assumptions.find((item) => item.fieldKey === fieldKey);
      if (!recommendation) return [];
      return [
        {
          round,
          fieldKey,
          sender: "assistant" as const,
          text: "__suggested_option__",
          recommendation: { value: recommendation.value, explanation: recommendation.reason },
          createdAt: now,
        },
        {
          round,
          fieldKey,
          sender: "customer" as const,
          text: "__recommendation_declined__",
          confirmed: true,
          provenance: "customer_entered" as const,
          recommendationOutcome: "rejected" as const,
          createdAt: now,
        },
      ];
    });
  return [
    ...(previous.clarificationHistory ?? []),
    ...additions,
    ...rejectedMessages,
    ...noteMessages,
  ].slice(-84);
}

async function parseAnalyzeRequest(request: Request) {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return { error: jsonError("Invalid request body.", 400) } as const;
  }
  const raw = await readJsonBody(request, MAX_ANALYZE_BODY_BYTES);
  if (!("body" in raw)) return raw;
  const parsed = requirementAnalysisRequestSchema.safeParse(raw.body);
  if (!parsed.success || parsed.data.mode !== "start") {
    return { error: jsonError("Check the requirement fields and available options.", 400) } as const;
  }
  return { request: parsed.data } as const;
}

async function readJsonBody(request: Request, maxBytes: number) {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { error: jsonError("Request is too large.", 413) } as const;
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    return { error: jsonError("Request is too large.", 413) } as const;
  }
  try {
    return { body: JSON.parse(raw) as unknown } as const;
  } catch {
    return { error: jsonError("Invalid request body.", 400) } as const;
  }
}

export async function handleAnalyzePost(request: Request) {
  const user = await GetDBUser();
  if (!user) return jsonError("Unauthorized", 401);
  if (user.role !== "CUSTOMER") return jsonError("Forbidden", 403);
  if (!sameOrigin(request)) return jsonError("Forbidden", 403);
  const limited = rateLimitedResponse(user.id);
  if (limited) return limited;

  let parsed: Awaited<ReturnType<typeof parseAnalyzeRequest>>;
  try {
    parsed = await parseAnalyzeRequest(request);
  } catch (error) {
    return errorResponse(error, request, user.id);
  }
  if ("error" in parsed) return parsed.error;

  try {
    const requestedInput = parsed.request.input;
    let savedSnapshot: z.infer<typeof orderDraftSnapshotSchema> | undefined;
    if (parsed.request.orderDraftId) {
      const draft = await getActiveOrderDraft(parsed.request.orderDraftId, user.id);
      if (!draft) return jsonError("Order draft not found.", 404);
      savedSnapshot = orderDraftSnapshotSchema.parse(draft.currentSnapshot);
      const analyzableKeys = savedSnapshot.form.designs
        .filter((design) => validateDesignFileSelection({
          name: design.name || design.key.split("/").pop() || "design",
          type: design.type,
          size: design.size ?? 1,
        }).success)
        .map((design) => design.key)
        .sort();
      const submittedKeys = [...(requestedInput.designKeys ?? [])].sort();
      if (
        savedSnapshot.form.requirements !== requestedInput.additionalNotes ||
        JSON.stringify(analyzableKeys) !== JSON.stringify(submittedKeys) ||
        (requestedInput.serviceKey
          ? savedSnapshot.form.service !== getPrintingServiceConfig(requestedInput.serviceKey)?.label
          : savedSnapshot.form.service !== "" || Object.keys(requestedInput.values).length > 0)
      ) {
        return jsonError("The saved draft changed. Refresh and analyze it again.", 409);
      }
      const orderFieldMap: Record<string, unknown> = {
        product: savedSnapshot.form.product,
        quantity: Number(savedSnapshot.form.quantity),
        quantityUnit: savedSnapshot.form.quantityUnit,
        paperType: savedSnapshot.form.paperType,
        paperBrand: savedSnapshot.form.paperBrand,
        size: savedSnapshot.form.size,
        width: savedSnapshot.form.customWidth,
        height: savedSnapshot.form.customHeight,
        sizeUnit: savedSnapshot.form.sizeUnit,
        gsm: savedSnapshot.form.gsm,
        colorMode: savedSnapshot.form.colorMode,
        colorCount: savedSnapshot.form.colorCount == null ? undefined : String(savedSnapshot.form.colorCount),
        sides: savedSnapshot.form.sides,
        pageCount: savedSnapshot.form.pageCount,
        country: savedSnapshot.form.country,
        city: savedSnapshot.form.city,
        extraServices: savedSnapshot.form.finishingOptions,
      };
      const fieldsMatch = Object.entries(requestedInput.values).every(([key, value]) =>
        JSON.stringify(orderFieldMap[key]) === JSON.stringify(value),
      );
      if (!fieldsMatch) return jsonError("The saved draft changed. Refresh and analyze it again.", 409);
    }
    const serviceKey = requestedInput.serviceKey || (await identifyPrintingServiceFromDescription({
      description: requestedInput.additionalNotes,
      locale: requestedInput.locale,
    })).key;
    const input = requirementAnalysisInputSchema.parse({ ...requestedInput, serviceKey });
    if (savedSnapshot && savedSnapshot.form.service !== "" &&
      savedSnapshot.form.service !== getPrintingServiceConfig(input.serviceKey)?.label) {
      return jsonError("The saved draft changed. Refresh and analyze it again.", 409);
    }
    const designFiles = await loadDesignFileInputs(
      input.designKeys ?? [],
      user.id,
      savedSnapshot?.form.designs,
    );
    const knowledgeContext = await getCurrentServiceKnowledge(
      input.serviceKey,
      String(input.values.country ?? "").trim().slice(0, 120) || undefined,
    );
    const serviceKnowledge = knowledgeContext?.knowledge;
    const analyzed = await analyzePrintingRequirement(input, designFiles.files, {
      serviceKnowledge,
    });
    const analyzedWithPlan = await withProductionPlan({
      submission: input,
      analyzed: {
        ...analyzed,
        serviceKnowledgeSnapshot: serviceKnowledgeSnapshot(knowledgeContext),
      },
      serviceKnowledge,
      previousPlanVersion: 0,
    });
    const status = getRequirementAnalysisStatus(analyzedWithPlan, 0);
    const result = requirementAnalysisResultSchema.parse({
      ...analyzedWithPlan,
      adminReviewRequired: Boolean(analyzedWithPlan.adminReviewRequired) || status === "NEEDS_REVIEW",
      analysisHistory: appendAnalysisVersion({
        history: [],
        submission: input,
        result: analyzedWithPlan,
        status,
        clarificationRound: 0,
      }),
    });
    const saved = await createRequirementAnalysis({
      userId: user.id,
      orderDraftId: parsed.request.orderDraftId,
      submission: input,
      result,
      status,
      designFileKey: designFiles.firstKey,
    });
    return NextResponse.json(responseFor({
      result,
      analysisId: saved.id,
      clarificationRound: 0,
      status,
      currentSubmission: input,
    }), { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, request, user.id);
  }
}

export async function handleClarifyPost(request: Request) {
  const user = await GetDBUser();
  if (!user) return jsonError("Unauthorized", 401);
  if (user.role !== "CUSTOMER") return jsonError("Forbidden", 403);
  if (!sameOrigin(request)) return jsonError("Forbidden", 403);
  const limited = rateLimitedResponse(user.id);
  if (limited) return limited;

  let raw: Awaited<ReturnType<typeof readJsonBody>>;
  try {
    raw = await readJsonBody(request, MAX_CLARIFY_BODY_BYTES);
  } catch (error) {
    return errorResponse(error, request, user.id);
  }
  if ("error" in raw) return raw.error;
  const parsed = requirementAnalysisRequestSchema.safeParse(raw.body);
  if (!parsed.success || parsed.data.mode !== "clarify") {
    return jsonError("Check the clarification fields and available options.", 400);
  }
  const patch = parsed.data.patch;
  if (
    Object.keys(patch.values).length === 0 &&
    Object.keys(patch.extraServiceOptions).length === 0 &&
    patch.additionalNotes === undefined &&
    patch.rejectedRecommendationKeys.length === 0
  ) {
    return jsonError("Provide an answer before continuing.", 400);
  }

  let existing: Awaited<ReturnType<typeof getOwnedRequirementAnalysis>>;
  try {
    existing = await getOwnedRequirementAnalysis(parsed.data.analysisId, user.id);
  } catch (error) {
    return errorResponse(error, request, user.id);
  }
  if (!existing) return jsonError("Requirement analysis not found.", 404);
  if (existing.status !== "NEEDS_CLARIFICATION" || existing.clarificationRound >= MAX_CLARIFICATION_ROUNDS) {
    return jsonError("This requirement is no longer accepting clarification answers.", 409);
  }

  try {
    const current = requirementAnalysisInputSchema.parse(existing.currentSubmission);
    const previous = requirementAnalysisResultSchema.parse(existing.analysisResult);
    const priorHistory = previous.analysisHistory.length > 0
      ? previous.analysisHistory
      : appendAnalysisVersion({
          history: [],
          submission: current,
          result: previous,
          status: existing.status,
          clarificationRound: existing.clarificationRound,
        });
    if (!validateClarificationPatch(current, previous, patch)) {
      return jsonError("Confirm any change to an existing answer and update only a requested detail.", 400);
    }
    const nextNotes = buildClarificationNotes(current.additionalNotes, patch, previous);
    if (nextNotes.length > 5000) {
      return jsonError("The additional requirements are too long. Shorten the answer and try again.", 400);
    }
    const serviceConfig = getPrintingServiceConfig(current.serviceKey);
    if (!serviceConfig) return jsonError("Choose an available printing service.", 400);
    const next = mergeClarificationPatch(current, patch, {
      ...previous,
      configuredFieldKeys: [...serviceConfig.fields, ...serviceConfig.extraFields].map((field) => field.key),
    });
    const answeredFieldKeys = [...new Set([
      ...(previous.clarificationHistory ?? [])
        .filter((message) => message.sender === "customer")
        .map((message) => message.fieldKey),
      ...getAnsweredFieldKeys(patch),
    ])];
    const linkedDraft = existing.orderDraftId
      ? await getActiveOrderDraft(existing.orderDraftId, user.id)
      : null;
    if (existing.orderDraftId && !linkedDraft) return jsonError("Order draft not found.", 404);
    const metadataHints = linkedDraft
      ? orderDraftSnapshotSchema.parse(linkedDraft.currentSnapshot).form.designs
      : [];
    const designFiles = await loadDesignFileInputs(next.designKeys ?? [], user.id, metadataHints);
    const knowledgeContext = await getCurrentServiceKnowledge(
      current.serviceKey,
      String(next.values.country ?? "").trim().slice(0, 120) || undefined,
    );
    const serviceKnowledge = knowledgeContext?.knowledge;
    const analyzed = await analyzePrintingRequirement(next, designFiles.files, {
      previousQuestions: previous.clarificationQuestions,
      answeredFieldKeys: [...new Set([...answeredFieldKeys, ...patch.rejectedRecommendationKeys])],
      confirmedFieldKeys: patch.confirmedFieldKeys,
      serviceKnowledge,
    });
    const analyzedWithPlan = await withProductionPlan({
      submission: next,
      analyzed: {
        ...analyzed,
        serviceKnowledgeSnapshot: serviceKnowledgeSnapshot(knowledgeContext),
      },
      serviceKnowledge,
      previousPlanVersion: previous.productionPlan?.planVersion ?? 0,
    });
    const clarificationRound = existing.clarificationRound + 1;
    const status = getRequirementAnalysisStatus(analyzedWithPlan, clarificationRound);
    const clarificationHistory = appendClarificationHistory(
      previous,
      patch,
      clarificationRound,
    );
    const versionResult = {
      ...analyzedWithPlan,
      fieldProvenance: {
        ...analyzedWithPlan.fieldProvenance,
        ...Object.fromEntries(
          patch.confirmedFieldKeys.map((fieldKey) => [fieldKey, "customer_confirmed" as const]),
        ),
      },
      adminReviewRequired: Boolean(analyzedWithPlan.adminReviewRequired) || status === "NEEDS_REVIEW",
      clarificationHistory,
    };
    const nextResult = requirementAnalysisResultSchema.parse({
      ...versionResult,
      analysisHistory: appendAnalysisVersion({
        history: priorHistory,
        submission: next,
        result: versionResult,
        status,
        clarificationRound,
      }),
    });
    const saved = await saveClarificationRound({
      analysisId: existing.id,
      userId: user.id,
      expectedRound: existing.clarificationRound,
      currentSubmission: next,
      result: nextResult,
      status,
    });
    if (!saved) return jsonError("This requirement changed. Refresh and try again.", 409);
    if (existing.orderDraftId) {
      const draftSynced = await syncOrderDraftClarification({
        id: existing.orderDraftId,
        userId: user.id,
        submission: next,
      });
      if (!draftSynced) return jsonError("Order draft not found.", 404);
    }
    return NextResponse.json(responseFor({
      result: nextResult,
      analysisId: existing.id,
      clarificationRound,
      status,
      currentSubmission: next,
    }), { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, request, user.id);
  }
}

export async function handleAnalysisGet(request: Request, context: RequestContext) {
  const user = await GetDBUser();
  if (!user) return jsonError("Unauthorized", 401);
  const limited = rateLimitedResponse(user.id);
  if (limited) return limited;
  const { id } = await context.params;
  const parsedId = analysisIdSchema.safeParse(id);
  if (!parsedId.success) return jsonError("Requirement analysis not found.", 404);

  const staff = user.role === "EMPLOYEE" || user.role === "ADMIN";
  if (user.role !== "CUSTOMER" && !staff) return jsonError("Forbidden", 403);
  try {
    const record = await getOwnedRequirementAnalysis(parsedId.data, staff ? undefined : user.id);
    if (!record) return jsonError("Requirement analysis not found.", 404);
    return NextResponse.json(responseFor({
      result: requirementAnalysisResultSchema.parse(record.analysisResult),
      analysisId: record.id,
      clarificationRound: record.clarificationRound,
      status: record.status,
      currentSubmission: requirementAnalysisInputSchema.parse(record.currentSubmission),
    }), { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, request, user.id);
  }
}
