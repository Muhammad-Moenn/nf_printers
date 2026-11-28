"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { getAdminPricingFormulas, reviewAdminPricingFormula, updateAdminPricingFormulaVersion, type AdminPricingFormula } from "@/lib/data/pricing-formulas-client";
import { Textarea } from "@/components/ui/textarea";
import { getAdminPricingPolicy, saveAdminPricingPolicy } from "@/lib/data/pricing-policy-client";

export function AdminPricingFormulas() {
  const t = useTranslations("pricingFormulas");
  const [items, setItems] = useState<AdminPricingFormula[]>([]);
  const [status, setStatus] = useState("NEEDS_REVIEW");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [definitions, setDefinitions] = useState<Record<string, string>>({});
  const [success, setSuccess] = useState("");
  const [policyJson, setPolicyJson] = useState("");
  const [policyBusy, setPolicyBusy] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError("");
    try {
      const result = await getAdminPricingFormulas(page, status || undefined, signal);
      setItems(result.items);
      setTotal(result.total);
    } catch {
      if (!signal?.aborted) setError(t("loadFailed"));
    }
  }, [page, status, refresh, t]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    void getAdminPricingPolicy(controller.signal).then((value) => setPolicyJson(JSON.stringify(value, null, 2))).catch(() => {
      if (!controller.signal.aborted) setError(t("loadFailed"));
    });
    return () => controller.abort();
  }, [refresh, t]);

  async function decide(item: AdminPricingFormula, decision: "APPROVE" | "REJECT" | "RETIRE" | "REQUEST_CORRECTIONS") {
    if (decision === "REQUEST_CORRECTIONS" && !notes[item.id]?.trim()) {
      setError(t("correctionsNotesRequired"));
      return;
    }
    setBusyId(item.id);
    setError("");
    try {
      await reviewAdminPricingFormula(item.id, decision, notes[item.id]?.trim() || undefined);
      setRefresh((value) => value + 1);
    } catch {
      setError(t("reviewFailed"));
    } finally {
      setBusyId("");
    }
  }

  async function saveVersion(item: AdminPricingFormula) {
    let definition: unknown;
    try { definition = JSON.parse(definitions[item.id] ?? ""); }
    catch { setError(t("invalidDefinitionJson")); return; }
    setBusyId(item.id);
    setError("");
    setSuccess("");
    try {
      await updateAdminPricingFormulaVersion(item.id, definition);
      setSuccess(t("versionSaved"));
      setRefresh((value) => value + 1);
    } catch {
      setError(t("reviewFailed"));
    } finally {
      setBusyId("");
    }
  }

  async function savePolicy() {
    let policy: unknown;
    try { policy = JSON.parse(policyJson); }
    catch { setError(t("invalidPolicyJson")); return; }
    setPolicyBusy(true);
    setError("");
    setSuccess("");
    try {
      const saved = await saveAdminPricingPolicy(policy);
      setPolicyJson(JSON.stringify(saved, null, 2));
      setSuccess(t("policySaved"));
    } catch {
      setError(t("invalidPolicyJson"));
    } finally {
      setPolicyBusy(false);
    }
  }

  function editableDefinition(item: AdminPricingFormula) {
    return JSON.stringify({
      componentKey: item.componentKey,
      calculationPattern: item.calculationPattern,
      processCharacteristics: item.processCharacteristics,
      steps: item.steps,
      testCases: item.testCases,
      componentLabel: item.componentLabel,
      description: item.description,
      inputs: item.inputSchema,
      rateRequirements: item.rateRequirements,
      expression: item.formula,
      assumptions: item.assumptions,
      assumptionSources: item.assumptionSources,
      sources: item.sources,
      applicability: item.applicability,
      outputUnit: item.outputUnit,
    }, null, 2);
  }

  return (
    <section className="space-y-5 px-4 py-5 md:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">{t("title")}</h1><p className="text-sm text-muted-foreground">{t("description")}</p></div>
        <select className="h-10 rounded-control border border-input bg-background px-3" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
          <option value="NEEDS_REVIEW">{t("needsReview")}</option><option value="CORRECTION_REQUESTED">{t("correctionRequested")}</option><option value="VALIDATED">{t("validated")}</option><option value="REJECTED">{t("rejected")}</option><option value="RETIRED">{t("retired")}</option><option value="">{t("allStatuses")}</option>
        </select>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {success && <p role="status" className="text-sm text-success-text">{success}</p>}
      <section className="space-y-3 rounded-lg border p-4"><div><h2 className="font-semibold">{t("policyTitle")}</h2><p className="text-sm text-muted-foreground">{t("policyDescription")}</p></div><Textarea aria-label={t("policyTitle")} className="min-h-56 font-mono text-xs" maxLength={12_000} value={policyJson} onChange={(event) => setPolicyJson(event.target.value)} /><div className="flex justify-end"><Button variant="outline" disabled={policyBusy || !policyJson} onClick={() => void savePolicy()}>{policyBusy ? t("saving") : t("savePolicy")}</Button></div></section>
      {items.length === 0 ? <p className="rounded-lg border p-6 text-sm text-muted-foreground">{t("empty")}</p> : <div className="space-y-4">
        {items.map((item) => <article key={item.id} className="space-y-4 rounded-lg border p-4">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">{item.componentLabel}</h2><p className="text-sm text-muted-foreground">{item.serviceKey} · {item.formulaKey} v{item.version} · {item.status}</p></div>
            <div className="flex gap-2">{item.status === "NEEDS_REVIEW" && <><Button size="sm" disabled={busyId === item.id} onClick={() => void decide(item, "APPROVE")}>{t("approve")}</Button><Button size="sm" variant="outline" disabled={busyId === item.id} onClick={() => void decide(item, "REQUEST_CORRECTIONS")}>{t("requestCorrections")}</Button><Button size="sm" variant="outline" disabled={busyId === item.id} onClick={() => void decide(item, "REJECT")}>{t("reject")}</Button></>}{item.status === "VALIDATED" && <Button size="sm" variant="outline" disabled={busyId === item.id} onClick={() => void decide(item, "RETIRE")}>{t("retire")}</Button>}</div>
          </div>
          <div className="grid gap-4 md:grid-cols-2"><div><h3 className="mb-1 text-sm font-medium">{t("formula")}</h3><pre className="overflow-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify({ method: item.calculationMethod, pattern: item.calculationPattern, processCharacteristics: item.processCharacteristics, expression: item.formula, inputs: item.inputSchema, rates: item.rateRequirements, applicability: item.applicability, outputUnit: item.outputUnit }, null, 2)}</pre><h3 className="mb-1 mt-3 text-sm font-medium">{t("validationResults")}</h3><pre className="overflow-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(item.validationResults, null, 2)}</pre></div>
            <div className="space-y-3 text-sm"><div><h3 className="font-medium">{t("assumptions")}</h3><pre className="whitespace-pre-wrap text-muted-foreground">{JSON.stringify(item.assumptions, null, 2)}</pre></div><div><h3 className="font-medium">{t("sources")}</h3><pre className="overflow-auto whitespace-pre-wrap text-muted-foreground">{JSON.stringify(item.sources, null, 2)}</pre></div>
              {item.status === "NEEDS_REVIEW" && <div className="space-y-1"><label className="font-medium" htmlFor={`formula-notes-${item.id}`}>{t("reviewNotes")}</label><textarea id={`formula-notes-${item.id}`} className="min-h-16 w-full rounded-control border border-input bg-background px-3 py-2 text-sm" maxLength={1000} value={notes[item.id] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))} placeholder={t("reviewNotesPlaceholder")} /></div>}
              {item.reviewEvents[0] && <p className="text-muted-foreground">{t("lastReview")}: {item.reviewEvents[0].decision}{item.reviewEvents[0].notes ? ` — ${item.reviewEvents[0].notes}` : ""}</p>}
            </div>
          </div>
          <div className="space-y-2 border-t pt-4"><label className="text-sm font-medium" htmlFor={`formula-definition-${item.id}`}>{t("editDefinition")}</label><Textarea id={`formula-definition-${item.id}`} className="min-h-56 font-mono text-xs" maxLength={40_000} value={definitions[item.id] ?? editableDefinition(item)} onChange={(event) => setDefinitions((current) => ({ ...current, [item.id]: event.target.value }))} placeholder={t("editDefinitionPlaceholder")} /><div className="flex justify-end"><Button size="sm" variant="outline" disabled={busyId === item.id} onClick={() => void saveVersion(item)}>{t("saveVersion")}</Button></div></div>
        </article>)}
      </div>}
      <div className="flex items-center justify-between text-sm"><span>{t("total", { total })}</span><div className="flex gap-2"><Button variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>{t("previous")}</Button><Button variant="outline" disabled={page * 20 >= total} onClick={() => setPage((value) => value + 1)}>{t("next")}</Button></div></div>
    </section>
  );
}
