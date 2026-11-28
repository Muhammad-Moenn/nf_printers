"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createInternalMarketRate, getMarketRates, reviewMarketRate, type MarketRateItem, type MarketRateReviewDecision } from "@/lib/data/market-rates-client";

const categories = ["PAPER", "PRINTING", "BINDING", "LAMINATION", "CUTTING", "OTHER_FINISHING"] as const;
const units = ["KG", "REAM", "SHEET", "COPY", "PAGE", "SQUARE_METER", "JOB", "METER", "PACK", "SET"] as const;
const statuses = ["UNVERIFIED", "PENDING_REVIEW", "VERIFIED", "REVIEWED_BENCHMARK", "REJECTED"] as const;
const fieldClass = "h-10 rounded-control";

export function AdminMarketRates() {
  const t = useTranslations("marketRates");
  const [rates, setRates] = useState<MarketRateItem[]>([]);
  const [missingRuns, setMissingRuns] = useState<Awaited<ReturnType<typeof getMarketRates>>["missingRuns"]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState("");
  const [sourceType, setSourceType] = useState("");
  const [location, setLocation] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);
    setError("");
    try {
      const result = await getMarketRates({
        page,
        ...(status ? { status } : {}),
        ...(sourceType ? { sourceType } : {}),
        ...(location.trim() ? { location: location.trim() } : {}),
      }, signal);
      setRates(result.items);
      setMissingRuns(result.missingRuns);
      setTotal(result.total);
    } catch {
      if (!signal?.aborted) setError(t("loadFailed"));
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, [page, status, sourceType, location, refreshKey, t]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSaving(true);
    setError("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    let specifications: Record<string, string | number>;
    try { specifications = JSON.parse(String(form.get("specifications") || "{}")) as Record<string, string | number>; }
    catch { setError(t("invalidSpecifications")); setIsSaving(false); return; }
    const input = {
      sourceName: String(form.get("sourceName") ?? ""),
      sourceUrl: String(form.get("sourceUrl") ?? ""),
      category: String(form.get("category") ?? "PAPER"),
      item: String(form.get("item") ?? ""),
      specifications,
      country: String(form.get("country") ?? ""),
      city: String(form.get("city") ?? ""),
      amount: Number(form.get("amount")),
      currency: String(form.get("currency") ?? "PKR").toUpperCase(),
      unit: String(form.get("unit") ?? "REAM"),
      validDays: Number(form.get("validDays") ?? 90),
      evidence: String(form.get("evidence") ?? ""),
    };
    try {
      await createInternalMarketRate(input);
      formElement.reset();
      setPage(1);
      setRefreshKey((value) => value + 1);
    } catch {
      setError(t("saveFailed"));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleReview(id: string, decision: MarketRateReviewDecision) {
    setError("");
    try {
      await reviewMarketRate(id, decision);
      setRefreshKey((value) => value + 1);
    } catch {
      setError(t("reviewFailed"));
    }
  }

  const comparableGroups = Array.from(rates.reduce((groups, rate) => {
    const specifications = rate.specifications && typeof rate.specifications === "object" && !Array.isArray(rate.specifications)
      ? JSON.stringify(Object.entries(rate.specifications as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)))
      : "{}";
    const key = [rate.category, rate.item.trim().toLocaleLowerCase(), specifications, rate.country.trim().toLocaleLowerCase(), rate.city.trim().toLocaleLowerCase(), rate.currency, rate.sourceUnit].join("|");
    const group = groups.get(key) ?? [];
    group.push(rate);
    groups.set(key, group);
    return groups;
  }, new Map<string, MarketRateItem[]>()));

  const conflictingKeys = new Set(comparableGroups
    .filter(([, group]) => {
      const trusted = group.filter((rate) =>
        !rate.expired && ["VERIFIED", "REVIEWED_BENCHMARK"].includes(rate.verificationStatus));
      const internal = trusted.filter((rate) => rate.sourceType === "INTERNAL_SUPPLIER");
      const preferred = internal.length > 0 ? internal : trusted;
      return new Set(preferred.map((rate) => `${rate.currency}:${rate.amount}`)).size > 1;
    })
    .map(([key]) => key));

  return (
    <div className="space-y-6 px-4 md:px-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("description")}</p>
      </header>

      <section className="rounded-xl border border-border-subtle bg-card p-4 dark:border-on-color/10 md:p-6">
        <h2 className="text-lg font-semibold">{t("addInternalTitle")}</h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">{t("internalPendingNote")}</p>
        <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Input className={fieldClass} name="sourceName" placeholder={t("supplierName")} required maxLength={180} />
          <Input className={fieldClass} name="sourceUrl" type="url" placeholder={t("sourceUrlOptional")} />
          <Select name="category" defaultValue="PAPER">
            <SelectTrigger className={fieldClass}><SelectValue /></SelectTrigger>
            <SelectContent>{categories.map((item) => <SelectItem key={item} value={item}>{t(`category.${item}`)}</SelectItem>)}</SelectContent>
          </Select>
          <Input className={fieldClass} name="item" placeholder={t("rateItem")} required maxLength={240} />
          <Textarea className="min-h-20" name="specifications" placeholder={t("specificationsJson")} maxLength={4000} />
          <Input className={fieldClass} name="country" placeholder={t("country")} required maxLength={120} />
          <Input className={fieldClass} name="city" placeholder={t("city")} required maxLength={120} />
          <Input className={fieldClass} name="amount" type="number" min="0.0001" step="0.0001" placeholder={t("amount")} required />
          <Input className={fieldClass} name="currency" defaultValue="PKR" placeholder={t("currency")} required maxLength={3} />
          <Select name="unit" defaultValue="REAM">
            <SelectTrigger className={fieldClass}><SelectValue /></SelectTrigger>
            <SelectContent>{units.map((item) => <SelectItem key={item} value={item}>{t(`unit.${item}`)}</SelectItem>)}</SelectContent>
          </Select>
          <Input className={fieldClass} name="validDays" type="number" min="1" max="365" defaultValue="90" placeholder={t("validDays")} required />
          <Input className={`${fieldClass} sm:col-span-2`} name="evidence" placeholder={t("evidenceRequired")} required maxLength={1000} />
          <div className="sm:col-span-2 lg:col-span-3">
            <Button type="submit" disabled={isSaving}>{isSaving ? t("saving") : t("addRate")}</Button>
          </div>
        </form>
      </section>

      <section className="space-y-4 rounded-xl border border-border-subtle bg-card p-4 dark:border-on-color/10 md:p-6">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1">
            <label className="mb-1 block text-xs font-medium">{t("locationFilter")}</label>
            <Input className={fieldClass} value={location} onChange={(event) => { setLocation(event.target.value); setPage(1); }} placeholder={t("locationPlaceholder")} />
          </div>
          <div className="w-52">
            <label className="mb-1 block text-xs font-medium">{t("sourceFilter")}</label>
            <Select value={sourceType || "ALL"} onValueChange={(value) => { setSourceType(value === "ALL" ? "" : value); setPage(1); }}>
              <SelectTrigger className={fieldClass}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="ALL">{t("all")}</SelectItem><SelectItem value="INTERNAL_SUPPLIER">{t("internalSupplier")}</SelectItem><SelectItem value="EXTERNAL_BENCHMARK">{t("externalBenchmark")}</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="w-52">
            <label className="mb-1 block text-xs font-medium">{t("statusFilter")}</label>
            <Select value={status || "ALL"} onValueChange={(value) => { setStatus(value === "ALL" ? "" : value); setPage(1); }}>
              <SelectTrigger className={fieldClass}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="ALL">{t("all")}</SelectItem>{statuses.map((item) => <SelectItem key={item} value={item}>{t(`status.${item}`)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive-text">{error}</p>}
        {missingRuns.length > 0 && <div className="space-y-3 rounded-lg border border-warning/40 bg-warning-soft/30 p-4">
          <div>
            <h3 className="font-semibold">{t("missingRatesTitle")}</h3>
            <p className="mt-1 text-xs text-muted-foreground">{t("missingRatesDescription")}</p>
          </div>
          {missingRuns.map((run) => <div key={run.id} className="rounded-md border border-border-subtle bg-card p-3 dark:border-on-color/10">
            <p className="text-sm font-medium">{run.city}, {run.country} · {new Date(run.searchedAt).toLocaleString()}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t("missingCategories")}: {run.missingCategories.map((category) => t(`category.${category}`)).join(", ")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t("foundRatesCount", { count: run.foundRateCount })}</p>
          </div>)}
        </div>}
        {isLoading ? <p className="py-8 text-sm text-muted-foreground">{t("loading")}</p>
          : rates.length === 0 ? <p className="py-8 text-sm text-muted-foreground">{t("empty")}</p>
            : <div className="grid gap-5">
              {comparableGroups.map(([key, group]) => <div key={key} className="space-y-2">
                {group.length > 1 && <p className="text-xs font-medium text-muted-foreground">{t("comparableGroup", { count: group.length })}</p>}
                {conflictingKeys.has(key) && <p className="text-xs font-medium text-warning-text">{t("conflictWarning")}</p>}
                <div className="grid gap-3 lg:grid-cols-2">{group.map((rate) => <RateCard key={rate.id} rate={rate} t={t} onReview={handleReview} />)}</div>
              </div>)}
            </div>}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">{t("total", { total })}</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1 || isLoading} onClick={() => setPage((value) => value - 1)}>{t("previous")}</Button>
            <Button variant="outline" size="sm" disabled={page * 25 >= total || isLoading} onClick={() => setPage((value) => value + 1)}>{t("next")}</Button>
          </div>
        </div>
      </section>
    </div>
  );
}

function RateCard({ rate, t, onReview }: {
  rate: MarketRateItem;
  t: ReturnType<typeof useTranslations>;
  onReview: (id: string, decision: MarketRateReviewDecision) => void;
}) {
  const decisionButtons = rate.sourceType === "INTERNAL_SUPPLIER"
    ? rate.verificationStatus === "PENDING_REVIEW"
      ? [{ decision: "VERIFY_INTERNAL_RATE" as const, label: t("verifyInternal") }]
      : []
    : ["UNVERIFIED", "PENDING_REVIEW"].includes(rate.verificationStatus)
      ? [{ decision: "ACCEPT_AS_BENCHMARK" as const, label: t("acceptBenchmark") }]
      : [];
  return (
    <article className="rounded-lg border border-border-subtle p-4 dark:border-on-color/10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold">{rate.item}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{rate.sourceName} · {rate.city}, {rate.country}{rate.specifications && Object.keys(rate.specifications as Record<string, unknown>).length ? ` · ${JSON.stringify(rate.specifications)}` : ""}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t(`category.${rate.category}`)} · {t(`source.${rate.sourceType}`)} · {t(`status.${rate.verificationStatus}`)}</p>
        </div>
        <div className="text-end">
          <p className="text-lg font-semibold">{rate.amount} {rate.currency} / {t(`unit.${rate.sourceUnit}`)}</p>
          {rate.expired && <p className="text-xs font-medium text-destructive-text">{t("expired")}</p>}
        </div>
      </div>
      <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
        <div><dt className="text-muted-foreground">{t("sourceLabel")}</dt><dd className="break-all">{rate.sourceUrl ? <a className="text-primary-text underline" href={rate.sourceUrl} target="_blank" rel="noreferrer">{rate.sourceUrl}</a> : t("internalEntry")}</dd></div>
        <div><dt className="text-muted-foreground">{t("researchedAt")}</dt><dd>{new Date(rate.researchedAt).toLocaleString()}</dd></div>
        <div><dt className="text-muted-foreground">{t("expiresAt")}</dt><dd>{rate.expiresAt ? new Date(rate.expiresAt).toLocaleDateString() : t("notSet")}</dd></div>
        <div><dt className="text-muted-foreground">{t("unitNormalization")}</dt><dd>{rate.normalizationMethod}: {rate.normalizedAmount ?? t("notSet")} {rate.normalizedUnit ? t(`unit.${rate.normalizedUnit}`) : ""}</dd></div>
        {rate.locationNote && <div><dt className="text-muted-foreground">{t("locationMatch")}</dt><dd>{t(`location.${rate.locationMatch}`)} — {rate.locationNote}</dd></div>}
        {rate.evidence && <div><dt className="text-muted-foreground">{t("evidence")}</dt><dd>{rate.evidence}</dd></div>}
        {rate.reviewEvents[0] && <div><dt className="text-muted-foreground">{t("lastReview")}</dt><dd>{t(`decision.${rate.reviewEvents[0].decision}`)} · {new Date(rate.reviewEvents[0].createdAt).toLocaleDateString()}{rate.reviewEvents[0].notes ? ` · ${rate.reviewEvents[0].notes}` : ""}</dd></div>}
      </dl>
      {rate.verificationStatus !== "REJECTED" && <div className="mt-4 flex flex-wrap gap-2">
        {decisionButtons.map((item) => <Button key={item.decision} size="sm" onClick={() => onReview(rate.id, item.decision)} disabled={rate.expired}>{item.label}</Button>)}
        <Button size="sm" variant="outline" onClick={() => onReview(rate.id, "REQUEST_REVERIFICATION")}>{t("requestReverification")}</Button>
        <Button size="sm" variant="outline" onClick={() => onReview(rate.id, "REJECT")}>{t("reject")}</Button>
      </div>}
    </article>
  );
}
