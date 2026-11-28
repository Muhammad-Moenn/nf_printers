import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDbUser: vi.fn(),
  calculate: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock("@/app/actions/user_action", () => ({ GetDBUser: mocks.getDbUser }));
vi.mock("@/lib/pricing/pricing-engine", () => ({ calculateRequirementPrice: mocks.calculate }));
vi.mock("@/lib/rate-limit", () => ({
  getClientIp: () => "127.0.0.1",
  rateLimit: mocks.rateLimit,
}));

import { POST } from "@/app/api/pricing/estimate/route";
import { pricingSignature } from "@/lib/query/hooks/use-pricing";

function request(analysisId = "analysis-a", init?: { origin?: string | null; contentType?: string | null; body?: string }) {
  const headers = new Headers({ host: "printers.example" });
  if (init?.origin !== null) headers.set("origin", init?.origin ?? "https://printers.example");
  if (init?.contentType !== null) headers.set("content-type", init?.contentType ?? "application/json");
  return new Request("https://printers.example/api/pricing/estimate", {
    method: "POST",
    headers,
    body: init?.body ?? JSON.stringify({ analysisId }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDbUser.mockResolvedValue({ id: "customer-a", role: "CUSTOMER" });
  mocks.rateLimit.mockReturnValue({ success: true, retryAfterSeconds: 0 });
  mocks.calculate.mockResolvedValue({ status: "CALCULATED", unresolved: [] });
});

describe("validated pricing estimate route", () => {
  it("uses only the analysis ID as its query signature", () => {
    expect(pricingSignature({ analysisId: "analysis-a", quantity: 10 })).toBe("analysis-a");
    expect(pricingSignature({ analysisId: "analysis-a", quantity: 500 })).toBe("analysis-a");
    expect(pricingSignature({ analysisId: "analysis-b", quantity: 10 })).not.toBe("analysis-a");
  });

  it("limits valid estimate retries per user and analysis", async () => {
    const response = await POST(request("analysis-a"));

    expect(response.status).toBe(200);
    expect(mocks.rateLimit).toHaveBeenNthCalledWith(
      1,
      "pricing-estimate:analysis:customer-a:analysis-a",
      { limit: 5, windowMs: 10 * 60 * 1000 },
    );
    expect(mocks.rateLimit).toHaveBeenNthCalledWith(
      2,
      "pricing-estimate:user:customer-a",
      { limit: 20, windowMs: 10 * 60 * 1000 },
    );
    expect(mocks.calculate).toHaveBeenCalledWith({ analysisId: "analysis-a", userId: "customer-a" });
  });

  it("rejects cross-origin, unauthenticated, non-JSON, oversized, and malformed requests", async () => {
    const crossOrigin = await POST(request("analysis-a", { origin: "https://evil.example" }));
    expect(crossOrigin.status).toBe(403);
    expect(mocks.getDbUser).not.toHaveBeenCalled();

    mocks.getDbUser.mockResolvedValueOnce(null);
    const unauthenticated = await POST(request("analysis-a"));
    expect(unauthenticated.status).toBe(401);

    const nonJson = await POST(request("analysis-a", { contentType: "text/plain" }));
    expect(nonJson.status).toBe(400);

    const oversized = await POST(request("analysis-a", { body: JSON.stringify({ analysisId: "a".repeat(5_000) }) }));
    expect(oversized.status).toBe(413);

    const malformed = await POST(request("analysis-a", { body: "{" }));
    expect(malformed.status).toBe(400);

    const invalid = await POST(request("analysis-a", { body: JSON.stringify({ analysisId: "", extra: true }) }));
    expect(invalid.status).toBe(400);
    expect(mocks.calculate).not.toHaveBeenCalled();
  });

  it("maps ownership, stale-analysis, and readiness failures to safe statuses", async () => {
    mocks.calculate.mockRejectedValueOnce(new Error("Analysis not found."));
    const missing = await POST(request("analysis-a"));
    expect(missing.status).toBe(404);

    mocks.calculate.mockRejectedValueOnce(new Error("Run the analysis again."));
    const stale = await POST(request("analysis-a"));
    expect(stale.status).toBe(409);

    mocks.calculate.mockRejectedValueOnce(new Error("Requirements are not ready for pricing."));
    const notReady = await POST(request("analysis-a"));
    expect(notReady.status).toBe(409);

    mocks.calculate.mockRejectedValueOnce(new Error("database unavailable"));
    const failed = await POST(request("analysis-a"));
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error: "Unable to calculate the validated estimate right now." });
  });

  it("returns the retry delay as client-readable JSON when limited", async () => {
    mocks.rateLimit.mockReturnValue({ success: false, retryAfterSeconds: 240 });

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("240");
    expect(await response.json()).toMatchObject({ retryAfterSeconds: 240 });
    expect(mocks.rateLimit).toHaveBeenCalledOnce();
    expect(mocks.calculate).not.toHaveBeenCalled();
  });
});
