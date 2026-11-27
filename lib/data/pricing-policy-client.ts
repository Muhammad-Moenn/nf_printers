import { apiFetch } from "@/lib/api/client";
import { apiEndpoints } from "@/lib/api/endpoints";

export function getAdminPricingPolicy(signal?: AbortSignal) {
  return apiFetch<Record<string, unknown>>(apiEndpoints.adminPricingPolicy, { method: "GET", signal });
}

export function saveAdminPricingPolicy(policy: unknown) {
  return apiFetch<Record<string, unknown>>(apiEndpoints.adminPricingPolicy, { method: "PATCH", body: policy as Record<string, unknown> });
}
