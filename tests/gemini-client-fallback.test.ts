import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generateContent: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@google/genai", () => ({
  GoogleGenAI: vi.fn().mockImplementation(() => ({
    models: { generateContent: mocks.generateContent },
  })),
}));

import { generateGeminiContentOnce, geminiModelCandidates } from "@/lib/ai/gemini/client";

const primary = "unit-test-model";
const fallback = "gemini-3.5-flash-lite";
const lastResortFallback = "gemini-3.1-flash-lite";

function providerError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

describe("Gemini model fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses the configured primary model first", async () => {
    expect(geminiModelCandidates()[0]).toBe(primary);
    mocks.generateContent.mockResolvedValue({ text: "ok" });
    await expect(generateGeminiContentOnce({ contents: "hi" })).resolves.toEqual({ text: "ok" });
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
    expect(mocks.generateContent.mock.calls[0][0]).toMatchObject({ model: primary });
  });

  it("falls back to the alternate model when the primary is unavailable", async () => {
    mocks.generateContent
      .mockRejectedValueOnce(providerError(503, "This model is currently experiencing high demand."))
      .mockResolvedValueOnce({ text: "fallback ok" });
    await expect(generateGeminiContentOnce({ contents: "hi" })).resolves.toEqual({ text: "fallback ok" });
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
    expect(mocks.generateContent.mock.calls[1][0]).toMatchObject({ model: fallback });
  });

  it("tries an alternate model when the primary is rate limited", async () => {
    mocks.generateContent
      .mockRejectedValueOnce(providerError(429, "The model is rate limited."))
      .mockResolvedValueOnce({ text: "fallback ok" });
    await expect(generateGeminiContentOnce({ contents: "hi" })).resolves.toEqual({ text: "fallback ok" });
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
    expect(mocks.generateContent.mock.calls[1][0]).toMatchObject({ model: fallback });
  });

  it("tries the second fallback when both earlier models are temporarily unavailable", async () => {
    expect(geminiModelCandidates()).toContain(lastResortFallback);
    mocks.generateContent
      .mockRejectedValueOnce(providerError(503, "Model is currently experiencing high demand."))
      .mockRejectedValueOnce(providerError(503, "Model is currently experiencing high demand."))
      .mockResolvedValueOnce({ text: "last fallback ok" });
    await expect(generateGeminiContentOnce({ contents: "hi" })).resolves.toEqual({ text: "last fallback ok" });
    expect(mocks.generateContent).toHaveBeenCalledTimes(3);
    expect(mocks.generateContent.mock.calls[2][0]).toMatchObject({ model: lastResortFallback });
  });

  it("falls back when a model truncates structured output", async () => {
    mocks.generateContent
      .mockResolvedValueOnce({
        candidates: [{ finishReason: "MAX_TOKENS" }],
        text: '{"normalizedValues":[{"fieldKey":"pa',
      })
      .mockResolvedValueOnce({ text: '{"ok":true}' });
    await expect(generateGeminiContentOnce({ contents: "hi" })).resolves.toEqual({ text: '{"ok":true}' });
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
    expect(mocks.generateContent.mock.calls[1][0]).toMatchObject({ model: fallback });
  });

  it("falls back when a model returns malformed JSON", async () => {
    mocks.generateContent
      .mockRejectedValueOnce(new SyntaxError("Unterminated string in JSON"))
      .mockResolvedValueOnce({ text: '{"ok":true}' });
    await expect(generateGeminiContentOnce({ contents: "hi" })).resolves.toEqual({ text: '{"ok":true}' });
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
    expect(mocks.generateContent.mock.calls[1][0]).toMatchObject({ model: fallback });
  });

  it("does not fall back for non-provider failures", async () => {
    mocks.generateContent.mockRejectedValue(providerError(400, "safety block"));
    await expect(generateGeminiContentOnce({ contents: "hi" })).rejects.toMatchObject({ kind: "safety" });
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });
});
