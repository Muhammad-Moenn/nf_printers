"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { customPrintService, services } from "@/data/services";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getServiceKnowledge, researchServiceKnowledge, reviewServiceKnowledge, type AdminServiceKnowledgeVersion } from "@/lib/data/service-knowledge-client";

const serviceList = [...services, customPrintService].map((service) => ({
  key: service.slug ?? service.title.toLowerCase().trim().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
  name: service.title,
}));

export function AdminServiceKnowledge() {
  const t = useTranslations("serviceKnowledge");
  const [items, setItems] = useState<AdminServiceKnowledgeVersion[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [serviceKey, setServiceKey] = useState(serviceList[0]?.key ?? "");
  const [country, setCountry] = useState("Pakistan");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError("");
    try {
      const result = await getServiceKnowledge(page, signal);
      setItems(result.items);
      setTotal(result.total);
    } catch {
      if (!signal?.aborted) setError(t("loadFailed"));
    }
  }, [page, refresh, t]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function research() {
    setBusyId("research");
    setError("");
    try {
      await researchServiceKnowledge(serviceKey, country.trim() || "Pakistan");
      setPage(1);
      setRefresh((value) => value + 1);
    } catch {
      setError(t("researchFailed"));
    } finally {
      setBusyId("");
    }
  }

  async function decide(item: AdminServiceKnowledgeVersion, decision: "VERIFY" | "REJECT" | "REQUEST_REFRESH") {
    setBusyId(item.id);
    setError("");
    try {
      await reviewServiceKnowledge(item.id, decision, notes[item.id]?.trim() || undefined);
      setRefresh((value) => value + 1);
    } catch {
      setError(t("reviewFailed"));
    } finally {
      setBusyId("");
    }
  }

  return <section className="space-y-5 px-4 py-5 md:px-6">
    <header className="space-y-1"><h1 className="text-2xl font-semibold">{t("title")}</h1><p className="max-w-3xl text-sm text-muted-foreground">{t("description")}</p></header>
    <section className="flex flex-wrap items-end gap-3 rounded-xl border border-border-subtle bg-card p-4 dark:border-on-color/10">
      <label className="min-w-56 flex-1 text-sm">{t("service")}<select className="mt-1 h-10 w-full rounded-control border border-input bg-background px-3" value={serviceKey} onChange={(event) => setServiceKey(event.target.value)}>{serviceList.map((service) => <option key={service.key} value={service.key}>{service.name}</option>)}</select></label>
      <label className="w-56 text-sm">{t("country")}<Input className="mt-1 h-10 rounded-control" maxLength={120} value={country} onChange={(event) => setCountry(event.target.value)} /></label>
      <Button disabled={!serviceKey || !country.trim() || busyId === "research"} onClick={() => void research()}>{busyId === "research" ? t("researching") : t("research")}</Button>
    </section>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {items.length === 0 ? <p className="rounded-lg border p-6 text-sm text-muted-foreground">{t("empty")}</p> : <div className="space-y-4">{items.map((item) => <article key={item.id} className="space-y-4 rounded-xl border border-border-subtle bg-card p-4 dark:border-on-color/10">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">{item.serviceName}</h2><p className="text-sm text-muted-foreground">{item.country} · v{item.version} · {item.status} · {new Date(item.researchedAt).toLocaleDateString()}</p></div>
        {item.status === "RESEARCHED" && <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busyId === item.id} onClick={() => void decide(item, "VERIFY")}>{t("verify")}</Button><Button size="sm" variant="outline" disabled={busyId === item.id} onClick={() => void decide(item, "REQUEST_REFRESH")}>{t("refresh")}</Button><Button size="sm" variant="outline" disabled={busyId === item.id} onClick={() => void decide(item, "REJECT")}>{t("reject")}</Button></div>}
      </div>
      <p className="text-sm">{String(item.knowledge.overview ?? "")}</p>
      <details><summary className="cursor-pointer text-sm font-medium">{t("details")}</summary><pre className="mt-3 max-h-96 overflow-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(item.knowledge, null, 2)}</pre></details>
      {item.status === "RESEARCHED" && <div className="max-w-xl"><label className="mb-1 block text-sm" htmlFor={`knowledge-notes-${item.id}`}>{t("reviewNotes")}</label><textarea id={`knowledge-notes-${item.id}`} className="min-h-16 w-full rounded-control border border-input bg-background px-3 py-2 text-sm" maxLength={1000} value={notes[item.id] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))} /></div>}
      {item.reviewEvents[0] && <p className="text-xs text-muted-foreground">{t("lastReview")}: {item.reviewEvents[0].decision}{item.reviewEvents[0].notes ? ` — ${item.reviewEvents[0].notes}` : ""}</p>}
    </article>)}</div>}
    <div className="flex items-center justify-between text-sm"><span>{t("total", { total })}</span><div className="flex gap-2"><Button variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>{t("previous")}</Button><Button variant="outline" disabled={page * 25 >= total} onClick={() => setPage((value) => value + 1)}>{t("next")}</Button></div></div>
  </section>;
}
