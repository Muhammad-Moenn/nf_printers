import { apiFetch } from "@/lib/api/client";
import { apiEndpoints } from "@/lib/api/endpoints";

export type AdminPricingFormula = {
  id: string;
  formulaKey: string;
  version: number;
  componentKey: string;
  componentLabel: string;
  description: string;
  calculationPattern: string;
  processCharacteristics: unknown;
  serviceKey: string | null;
  status: "VALIDATED" | "NEEDS_REVIEW" | "CORRECTION_REQUESTED" | "REJECTED" | "RETIRED";
  calculationMethod: string;
  formula: unknown;
  inputSchema: unknown;
  rateRequirements: unknown;
  outputCurrency: string | null;
  outputUnit: string;
  assumptions: unknown;
  assumptionSources: unknown;
  steps: unknown;
  testCases: unknown;
  validationResults: unknown;
  sources: unknown;
  applicability: unknown;
  createdAt: string;
  reviewEvents: Array<{ decision: string; notes: string | null; createdAt: string; reviewer: { firstName: string | null; lastName: string | null } }>;
};

export type AdminPricingFormulaPage = { items: AdminPricingFormula[]; page: number; pageSize: number; total: number };

export function getAdminPricingFormulas(page: number, status?: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ page: String(page) });
  if (status) query.set("status", status);
  return apiFetch<AdminPricingFormulaPage>(`${apiEndpoints.adminPricingFormulas.list}?${query}`, { method: "GET", signal });
}

export function reviewAdminPricingFormula(id: string, decision: "APPROVE" | "REJECT" | "RETIRE" | "REQUEST_CORRECTIONS", notes?: string) {
  return apiFetch<{ success: true; status: string }>(apiEndpoints.adminPricingFormulas.item(id), {
    method: "PATCH", body: { decision, ...(notes ? { notes } : {}) },
  });
}

export function updateAdminPricingFormulaVersion(id: string, definition: unknown) {
  return apiFetch<{ success: true; status: string; version: number }>(apiEndpoints.adminPricingFormulas.item(id), {
    method: "PATCH", body: { decision: "EDIT", definition },
  });
}
