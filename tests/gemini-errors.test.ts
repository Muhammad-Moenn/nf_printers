import { describe, expect, it } from "vitest";

import { classifyGeminiError, isRetryableGeminiError } from "@/lib/ai/gemini/errors";

describe("Gemini provider error handling", () => {
  it("surfaces temporary upstream outages as retryable 503 errors", () => {
    const upstreamError = Object.assign(new Error("Service unavailable"), { status: 503 });
    const error = classifyGeminiError(upstreamError);

    expect(error.kind).toBe("provider");
    expect(error.upstreamStatus).toBe(503);
    expect(error.status).toBe(503);
    expect(error.safeMessage).toContain("temporarily unavailable");
    expect(isRetryableGeminiError(error)).toBe(true);
  });

  it("does not expose provider details for a permanent request error", () => {
    const upstreamError = Object.assign(new Error("Invalid request payload"), { status: 400 });
    const error = classifyGeminiError(upstreamError);

    expect(error.status).toBe(502);
    expect(error.upstreamStatus).toBe(400);
    expect(isRetryableGeminiError(error)).toBe(false);
  });
});
