import { apiFetch } from "@/lib/api/client";
import { apiEndpoints } from "@/lib/api/endpoints";

export type AdminServiceKnowledgeVersion = {
  id: string;
  serviceKey: string;
  serviceName: string;
  country: string;
  version: number;
  status: "RESEARCHED" | "VERIFIED" | "REJECTED";
  knowledge: Record<string, unknown>;
  researchedAt: string;
  expiresAt: string;
  reviewEvents: Array<{ decision: string; notes: string | null; reviewerId: string; createdAt: string }>;
};

export function getServiceKnowledge(page = 1, signal?: AbortSignal) {
  return apiFetch<{ items: AdminServiceKnowledgeVersion[]; page: number; pageSize: number; total: number }>(
    `${apiEndpoints.adminServiceKnowledge.list}?page=${page}`,
    { method: "GET", signal },
  );
}

export function researchServiceKnowledge(serviceKey: string, country = "Pakistan") {
  return apiFetch<AdminServiceKnowledgeVersion & { reused?: boolean }>(apiEndpoints.adminServiceKnowledge.list, {
    method: "POST",
    body: { serviceKey, country, force: true },
  });
}

export function reviewServiceKnowledge(id: string, decision: "VERIFY" | "REJECT" | "REQUEST_REFRESH", notes?: string) {
  return apiFetch<{ kind: "updated"; status: string }>(apiEndpoints.adminServiceKnowledge.item(id), {
    method: "PATCH",
    body: { decision, notes },
  });
}
