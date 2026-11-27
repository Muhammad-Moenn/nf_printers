import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateGeminiContent: vi.fn(),
  create: vi.fn(),
  findFirst: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/gemini/client", () => ({ generateGeminiContent: mocks.generateGeminiContent }));
vi.mock("@/lib/data/market-rates", () => ({ saveExternalMarketRates: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    serviceKnowledgeVersion: { findFirst: mocks.findFirst },
    $transaction: mocks.transaction,
  },
}));

import { researchServiceKnowledge } from "@/lib/ai/requirements/service-knowledge-service";
import { keepGroundedKnowledge, serviceKnowledgeSchema } from "@/lib/ai/requirements/service-knowledge-schema";

const sourceUrl = "https://industry.example/printing-process";
const knowledgeFixture = {
  overview: "The service uses a sequence of prepress, print, and finishing stages.",
  overviewSourceUrls: [sourceUrl],
  productVariants: [{ text: "Jobs vary by format and finishing requirements.", sourceUrls: [sourceUrl] }],
  productionStages: [{ key: "prepress", name: "Prepress", description: "Prepare customer artwork for production.", requirement: "required", condition: "For all print jobs.", dependencies: [], equipment: [], sourceUrls: [sourceUrl] }],
  materials: [{ key: "stock", name: "Print stock", role: "Substrate for the printed product.", requirement: "required", condition: "Select to match use and finish.", specifications: [], dependencies: [], units: ["sheet"], sourceUrls: [sourceUrl] }],
  equipment: [],
  designAndPrepress: [{ text: "Artwork should be checked for dimensions and output readiness.", sourceUrls: [sourceUrl] }],
  wasteAndQuality: [],
  packagingAndDelivery: [],
  laborAndMachineCostDrivers: [{ text: "Setup and run time affect production effort.", sourceUrls: [sourceUrl] }],
  costComponents: [{ key: "print-run", name: "Print run", basis: "Quantity and print coverage.", requirement: "required", condition: "All jobs.", units: ["copy", "sheet"], dependencies: [], sourceUrls: [sourceUrl] }],
  rateCandidates: [],
};

describe("service knowledge research", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findFirst.mockResolvedValue(null);
    mocks.create.mockImplementation(async ({ data }) => ({
      id: "knowledge-version-1",
      ...data,
      researchedAt: new Date("2026-11-23T00:00:00.000Z"),
      createdAt: new Date("2026-11-23T00:00:00.000Z"),
      updatedAt: new Date("2026-11-23T00:00:00.000Z"),
    }));
    mocks.transaction.mockImplementation((run) => run({ serviceKnowledgeVersion: { findFirst: mocks.findFirst, create: mocks.create } }));
    mocks.generateGeminiContent.mockResolvedValue({
      text: JSON.stringify(knowledgeFixture),
      candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: sourceUrl, title: "Printing industry reference" } }] } }],
    });
  });

  it.each([
    ["book-printing", "Book Printing"],
    ["poster-printing", "Poster Printing"],
    ["register-printing", "Register Printing"],
  ])("researches %s through the shared catalog-driven workflow", async (serviceKey, serviceName) => {
    const result = await researchServiceKnowledge({ serviceKey, createdById: "admin-user", force: true });
    const prompt = mocks.generateGeminiContent.mock.calls[0][0].contents as string;

    expect(prompt).toContain(serviceName);
    expect(prompt).toContain("Pakistan");
    expect(prompt).toContain("production stages and dependencies");
    expect(prompt).not.toContain("Book Printing requires");
    expect(result.serviceKey).toBe(serviceKey);
    expect(result.status).toBe("RESEARCHED");
    expect(result.knowledge.productionStages).toHaveLength(1);
    expect(result.knowledge.productionStages[0].sourceUrls).toEqual([sourceUrl]);
    expect(result.reused).toBe(false);
  });

  it("reuses a fresh version and skips another web research call", async () => {
    mocks.findFirst.mockResolvedValueOnce({
      id: "cached-knowledge",
      serviceKey: "book-printing",
      serviceName: "Book Printing",
      country: "Pakistan",
      version: 3,
      status: "RESEARCHED",
      knowledge: knowledgeFixture,
      researchedAt: new Date("2026-11-22T00:00:00.000Z"),
      expiresAt: new Date("2027-05-22T00:00:00.000Z"),
    });
    const result = await researchServiceKnowledge({ serviceKey: "book-printing", createdById: "customer-user" });

    expect(result.reused).toBe(true);
    expect(result.version).toBe(3);
    expect(mocks.generateGeminiContent).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("uses the latest validated cached version when live research is rate limited", async () => {
    const expiredVersion = {
      id: "expired-knowledge",
      serviceKey: "book-printing",
      serviceName: "Book Printing",
      country: "Pakistan",
      version: 2,
      status: "RESEARCHED",
      knowledge: knowledgeFixture,
      researchedAt: new Date("2025-01-01T00:00:00.000Z"),
      expiresAt: new Date("2025-06-30T00:00:00.000Z"),
    };
    mocks.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(expiredVersion);
    mocks.generateGeminiContent.mockRejectedValue(Object.assign(new Error("quota exceeded"), { status: 429 }));

    const result = await researchServiceKnowledge({ serviceKey: "book-printing", createdById: "customer-user" });

    expect(result).toMatchObject({
      id: "expired-knowledge",
      version: 2,
      freshness: "stale",
      fallbackUsed: true,
      reused: true,
    });
    expect(result.knowledge.productionStages).toHaveLength(1);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("does not continue analysis with empty knowledge when no cached version exists", async () => {
    mocks.generateGeminiContent.mockRejectedValue(Object.assign(new Error("quota exceeded"), { status: 429 }));

    await expect(researchServiceKnowledge({ serviceKey: "book-printing", createdById: "customer-user" }))
      .rejects.toMatchObject({ kind: "rate_limit", status: 429 });
    expect(mocks.findFirst).toHaveBeenCalledTimes(2);
  });

  it("drops production claims and rate candidates without a Gemini grounding citation", () => {
    const parsed = serviceKnowledgeSchema.parse({
      ...knowledgeFixture,
      productionStages: [
        ...knowledgeFixture.productionStages,
        { ...knowledgeFixture.productionStages[0], key: "unsupported", name: "Unsupported stage", sourceUrls: ["https://ungrounded.example/fact"] },
      ],
      rateCandidates: [{ category: "paper", item: "Paper", amount: 10, currency: "PKR", unit: "ream", confidence: "low", locationMatch: "country", locationNote: "Pakistan", sourceUrl: "https://ungrounded.example/rate", evidence: "Uncited price" }],
    });
    const result = keepGroundedKnowledge(parsed, new Set([sourceUrl]));

    expect(result.productionStages.map((stage) => stage.key)).toEqual(["prepress"]);
    expect(result.rateCandidates).toEqual([]);
  });
});
