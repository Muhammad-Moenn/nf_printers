import { NextResponse } from "next/server";
import { z } from "zod";

import {
  requirementAnalysisInputSchema,
  requirementAnalysisResultSchema,
  validateRequirementValues,
} from "@/lib/ai/requirements/schema";
import { getPrintingServiceConfig } from "@/lib/printing/requirement-config";
import { calculatePriceFromRequirementAnalysis } from "@/lib/pricing/pricing-engine";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const MAX_BODY_BYTES = 64 * 1024;
const RATE_LIMIT = { limit: 8, windowMs: 10 * 60 * 1000 };
const NO_STORE = { "Cache-Control": "no-store" };

const publicQuoteRequestSchema = z
  .object({
    serviceKey: z.string().trim().min(1).max(120),
    values: z.record(z.string(), z.unknown()).default({}),
    additionalNotes: z.string().trim().max(5000).default(""),
    customFieldKeys: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
    locale: z.enum(["en", "ur"]).default("en"),
  })
  .strict();

function error(message: string, status: number) {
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

export async function POST(request: Request) {
  if (!sameOrigin(request)) return error("Invalid request.", 403);
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return error("Invalid request body.", 400);
  }

  const ip = getClientIp(request);
  const limit = rateLimit(`quote-estimate:ip:${ip}`, RATE_LIMIT);
  if (!limit.success) {
    return NextResponse.json(
      {
        error: "Please wait before requesting another estimate.",
        retryAfterSeconds: limit.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
      return error("Request is too large.", 413);
    }
    body = JSON.parse(raw);
  } catch {
    return error("Invalid request body.", 400);
  }

  const parsed = publicQuoteRequestSchema.safeParse(body);
  if (!parsed.success) return error("Invalid quote request.", 400);

  const config = getPrintingServiceConfig(parsed.data.serviceKey);
  if (!config) return error("Select a valid service.", 400);

  if (Object.keys(parsed.data.values).length > 30) {
    return error("Too many quote fields were provided.", 400);
  }
  if (new Set(parsed.data.customFieldKeys).size !== parsed.data.customFieldKeys.length) {
    return error("Invalid quote request.", 400);
  }

  const values = validateRequirementValues(
    parsed.data.values,
    config,
    parsed.data.customFieldKeys,
  );
  if (!values.success) return error("Please check the quote fields and try again.", 400);
  if (values.data.missingFields.length > 0) {
    return NextResponse.json(
      {
        error: "Please complete the required fields.",
        fields: values.data.missingFields,
      },
      { status: 400, headers: NO_STORE },
    );
  }

  const fieldKeys = Object.keys(values.data.values);
  const analysisResult = requirementAnalysisResultSchema.parse({
    service: { key: config.key, label: config.label },
    normalizedValues: values.data.values,
    fieldSources: Object.fromEntries(fieldKeys.map((key) => [key, "customer" as const])),
    fieldStatuses: Object.fromEntries(
      fieldKeys.map((key) => [key, "customer_confirmed" as const]),
    ),
    fieldProvenance: Object.fromEntries(
      fieldKeys.map((key) => [key, "customer_entered" as const]),
    ),
    assumptions: [],
    extraServiceOptions: {},
    additionalNotes: parsed.data.additionalNotes,
    designFile: null,
    designFiles: [],
    designDetectedFields: [],
    dynamicRequirements: [],
    hasDesignFile: false,
    missingFields: [],
    findings: [],
    clarificationQuestions: [],
    summary: "Customer completed the public quote form.",
    readyForNextPhase: true,
    requirementsComplete: true,
    pricingReady: true,
    adminReviewRequired: false,
  });
  const submission = requirementAnalysisInputSchema.parse({
    serviceKey: config.key,
    values: values.data.values,
    extraServiceOptions: {},
    additionalNotes: parsed.data.additionalNotes,
    customFieldKeys: parsed.data.customFieldKeys,
    locale: parsed.data.locale,
  });

  const startedAt = Date.now();
  try {
    const result = await calculatePriceFromRequirementAnalysis({
      analysisId: "public-quote",
      submission,
      analysisResult,
    });
    console.info("Public quote estimate completed.", {
      serviceKey: config.key,
      clientIp: ip,
      status: result.status,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "";
    if (message.includes("not ready") || message.includes("required for pricing")) {
      return error("Complete the required fields before estimating.", 400);
    }
    console.error("Public quote estimate failed.", {
      serviceKey: config.key,
      clientIp: ip,
      durationMs: Date.now() - startedAt,
      errorName: cause instanceof Error ? cause.name : "UnknownError",
    });
    return error("Unable to calculate the estimate right now.", 502);
  }
}
