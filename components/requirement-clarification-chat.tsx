"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { printingServiceRegistry } from "@/lib/printing/requirement-config";
import type { RequirementAnalysisRequest, RequirementAnalysisResponse } from "@/lib/ai/requirements/schema";
import { Button } from "@/components/ui/button";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { LoaderCircle, Send, Sparkles } from "lucide-react";

type ClarificationPatch = Extract<RequirementAnalysisRequest, { mode: "clarify" }>["patch"];
type QuestionItem = { fieldKey: string; question: string };

export function RequirementClarificationChat({
  analysis,
  submitting,
  onSubmit,
}: {
  analysis: RequirementAnalysisResponse;
  submitting: boolean;
  onSubmit: (patch: ClarificationPatch) => Promise<void>;
}) {
  const t = useTranslations("printingRequirement");
  const tOrder = useTranslations("newOrder");
  const locale = useLocale();
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [additionalAnswer, setAdditionalAnswer] = useState("");
  const [rejectedRecommendations, setRejectedRecommendations] = useState<string[]>([]);
  const [confirmChanges, setConfirmChanges] = useState<Record<string, boolean>>({});
  const [answerError, setAnswerError] = useState(false);
  const service = printingServiceRegistry.find((item) => item.key === analysis.service.key);
  const configuredFields = useMemo(
    () => new Map([...(service?.fields ?? []), ...(service?.extraFields ?? [])].map((field) => [field.key, field])),
    [service],
  );

  useEffect(() => {
    setAnswers({});
    setAdditionalAnswer("");
    setRejectedRecommendations([]);
    setConfirmChanges({});
    setAnswerError(false);
  }, [analysis.analysisId, analysis.clarificationRound]);

  const questions = useMemo(() => {
    if (analysis.status !== "NEEDS_CLARIFICATION" || analysis.clarificationRound >= 3) return [];
    const answeredFields = new Set(
      (analysis.clarificationHistory ?? [])
        .filter((message) => message.sender === "customer")
        .map((message) => message.fieldKey),
    );
    const priceCritical = analysis.priceCriticalFieldKeys
      ? new Set(analysis.priceCriticalFieldKeys)
      : null;
    const isPriceCritical = (key: string) => !priceCritical || priceCritical.has(key);
    const byField = new Map<string, string>();
    for (const item of analysis.clarificationQuestions) {
      if (isPriceCritical(item.fieldKey) && !answeredFields.has(item.fieldKey)) byField.set(item.fieldKey, item.question);
    }
    for (const assumption of analysis.assumptions) {
      if (isPriceCritical(assumption.fieldKey) && !answeredFields.has(assumption.fieldKey) && !byField.has(assumption.fieldKey)) {
        byField.set(assumption.fieldKey, t("form.assumptionPrompt"));
      }
    }
    for (const finding of analysis.findings) {
      if (isPriceCritical(finding.fieldKey) && !answeredFields.has(finding.fieldKey) && !byField.has(finding.fieldKey)) byField.set(finding.fieldKey, finding.message);
    }
    for (const key of analysis.missingFields) {
      if (isPriceCritical(key) && !answeredFields.has(key) && !byField.has(key)) byField.set(key, t("result.missingMessage"));
    }
    for (const [key, source] of Object.entries(analysis.fieldSources)) {
      if (source === "ai" && isPriceCritical(key) && !answeredFields.has(key) && !byField.has(key)) {
        byField.set(key, t("form.confirmSuggestionPrompt", { field: key.replace(/([A-Z])/g, " $1") }));
      }
    }
    return [...byField.entries()].slice(0, 12).map(([fieldKey, question]) => ({ fieldKey, question }));
  }, [analysis, t]);

  const fieldLabel = (key: string) => {
    if (key === "additionalNotes") return t("form.additionalDetails");
    const dynamicLabel = analysis.dynamicRequirements.find((detail) => detail.key === key)?.label;
    if (dynamicLabel) return dynamicLabel;
    const fixed: Record<string, string> = {
      paperBrand: tOrder("paperBrand"),
      quantityUnit: tOrder("quantityUnit"),
      country: tOrder("country"),
      city: tOrder("city"),
      pageCount: tOrder("pageCount"),
      sizeUnit: tOrder("sizeUnit"),
    };
    if (fixed[key]) return fixed[key];
    const field = configuredFields.get(key);
    if (field?.label) return field.label[locale === "ur" ? "ur" : "en"];
    const labels: Record<string, string> = {
      product: t("fields.product"),
      customerName: t("fields.customerName"),
      quantity: t("fields.quantity"),
      paperType: t("fields.paperType"),
      size: t("fields.size"),
      width: t("fields.width"),
      height: t("fields.height"),
      gsm: t("fields.gsm"),
      colorCount: t("fields.colorCount"),
      colorMode: t("fields.colorMode"),
      sides: t("fields.sides"),
      extraServices: t("fields.extraServices"),
    };
    return labels[key] ?? key.replace(/([A-Z])/g, " $1");
  };

  const sameValue = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  const answerValue = (item: QuestionItem) => answers[item.fieldKey];
  const hasAnswer = (item: QuestionItem) => {
    const value = answerValue(item);
    return typeof value === "number" ? Number.isFinite(value) : Array.isArray(value) ? value.length > 0 : typeof value === "string" && value.trim().length > 0;
  };

  const submit = async () => {
    if (submitting) return;
    const generalAnswer = additionalAnswer.trim();
    const values: Record<string, string | number | string[]> = {};
    const customFieldKeys: string[] = [];
    const confirmedFieldKeys: string[] = [];

    for (const item of questions) {
      if (!hasAnswer(item)) {
        if (generalAnswer || rejectedRecommendations.includes(item.fieldKey)) continue;
        setAnswerError(true);
        return;
      }
      const value = answerValue(item);
      const field = configuredFields.get(item.fieldKey);
      const previousValue = analysis.currentSubmission.values[item.fieldKey];
      const isCustomerValue = analysis.fieldSources[item.fieldKey] === "customer" && previousValue !== undefined;
      if (isCustomerValue && !sameValue(previousValue, value)) {
        if (!confirmChanges[item.fieldKey]) {
          setAnswerError(true);
          return;
        }
        confirmedFieldKeys.push(item.fieldKey);
      }
      if (field?.type === "select" && typeof value === "string" && !field.options?.includes(value)) {
        customFieldKeys.push(item.fieldKey);
      }
      values[item.fieldKey] = value as string | number | string[];
    }

    if (Object.keys(values).length === 0 && !generalAnswer && rejectedRecommendations.length === 0) {
      setAnswerError(true);
      return;
    }

    setAnswerError(false);
    await onSubmit({
      values,
      extraServiceOptions: {},
      customFieldKeys,
      confirmedFieldKeys,
      rejectedRecommendationKeys: rejectedRecommendations,
      ...(generalAnswer ? { additionalNotes: generalAnswer } : {}),
    });
  };

  if (analysis.status === "NEEDS_REVIEW" || analysis.clarificationRound >= 3 || (analysis.status === "NEEDS_CLARIFICATION" && questions.length === 0)) {
    return (
      <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground" role="status">
        {t("result.staffReview")}
      </p>
    );
  }
  if (analysis.status !== "NEEDS_CLARIFICATION") return null;

  return (
    <section className="space-y-3 rounded-lg border border-primary/25 bg-primary-soft/20 p-3 dark:bg-primary/5" aria-label={t("result.questions")}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold">{t("form.clarificationTitle")}</h4>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("result.roundCounter", { round: analysis.clarificationRound, max: 3 })}
          </p>
        </div>
        <Sparkles className="h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" />
      </div>

      {!!analysis.clarificationHistory?.length && (
        <ol className="max-h-56 space-y-2 overflow-y-auto rounded-md border border-border bg-background/70 p-3 dark:border-on-color/10 dark:bg-neutral-950/50" aria-label={t("form.conversationHistory")}>
          {analysis.clarificationHistory.map((message, index) => (
            <li key={`${message.round}-${message.fieldKey}-${message.sender}-${index}`} className={`max-w-[92%] rounded-md px-3 py-2 text-xs ${message.sender === "customer" ? "ms-auto bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}>
              <span className="mb-1 block text-[10px] font-semibold opacity-75">{fieldLabel(message.fieldKey)}</span>
              <p className="whitespace-pre-wrap break-words">
                {message.text === "__additional_requirement_prompt__"
                  ? t("form.additionalDetailsPrompt")
                  : message.text === "__suggested_option__"
                    ? t("form.suggestedOption")
                    : message.text === "__recommendation_declined__"
                      ? t("form.recommendationDeclined")
                      : message.text}
              </p>
              {message.recommendation && (
                <div className="mt-2 rounded border border-border/70 bg-background/60 p-2 text-foreground">
                  <p className="font-medium">{t("form.recommendedValue", { value: Array.isArray(message.recommendation.value) ? message.recommendation.value.join(", ") : String(message.recommendation.value) })}</p>
                  <p className="mt-1 text-muted-foreground">{message.recommendation.explanation}</p>
                </div>
              )}
              {message.recommendationOutcome && (
                <p className="mt-1 text-[10px] opacity-75">
                  {message.recommendationOutcome === "accepted" ? t("form.recommendationAccepted") : t("form.recommendationDeclined")}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}

      <div className="space-y-3">
        {questions.map((item) => {
          const field = configuredFields.get(item.fieldKey);
          const options = field?.options ?? [];
          const currentValue = analysis.normalizedValues[item.fieldKey];
          const source = analysis.fieldSources[item.fieldKey];
          const assumption = analysis.assumptions.find((candidate) => candidate.fieldKey === item.fieldKey);
          const isCustomerValue = source === "customer" && analysis.currentSubmission.values[item.fieldKey] !== undefined;
          const suggestion = assumption?.value ?? (source === "ai" ? currentValue : undefined);
          const value = answerValue(item);
          const arrayValue = Array.isArray(value) ? value : [];

          return (
            <article key={item.fieldKey} className="space-y-2 rounded-md border border-border bg-background p-3 dark:border-on-color/10 dark:bg-neutral-950/40">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[11px] font-semibold text-muted-foreground">{fieldLabel(item.fieldKey)}</p>
                  <p className="mt-1 text-sm leading-5">{item.question}</p>
                </div>
                {suggestion !== undefined && !assumption && (
                  <Button type="button" size="sm" variant="outline" className="h-8 rounded-control text-xs" onClick={() => setAnswers((current) => ({ ...current, [item.fieldKey]: suggestion }))}>
                    {assumption ? t("form.reviewAssumption") : t("form.confirmSuggestion")}: {Array.isArray(suggestion) ? suggestion.join(", ") : String(suggestion)}
                  </Button>
                )}
              </div>
              {assumption && (
                <div className="space-y-2 rounded-md border border-primary/20 bg-primary-soft/20 p-3 dark:bg-primary/5">
                  <div>
                    <p className="text-xs font-semibold">{t("form.recommendationTitle")}: {Array.isArray(assumption.value) ? assumption.value.join(", ") : String(assumption.value)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{assumption.reason}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" className="h-8 rounded-control text-xs" onClick={() => {
                      setAnswers((current) => ({ ...current, [item.fieldKey]: assumption.value }));
                      setRejectedRecommendations((current) => current.filter((key) => key !== item.fieldKey));
                    }}>
                      {t("form.acceptRecommendation")}
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-8 rounded-control text-xs" onClick={() => {
                      setAnswers((current) => ({ ...current, [item.fieldKey]: "" }));
                      setRejectedRecommendations((current) => current.includes(item.fieldKey) ? current : [...current, item.fieldKey]);
                    }}>
                      {t("form.chooseAnotherOption")}
                    </Button>
                  </div>
                </div>
              )}

              {isCustomerValue && (
                <p className="text-xs text-muted-foreground">
                  {t("form.currentConfirmedValue", { value: Array.isArray(currentValue) ? currentValue.join(", ") : String(currentValue) })}
                </p>
              )}

              {field?.type === "multiselect" ? (
                <div className="flex flex-wrap gap-2">
                  {options.map((option) => {
                    const selected = arrayValue.includes(option);
                    return (
                      <Button key={option} type="button" size="sm" variant={selected ? "default" : "outline"} aria-pressed={selected} className="h-8 rounded-control text-xs" onClick={() => setAnswers((current) => ({ ...current, [item.fieldKey]: selected ? arrayValue.filter((entry) => entry !== option) : [...arrayValue, option] }))}>
                        {option}
                      </Button>
                    );
                  })}
                </div>
              ) : (
                <>
                  {options.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {options.map((option) => (
                        <Button key={option} type="button" size="sm" variant={value === option ? "default" : "outline"} aria-pressed={value === option} className="h-8 rounded-control text-xs" onClick={() => setAnswers((current) => ({ ...current, [item.fieldKey]: option }))}>
                          {option}
                        </Button>
                      ))}
                    </div>
                  )}
                  {field?.type === "number" ? (
                    <Input
                      type="number"
                      min={field.min}
                      max={field.max}
                      step={field.integer ? 1 : "any"}
                      value={typeof value === "number" ? value : ""}
                      onChange={(event) => setAnswers((current) => ({ ...current, [item.fieldKey]: event.target.value === "" ? "" : Number(event.target.value) }))}
                      placeholder={t("form.answerPlaceholder")}
                      className="h-9 rounded-control"
                    />
                  ) : field?.type === "text" && (field.maxLength ?? 0) > 200 ? (
                    <Textarea value={typeof value === "string" ? value : ""} maxLength={field.maxLength} onChange={(event) => setAnswers((current) => ({ ...current, [item.fieldKey]: event.target.value }))} placeholder={t("form.answerPlaceholder")} rows={2} className="min-h-16 resize-y rounded-control text-sm" />
                  ) : (
                    <Input value={typeof value === "string" ? value : ""} maxLength={field?.maxLength ?? 500} onChange={(event) => setAnswers((current) => ({ ...current, [item.fieldKey]: event.target.value }))} placeholder={t("form.answerPlaceholder")} className="h-9 rounded-control" />
                  )}
                </>
              )}

              {isCustomerValue && value !== undefined && !sameValue(currentValue, value) && (
                <label className="flex cursor-pointer items-start gap-2 text-xs text-muted-foreground">
                  <Checkbox checked={Boolean(confirmChanges[item.fieldKey])} onCheckedChange={(checked) => setConfirmChanges((current) => ({ ...current, [item.fieldKey]: checked === true }))} />
                  <span>{t("form.confirmChange")}</span>
                </label>
              )}
            </article>
          );
        })}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="clarification-additional-details" className="text-xs font-medium">
          {t("form.additionalDetails")}
        </label>
        <Textarea
          id="clarification-additional-details"
          value={additionalAnswer}
          onChange={(event) => setAdditionalAnswer(event.target.value)}
          maxLength={5000}
          rows={3}
          placeholder={t("form.additionalDetailsPlaceholder")}
          className="min-h-20 resize-y rounded-control text-sm"
        />
        <p className="text-[10px] text-muted-foreground">{t("form.additionalDetailsHelp")}</p>
      </div>

      {answerError && <p role="alert" className="text-xs text-destructive-text">{t("errors.answerRequired")}</p>}
      <div className="flex justify-end">
        <Button type="button" onClick={submit} disabled={submitting} className="rounded-control">
          {submitting ? <LoaderCircle className="me-2 h-4 w-4 animate-spin" /> : <Send className="me-2 h-4 w-4" />}
          {submitting ? t("form.savingClarifications") : t("form.submitClarifications")}
        </Button>
      </div>
    </section>
  );
}
