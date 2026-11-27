import { apiFetch } from "@/lib/api/client";
import { apiEndpoints } from "@/lib/api/endpoints";
import type { OrderDraftSnapshot } from "@/app/schemas/order-draft";
import type { RequirementAnalysisResponse } from "@/lib/ai/requirements/schema";

export type OrderDraftListItem = {
  id: string;
  snapshot: OrderDraftSnapshot;
  updatedAt: string;
  analysisStale: boolean;
};

export type OrderDraftResponse = OrderDraftListItem & {
  analysis: RequirementAnalysisResponse | null;
};

export function listOrderDrafts(signal?: AbortSignal) {
  return apiFetch<{ drafts: OrderDraftListItem[] }>(apiEndpoints.ai.orderDrafts, {
    method: "GET",
    signal,
  });
}

export function getOrderDraft(id: string, signal?: AbortSignal) {
  return apiFetch<OrderDraftResponse>(apiEndpoints.ai.orderDraft(id), {
    method: "GET",
    signal,
  });
}

export function saveOrderDraft(id: string | undefined, snapshot: OrderDraftSnapshot) {
  return apiFetch<{ id: string; updatedAt: string; analysisStale: boolean }>(apiEndpoints.ai.orderDrafts, {
    method: "POST",
    body: { ...(id ? { id } : {}), snapshot },
  });
}

export function cancelOrderDraft(id: string) {
  return apiFetch<unknown>(apiEndpoints.ai.orderDraft(id), { method: "DELETE" });
}

export function submitOrderDraft(id: string) {
  return apiFetch<unknown>(apiEndpoints.ai.orderDraftSubmit(id), { method: "POST" });
}
