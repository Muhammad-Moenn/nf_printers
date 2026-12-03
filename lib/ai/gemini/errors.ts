export type GeminiFailureKind =
  | "configuration"
  | "timeout"
  | "rate_limit"
  | "safety"
  | "malformed_output"
  | "provider";

const safeMessages: Record<GeminiFailureKind, string> = {
  configuration: "AI requirement analysis is not configured.",
  timeout: "The analysis took too long. Please try again.",
  rate_limit: "The analysis service is busy. Please try again shortly.",
  safety: "The file or text could not be analyzed. Please review it and try again.",
  malformed_output: "The analysis could not be validated. Please try again.",
  provider: "Unable to analyze the requirement right now. Please try again.",
};

function isTransientProviderStatus(status: number | undefined) {
  return status !== undefined && (status === 408 || status === 500 || status === 502 || status === 503 || status === 504);
}

export class GeminiServiceError extends Error {
  readonly kind: GeminiFailureKind;
  readonly status: number;
  readonly upstreamStatus?: number;
  readonly safeMessage: string;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(kind: GeminiFailureKind, cause?: unknown, retryable?: boolean) {
    super(`Gemini request failed (${kind}).`, { cause });
    this.name = "GeminiServiceError";
    this.kind = kind;
    const upstreamStatus = errorDetails(cause).status;
    this.upstreamStatus = upstreamStatus;
    this.retryAfterMs =
      kind === "rate_limit" || (kind === "provider" && isTransientProviderStatus(upstreamStatus))
        ? retryDelayMs(cause) ?? (kind === "rate_limit" ? 5_000 : undefined)
        : undefined;
    this.status = kind === "configuration"
      ? 503
      : kind === "rate_limit"
        ? 429
        : kind === "provider" && isTransientProviderStatus(upstreamStatus)
          ? 503
          : 502;
    this.safeMessage = kind === "provider" && isTransientProviderStatus(upstreamStatus)
      ? "The AI service is temporarily unavailable. Please try again shortly."
      : safeMessages[kind];
    this.retryable =
      retryable ??
      (kind === "timeout" ||
        kind === "rate_limit" ||
        kind === "malformed_output" ||
        (kind === "provider" && isTransientProviderStatus(errorDetails(cause).status)));
  }
}

function errorDetails(error: unknown) {
  if (!error || typeof error !== "object") return { status: undefined, text: "" };
  const record = error as Record<string, unknown>;
  return {
    status:
      typeof record.status === "number"
        ? record.status
        : typeof record.code === "number"
          ? record.code
          : undefined,
    text: `${typeof record.name === "string" ? record.name : ""} ${typeof record.message === "string" ? record.message : ""}`.toLowerCase(),
  };
}

function retryDelayMs(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const record = error as Record<string, unknown>;
  if (typeof record.retryAfterMs === "number" && Number.isFinite(record.retryAfterMs) && record.retryAfterMs >= 0) {
    return Math.min(60_000, record.retryAfterMs);
  }
  if (typeof record.retryAfter === "number" && Number.isFinite(record.retryAfter) && record.retryAfter >= 0) {
    return Math.min(60_000, record.retryAfter * 1_000);
  }
  const text = `${typeof record.message === "string" ? record.message : ""} ${typeof record.details === "string" ? record.details : ""}`;
  const match = text.match(/"?retryDelay"?\s*[:=]\s*"?(\d+(?:\.\d+)?)s/i)
    ?? text.match(/retry after (\d+(?:\.\d+)?)/i);
  if (!match) return undefined;
  return Math.min(60_000, Math.ceil(Number(match[1]) * 1_000));
}

export function classifyGeminiError(error: unknown): GeminiServiceError {
  if (error instanceof GeminiServiceError) return error;
  const { status, text } = errorDetails(error);
  if (/safety|block(ed|reason)?/.test(text)) {
    return new GeminiServiceError("safety", error);
  }
  if (status === 429 || /quota|resource exhausted|rate.?limit/.test(text)) {
    return new GeminiServiceError("rate_limit", error);
  }
  if (/timeout|timed out|etimedout|aborterror/.test(text)) {
    return new GeminiServiceError("timeout", error);
  }
  if (error instanceof SyntaxError || /zoderror|malformed|invalid json/.test(text)) {
    return new GeminiServiceError("malformed_output", error);
  }
  const transientProviderFailure =
    isTransientProviderStatus(status) ||
    /unavailable|high demand|overloaded|over capacity|try again later|internal error|server error|bad gateway|service unavailable|econnreset|econnrefused|enotfound|network error|fetch failed/.test(text);
  return new GeminiServiceError("provider", error, transientProviderFailure);
}

export function isRetryableGeminiError(error: GeminiServiceError) {
  return error.retryable;
}

export async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  delay: (milliseconds: number) => Promise<void> =
    (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  options: { retryTimeout?: boolean } = {},
) {
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const serviceError = classifyGeminiError(error);
      // A rate/quota limit will not clear within an inline backoff window, so
      // surface it immediately (with Retry-After) instead of hammering quota.
      const retryable = isRetryableGeminiError(serviceError) &&
        serviceError.kind !== "rate_limit" &&
        (serviceError.kind !== "timeout" || options.retryTimeout !== false);
      if (attempt === maxAttempts - 1 || !retryable) throw serviceError;
      const backoff = 500 * 2 ** attempt;
      const wait = Math.min(60_000, Math.max(backoff, serviceError.retryAfterMs ?? 0));
      await delay(wait);
    }
  }
  throw new Error("Unreachable Gemini retry state.");
}

export function isSafetyBlockedResponse(response: unknown) {
  if (!response || typeof response !== "object") return false;
  const record = response as Record<string, unknown>;
  const promptFeedback = record.promptFeedback;
  if (promptFeedback && typeof promptFeedback === "object") {
    const reason = (promptFeedback as Record<string, unknown>).blockReason;
    if (typeof reason === "string" && reason && reason !== "BLOCK_REASON_UNSPECIFIED") return true;
  }
  const candidates = record.candidates;
  return Array.isArray(candidates) && candidates.some((candidate) => {
    if (!candidate || typeof candidate !== "object") return false;
    return (candidate as Record<string, unknown>).finishReason === "SAFETY";
  });
}

export function toGeminiServiceError(error: unknown) {
  return classifyGeminiError(error);
}
