import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDbUser: vi.fn(),
  saveDraft: vi.fn(),
  getDraft: vi.fn(),
  deleteDraft: vi.fn(),
  listDrafts: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/app/actions/user_action", () => ({ GetDBUser: mocks.getDbUser }));
vi.mock("@/lib/data/order-drafts", () => ({
  saveOrderDraft: mocks.saveDraft,
  getActiveOrderDraft: mocks.getDraft,
  cancelOrderDraft: mocks.deleteDraft,
  listActiveOrderDrafts: mocks.listDrafts,
}));

import {
  handleDraftDelete,
  handleDraftGet,
  handleDraftSavePost,
} from "@/lib/ai/requirements/draft-handlers";

const snapshot = {
  form: {
    service: "Document Printing",
    product: "Document Printing",
    quantity: "100",
    quantityUnit: null,
    paperType: "",
    paperBrand: null,
    size: "",
    customWidth: null,
    customHeight: null,
    sizeUnit: null,
    gsm: "",
    colorMode: "",
    colorCount: null,
    sides: "",
    pageCount: null,
    country: null,
    city: null,
    designs: [],
    finishingOptions: [],
    requirements: "A short run of event handouts.",
    deliveryDate: null,
    isReorder: false,
    specs: {},
  },
  customFields: {},
};

function request(url: string, init: RequestInit = {}) {
  return new Request(url, {
    ...init,
    headers: {
      origin: "https://printers.example",
      host: "printers.example",
      ...(init.headers ?? {}),
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDbUser.mockResolvedValue({ id: "customer-a", role: "CUSTOMER" });
});

describe("persisted New Order drafts", () => {
  it.each([
    { user: null, status: 401 },
    { user: { id: "employee-a", role: "EMPLOYEE" }, status: 403 },
  ])("rejects unauthenticated or non-customer draft writes with $status", async ({ user, status }) => {
    mocks.getDbUser.mockResolvedValue(user);
    const response = await handleDraftSavePost(request("https://printers.example/api/ai/drafts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ snapshot }),
    }));
    expect(response?.status).toBe(status);
    expect(mocks.saveDraft).not.toHaveBeenCalled();
  });

  it("rejects cross-origin draft mutations and oversized request bodies", async () => {
    const crossOrigin = await handleDraftSavePost(request("https://printers.example/api/ai/drafts", {
      method: "POST",
      headers: { origin: "https://attacker.example", "content-type": "application/json" },
      body: JSON.stringify({ snapshot }),
    }));
    expect(crossOrigin?.status).toBe(403);

    const oversized = await handleDraftSavePost(request("https://printers.example/api/ai/drafts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "x".repeat(32 * 1024 + 1),
    }));
    expect(oversized?.status).toBe(413);
    expect(mocks.saveDraft).not.toHaveBeenCalled();
  });

  it("never updates a draft when owner-scoped persistence finds no matching draft", async () => {
    mocks.saveDraft.mockResolvedValue(null);
    const response = await handleDraftSavePost(request("https://printers.example/api/ai/drafts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "foreign-draft", snapshot }),
    }));
    expect(response?.status).toBe(404);
    expect(mocks.saveDraft).toHaveBeenCalledWith({ userId: "customer-a", snapshot, id: "foreign-draft" });
  });

  it("saves a validated draft against the authenticated customer", async () => {
    mocks.saveDraft.mockResolvedValue({
      id: "draft-1",
      updatedAt: new Date("2026-11-21T10:00:00.000Z"),
      analysisStale: true,
    });
    const response = await handleDraftSavePost(request("https://printers.example/api/ai/drafts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ snapshot }),
    }));

    if (!response) throw new Error("The draft save route should return a response.");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: "draft-1", analysisStale: true });
    expect(mocks.saveDraft).toHaveBeenCalledWith({
      userId: "customer-a",
      snapshot,
      id: undefined,
    });
  });

  it("restores only a draft owned by the authenticated customer", async () => {
    mocks.getDraft.mockResolvedValue({
      id: "draft-1",
      currentSnapshot: snapshot,
      updatedAt: new Date("2026-11-21T10:00:00.000Z"),
      analysisStale: true,
      analyses: [],
    });
    const response = await handleDraftGet(
      request("https://printers.example/api/ai/drafts/draft-1"),
      "draft-1",
    );
    if (!response) throw new Error("The draft restore route should return a response.");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: "draft-1", snapshot, analysis: null });
    expect(mocks.getDraft).toHaveBeenCalledWith("draft-1", "customer-a");

    mocks.getDraft.mockResolvedValue(null);
    const foreign = await handleDraftGet(
      request("https://printers.example/api/ai/drafts/foreign-draft"),
      "foreign-draft",
    );
    if (!foreign) throw new Error("The ownership check should return a response.");
    expect(foreign.status).toBe(404);
  });

  it("discards a draft only through the same-origin owner-scoped route", async () => {
    mocks.deleteDraft.mockResolvedValue(true);
    const response = await handleDraftDelete(
      request("https://printers.example/api/ai/drafts/draft-1", { method: "DELETE" }),
      "draft-1",
    );
    if (!response) throw new Error("The draft discard route should return a response.");
    expect(response.status).toBe(204);
    expect(mocks.deleteDraft).toHaveBeenCalledWith("draft-1", "customer-a");
  });
});
