import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  calculate: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock("@/lib/pricing/pricing-engine", () => ({
  calculatePriceFromRequirementAnalysis: mocks.calculate,
}));
vi.mock("@/lib/rate-limit", () => ({
  getClientIp: () => "127.0.0.1",
  rateLimit: mocks.rateLimit,
}));

import { POST } from "@/app/api/quote/estimate/route";

const validValues = {
  product: "Poster Printing",
  quantity: 100,
  size: "A3",
  paperType: "Art Paper (Gloss)",
  gsm: "170 GSM",
  colorMode: "Full Color",
  sides: "Single-sided",
};

const validBody = {
  serviceKey: "poster-printing",
  values: validValues,
  additionalNotes: "",
  customFieldKeys: [],
  locale: "en",
};

function request(
  body: unknown = validBody,
  init?: { origin?: string | null; contentType?: string | null; rawBody?: string },
) {
  const headers = new Headers({ host: "printers.example" });
  if (init?.origin !== null) headers.set("origin", init?.origin ?? "https://printers.example");
  if (init?.contentType !== null) {
    headers.set("content-type", init?.contentType ?? "application/json");
  }
  return new Request("https://printers.example/api/quote/estimate", {
    method: "POST",
    headers,
    body: init?.rawBody ?? JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.rateLimit.mockReturnValue({ success: true, retryAfterSeconds: 0 });
  mocks.calculate.mockResolvedValue({
    requirementsComplete: true,
    status: "CALCULATED",
    pricingReady: true,
    adminReviewRequired: false,
    amount: 15000,
    lowAmount: 12750,
    highAmount: 17250,
    uncertaintyPercent: 0.15,
    uncertaintyLevel: "medium",
    uncertaintyDrivers: [],
    currency: "PKR",
    confidence: "medium",
    analysisId: "public-quote",
    formulaVersion: "ai-itemized-estimate-v1",
    retryable: false,
    components: [],
    unresolved: [],
  });
});

describe("public quote estimate route", () => {
  it("prices a public quote through the shared pricing engine without user identity", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.rateLimit).toHaveBeenCalledWith("quote-estimate:ip:127.0.0.1", {
      limit: 8,
      windowMs: 10 * 60 * 1000,
    });
    expect(mocks.calculate).toHaveBeenCalledWith(
      expect.objectContaining({
        analysisId: "public-quote",
        submission: expect.objectContaining({
          serviceKey: "poster-printing",
          values: validValues,
        }),
        analysisResult: expect.objectContaining({
          service: { key: "poster-printing", label: "Poster Printing" },
          requirementsComplete: true,
          fieldSources: Object.fromEntries(
            Object.keys(validValues).map((key) => [key, "customer"]),
          ),
        }),
      }),
    );

    const payload = await response.json();
    expect(payload.amount).toBe(15000);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("rejects cross-origin, non-JSON, unknown-service, and incomplete requests", async () => {
    const crossOrigin = await POST(
      request(validBody, { origin: "https://evil.example" }),
    );
    expect(crossOrigin.status).toBe(403);

    const nonJson = await POST(
      request(validBody, { contentType: "text/plain" }),
    );
    expect(nonJson.status).toBe(400);

    const unknownService = await POST(
      request({ ...validBody, serviceKey: "not-a-service" }),
    );
    expect(unknownService.status).toBe(400);

    const incomplete = await POST(
      request({
        ...validBody,
        values: { ...validValues, size: undefined },
      }),
    );
    expect(incomplete.status).toBe(400);
    expect(await incomplete.json()).toMatchObject({ fields: ["size"] });
    expect(mocks.calculate).not.toHaveBeenCalled();
  });

  it("returns retry information when limited", async () => {
    mocks.rateLimit.mockReturnValue({ success: false, retryAfterSeconds: 180 });

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("180");
    expect(await response.json()).toMatchObject({
      retryAfterSeconds: 180,
    });
    expect(mocks.calculate).not.toHaveBeenCalled();
  });
});
