"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { Link } from "@/lib/i18n/navigation";
import { useLocale, useTranslations } from "@/lib/i18n/client";
import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Calculator,
  Check,
  FileCheck2,
  FileText,
  Home,
  Info,
  Layers,
  Loader2,
  Palette,
  Printer,
  RefreshCw,
  RotateCcw,
  Ruler,
  Search,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { UploadDropzone } from "@/utils/uploadthing";
import { cn } from "@/lib/utils";
import { useServiceCatalog } from "@/components/service-catalog-context";
import {
  services as staticServices,
  type ServiceProps,
} from "@/data/services";
import {
  getServiceSlug,
  normalizeServiceKey,
} from "@/lib/service-utils";
import { resolveServiceIcon } from "@/components/service-icons";
import {
  printingServiceRegistry,
  type PrintingFieldConfig,
  type PrintingServiceConfig,
} from "@/lib/printing/requirement-config";
import {
  findMissingRequirementFields,
  validateRequirementValues,
} from "@/lib/ai/requirements/schema";
import { ApiError } from "@/lib/api/client";
import {
  estimatePublicQuote,
  type PublicQuoteEstimate,
} from "@/lib/data/quote";
import { formatPriceRange } from "@/lib/format-price";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";

const ORDER_KEYS = new Set([
  "customerName",
  "quantity",
  "quantityUnit",
  "paperBrand",
  "designReady",
  "deliveryUrgency",
  "size",
  "width",
  "height",
  "sizeUnit",
  "pageCount",
]);

const FINISHING_KEYS = new Set([
  "extraServices",
  "coverFinish",
  "foldingType",
]);

const NEED_DESIGN_SERVICE = "Need Design Service";

const MAX_ARTWORK_FILES = 3;
const MAX_ARTWORK_BYTES = 10 * 1024 * 1024;

const FIELD_CLASSES =
  "rounded-lg border-landing-border bg-background text-sm shadow-none placeholder:text-landing-muted/70 focus-visible:border-landing-blue focus-visible:ring-landing-blue/20 dark:border-border dark:bg-input/30 dark:placeholder:text-muted-foreground";

type QuoteValue = string | number | string[];

type UploadedArtwork = {
  url: string;
  key: string;
  name: string;
  size?: number;
  type?: string;
};

type LocalizedServiceEntry = {
  id?: number | string;
  title?: string;
  description?: string;
  icon?: unknown;
};

type ServiceOption = {
  service: ServiceProps;
  config: PrintingServiceConfig;
  localized?: LocalizedServiceEntry;
};

type QuotePageProps = {
  initialService: string;
};

type SummaryItem = {
  key: string;
  label: string;
  value: string;
  icon: LucideIcon;
};

function isEmptyValue(value: QuoteValue | undefined): boolean {
  return (
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

function asText(value: QuoteValue | undefined): string {
  if (value === undefined || value === "") return "";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

function includesCustomValue(field: PrintingFieldConfig, value: QuoteValue | undefined) {
  return (
    field.type === "select" &&
    typeof value === "string" &&
    value.trim() !== "" &&
    !(field.options ?? []).includes(value)
  );
}

function resolveServiceConfig(service: ServiceProps): PrintingServiceConfig | undefined {
  const slug = getServiceSlug(service);
  const key = normalizeServiceKey(slug);

  return printingServiceRegistry.find(
    (config) =>
      config.enabled &&
      (normalizeServiceKey(config.key) === key ||
        normalizeServiceKey(config.label) === key ||
        config.label === service.title),
  );
}

function resolveInitialService(
  services: ServiceProps[],
  requested: string,
): ServiceProps | undefined {
  if (!requested.trim()) return undefined;
  const target = requested.trim().toLowerCase();

  return services.find((service) => {
    const slug = getServiceSlug(service).toLowerCase();
    return (
      String(service.id) === target ||
      slug === target ||
      service.title.toLowerCase() === target
    );
  });
}

function withStaticId(service: ServiceProps): ServiceProps {
  return {
    ...service,
    id: `static-${getServiceSlug(service)}`,
  };
}

function resolveRequestedService(
  catalog: ServiceProps[],
  requested: string,
): ServiceProps | undefined {
  return (
    resolveInitialService(catalog, requested) ??
    resolveInitialService(staticServices.map(withStaticId), requested)
  );
}

function getLocalizedEntry(
  entries: LocalizedServiceEntry[],
  service: ServiceProps,
): LocalizedServiceEntry | undefined {
  const slug = getServiceSlug(service);

  return entries.find(
    (entry) =>
      String(entry.id) === String(service.id) ||
      (entry.title && normalizeServiceKey(entry.title) === normalizeServiceKey(service.title)) ||
      (entry.title && normalizeServiceKey(entry.title) === normalizeServiceKey(slug)),
  );
}

export default function PublicQuotePage({ initialService }: QuotePageProps) {
  const locale = useLocale();
  const isRTL = locale === "ur";
  const t = useTranslations("quotePage");
  const orderT = useTranslations("newOrder");
  const detailT = useTranslations("home.service_detail");
  const requirementT = useTranslations("printingRequirement");
  const servicesT = useTranslations("home.servic_section");
  const services = useServiceCatalog();
  const localizedServices = servicesT.raw("services") as
    | LocalizedServiceEntry[]
    | undefined;

  const [selectedId, setSelectedId] = useState<string>(() => {
    const match = resolveRequestedService(services, initialService);
    return match ? String(match.id) : "";
  });
  const [values, setValues] = useState<Record<string, QuoteValue>>({});
  const [notes, setNotes] = useState("");
  const [designs, setDesigns] = useState<UploadedArtwork[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serviceError, setServiceError] = useState("");
  const [query, setQuery] = useState("");
  const [showServicePicker, setShowServicePicker] = useState(false);
  const [estimate, setEstimate] = useState<PublicQuoteEstimate | null>(null);
  const [estimateError, setEstimateError] = useState("");
  const [estimating, setEstimating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState("");
  const [designDetails, setDesignDetails] = useState("");
  const [requestedDeliveryDate, setRequestedDeliveryDate] = useState("");
  const estimateAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => estimateAbortRef.current?.abort();
  }, []);

  const legacyService = useMemo(() => {
    if (!initialService.trim()) return undefined;
    if (resolveInitialService(services, initialService)) return undefined;
    return resolveInitialService(staticServices.map(withStaticId), initialService);
  }, [initialService, services]);

  const serviceOptions = useMemo(() => {
    const entries = Array.isArray(localizedServices) ? localizedServices : [];
    const options: ServiceOption[] = [];

    for (const service of services) {
      if (service.isActive === false) continue;
      const config = resolveServiceConfig(service);
      if (!config) continue;
      options.push({
        service,
        config,
        localized: getLocalizedEntry(entries, service),
      });
    }

    if (legacyService) {
      const config = resolveServiceConfig(legacyService);
      if (config) {
        options.push({
          service: legacyService,
          config,
          localized: getLocalizedEntry(entries, legacyService),
        });
      }
    }

    return options;
  }, [legacyService, localizedServices, services]);

  const selected = serviceOptions.find((option) => String(option.service.id) === selectedId);
  const config = selected?.config;
  const displayTitle =
    selected?.localized?.title ?? selected?.service.title ?? "";
  const displayDescription =
    selected?.localized?.description ?? selected?.service.description ?? "";

  const serviceFields = useMemo<PrintingFieldConfig[]>(() => {
    if (!config) return [];
    return [...config.fields, ...(config.extraFields ?? [])];
  }, [config]);

  function valueFor(key: string): QuoteValue | undefined {
    return values[key];
  }

  function isFieldVisible(field: PrintingFieldConfig): boolean {
    if (!field.visibleWhen) return true;
    const dependency = valueFor(field.visibleWhen.key);
    if (Array.isArray(dependency)) return dependency.includes(field.visibleWhen.value);
    return dependency === field.visibleWhen.value;
  }

  function isFieldRequired(field: PrintingFieldConfig): boolean {
    if (field.required) return true;
    if (!field.requiredWhen) return false;
    const dependency = valueFor(field.requiredWhen.key);
    if (Array.isArray(dependency)) return dependency.includes(field.requiredWhen.value);
    return dependency === field.requiredWhen.value;
  }

  const visibleFields = serviceFields.filter(
    (field) =>
      field.key !== "product" &&
      field.key !== "innerPaperBrand" &&
      isFieldVisible(field),
  );
  const orderFields = visibleFields.filter((field) => ORDER_KEYS.has(field.key));
  const finishingFields = visibleFields.filter((field) => FINISHING_KEYS.has(field.key));
  const specFields = visibleFields.filter(
    (field) => !ORDER_KEYS.has(field.key) && !FINISHING_KEYS.has(field.key),
  );
  const needsDesignService = values.designReady === NEED_DESIGN_SERVICE;

  function labelForKey(key: string): string | undefined {
    if (t.has(`fields.${key}`)) return t(`fields.${key}`);
    if (detailT.has(`fields.${key}`)) return detailT(`fields.${key}`);
    if (requirementT.has(`fields.${key}`)) return requirementT(`fields.${key}`);
    if (orderT.has(key)) return orderT(key);
    return undefined;
  }

  function fieldLabel(field: PrintingFieldConfig): string {
    if (field.key.startsWith("custom")) {
      const raw = field.key.slice("custom".length);
      const baseKey = `${raw.charAt(0).toLowerCase()}${raw.slice(1)}`;
      const baseLabel = labelForKey(baseKey);
      if (baseLabel) return t("custom_field", { field: baseLabel });
    }

    return labelForKey(field.key) ?? field.label ?? field.key;
  }

  function fieldPlaceholder(field: PrintingFieldConfig, label: string): string {
    if (t.has(`placeholders.${field.key}`)) return t(`placeholders.${field.key}`);
    if (field.type === "select") return t("select_placeholder", { field: label });
    return t("enter_placeholder", { field: label });
  }

  function resetEstimate() {
    estimateAbortRef.current?.abort();
    estimateAbortRef.current = null;
    setEstimating(false);
    setEstimate(null);
    setEstimateError("");
  }

  function clearFieldDependents(nextValues: Record<string, QuoteValue>, key: string, value: QuoteValue) {
    for (const field of serviceFields) {
      if (!field.visibleWhen || field.visibleWhen.key !== key) continue;
      const dependency = Array.isArray(value) ? value.includes(field.visibleWhen.value) : value === field.visibleWhen.value;
      if (!dependency) delete nextValues[field.key];
    }
  }

  function setFieldValue(field: PrintingFieldConfig, value: QuoteValue) {
    setValues((current) => {
      const next = { ...current, [field.key]: value };
      clearFieldDependents(next, field.key, value);
      return next;
    });
    if (field.key === "designReady" && value !== NEED_DESIGN_SERVICE) {
      setDesignDetails("");
    }
    setErrors((current) => {
      if (!current[field.key]) return current;
      const next = { ...current };
      delete next[field.key];
      return next;
    });
    resetEstimate();
  }

  function selectService(nextId: string) {
    setSelectedId(nextId);
    setValues({});
    setNotes("");
    setDesignDetails("");
    setRequestedDeliveryDate("");
    setDesigns([]);
    setErrors({});
    setServiceError("");
    setUploadError("");
    setShowServicePicker(false);
    resetEstimate();
  }

  function resetSelections() {
    setValues({});
    setNotes("");
    setDesignDetails("");
    setRequestedDeliveryDate("");
    setDesigns([]);
    setErrors({});
    setServiceError("");
    setUploadError("");
    setQuery("");
    setShowServicePicker(false);
    resetEstimate();
  }

  const filteredServices = serviceOptions.filter((option) => {
    const term = query.trim().toLowerCase();
    if (!term) return true;
    const title = (option.localized?.title ?? option.service.title).toLowerCase();
    const description = (option.localized?.description ?? option.service.description).toLowerCase();
    return title.includes(term) || description.includes(term);
  });

  const summaryItems: SummaryItem[] = (() => {
    const pick = (...keys: string[]) => {
      for (const key of keys) {
        const text = asText(values[key]);
        if (text.trim()) return text;
      }
      return "";
    };

    const size =
      values.size === "Custom" && (values.width || values.height)
        ? [values.width, values.height, values.sizeUnit]
            .map(asText)
            .filter(Boolean)
            .join(" × ")
        : asText(values.size);

    const quantity = [asText(values.quantity), asText(values.quantityUnit)]
      .filter(Boolean)
      .join(" ");

    return [
      {
        key: "service",
        label: t("summary_service"),
        value: displayTitle,
        icon: Printer,
      },
      {
        key: "quantity",
        label: t("summary_quantity"),
        value: quantity,
        icon: Layers,
      },
      {
        key: "size",
        label: t("summary_paper_size"),
        value: size,
        icon: Ruler,
      },
      {
        key: "paper",
        label: t("summary_paper_type"),
        value: pick(
          "paperType",
          "innerPaperType",
          "coverPaperType",
          "stickerMaterial",
          "customPaperType",
          "customInnerPaperType",
          "customCoverPaperType",
          "customStickerMaterial",
        ),
        icon: FileText,
      },
      {
        key: "color",
        label: t("summary_color"),
        value: pick("colorMode", "innerColorMode"),
        icon: Palette,
      },
      {
        key: "binding",
        label: t("summary_binding"),
        value: pick(
          "bindingStyle",
          "customBindingStyle",
          "calendarHardware",
          "cutShape",
          "copyType",
          "calendarType",
          "customCalendarHardware",
          "customCalendarType",
          "customCopyType",
          "customCutShape",
        ),
        icon: BookOpen,
      },
    ];
  })();

  async function handleCalculate() {
    if (!config) {
      setServiceError(t("select_service_error"));
      return;
    }

    setServiceError("");
    setErrors({});

    const payloadValues: Record<string, unknown> = {};
    for (const field of visibleFields) {
      const value = values[field.key];
      if (!isEmptyValue(value)) payloadValues[field.key] = value;
    }
    payloadValues.product = displayTitle;

    const customFieldKeys = visibleFields
      .filter((field) => includesCustomValue(field, values[field.key]))
      .map((field) => field.key);

    const combinedNotes = [
      needsDesignService && designDetails.trim()
        ? `Design details: ${designDetails.trim()}`
        : "",
      requestedDeliveryDate
        ? `Requested delivery date: ${requestedDeliveryDate}`
        : "",
      notes.trim(),
    ]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 5000);

    const validation = validateRequirementValues(
      payloadValues,
      config,
      customFieldKeys,
    );
    if (!validation.success) {
      setErrors({ _form: t("required_fields_error") });
      return;
    }

    const missingFields = findMissingRequirementFields(
      validation.data.values,
      config,
    );
    if (missingFields.length > 0) {
      setErrors(
        Object.fromEntries(
          missingFields.map((field) => [field, t("required_field")]),
        ),
      );
      setEstimateError(t("required_fields_error"));
      return;
    }

    estimateAbortRef.current?.abort();
    const controller = new AbortController();
    estimateAbortRef.current = controller;

    setEstimating(true);
    setEstimate(null);
    setEstimateError("");

    try {
      const result = await estimatePublicQuote(
        {
          serviceKey: config.key,
          values: validation.data.values,
          additionalNotes: combinedNotes,
          customFieldKeys,
          locale: isRTL ? "ur" : "en",
        },
        controller.signal,
      );

      if (controller.signal.aborted) return;
      setEstimate(result);
    } catch (error) {
      if (controller.signal.aborted) return;

      if (error instanceof ApiError && error.status === 429) {
        const payload = error.payload as { retryAfterSeconds?: unknown } | null;
        const seconds =
          typeof payload?.retryAfterSeconds === "number"
            ? payload.retryAfterSeconds
            : 60;
        setEstimateError(t("estimate_rate_limited", { seconds }));
      } else {
        setEstimateError(t("estimate_error"));
      }
    } finally {
      if (estimateAbortRef.current === controller) {
        setEstimating(false);
      }
    }
  }

  function renderFinishingField(field: PrintingFieldConfig) {
    if (field.type === "multiselect") {
      const selectedOptions = Array.isArray(values[field.key])
        ? (values[field.key] as string[])
        : [];
      const groupLabel = fieldLabel(field);

      return (
        <fieldset key={field.key} className="min-w-0">
          <legend className="sr-only">{groupLabel}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2.5">
            {(field.options ?? []).map((option) => {
              const isSelected = selectedOptions.includes(option);
              return (
                <label
                  key={option}
                  className="flex cursor-pointer items-center gap-2 text-sm text-landing-copy dark:text-muted-foreground"
                >
                  <Checkbox
                    checked={isSelected}
                    onCheckedChange={(checked) =>
                      setFieldValue(
                        field,
                        checked === true
                          ? [...selectedOptions, option]
                          : selectedOptions.filter((item) => item !== option),
                      )
                    }
                  />
                  {option}
                </label>
              );
            })}
          </div>
          {errors[field.key] ? (
            <p className="mt-1 text-xs text-destructive" role="alert">
              {errors[field.key]}
            </p>
          ) : null}
        </fieldset>
      );
    }

    return (
      <FieldControl
        key={field.key}
        field={field}
        value={values[field.key]}
        error={errors[field.key]}
        required={isFieldRequired(field)}
        label={fieldLabel(field)}
        placeholder={fieldPlaceholder(field, fieldLabel(field))}
        onChange={(value) => setFieldValue(field, value)}
      />
    );
  }

  const estimateReady = Boolean(estimate?.pricingReady && estimate.amount !== null);
  const estimateNeedsReview = Boolean(estimate && !estimate.pricingReady && estimate.retryable === false);
  const quantity = Number(asText(values.quantity));
  const unitRange =
    estimateReady &&
    estimate &&
    Number.isFinite(quantity) &&
    quantity > 0 &&
    typeof estimate.lowAmount === "number" &&
    typeof estimate.highAmount === "number"
      ? formatPriceRange(
          Math.round((estimate.lowAmount / quantity) * 100) / 100,
          Math.round((estimate.highAmount / quantity) * 100) / 100,
          estimate.currency,
        )
      : null;

  return (
    <main
      dir={isRTL ? "rtl" : "ltr"}
      lang={locale}
      className="min-h-full text-foreground"
    >
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-y-0 end-0 hidden w-[46%] lg:block">
          <Image
            src="/03-testimonial-print-materials.png"
            alt={t("hero_image_alt")}
            fill
            priority
            sizes="(min-width: 1024px) 46vw, 1px"
            className="object-cover object-center [mask-image:linear-gradient(to_right,transparent,black_30%)] rtl:[mask-image:linear-gradient(to_left,transparent,black_30%)]"
          />
        </div>

        <div className="relative mx-auto max-w-[1040px] px-4 pt-4 sm:px-6 sm:pt-5 lg:px-8">
          <nav
            aria-label={t("breadcrumbs_label")}
            className="flex items-center gap-2 text-sm text-landing-muted dark:text-muted-foreground"
          >
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 transition-colors hover:text-landing-blue dark:hover:text-primary"
            >
              <Home className="size-4" aria-hidden="true" />
              {t("breadcrumb_home")}
            </Link>
            <span aria-hidden="true" className="text-landing-border dark:text-border">
              /
            </span>
            <span className="font-semibold text-landing-navy dark:text-foreground">
              {t("breadcrumb_current")}
            </span>
          </nav>

          <div className="max-w-xl pb-6 pt-4 sm:pb-7 lg:pb-8">
            <span className="inline-flex items-center gap-2 rounded-md bg-landing-ice px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-landing-blue dark:bg-primary/10 dark:text-primary">
              <FileText className="size-3.5" aria-hidden="true" />
              {t("eyebrow")}
            </span>
            <h1 className="mt-4 text-balance text-4xl font-extrabold tracking-tight text-landing-navy dark:text-foreground sm:text-5xl">
              {t("title")}
            </h1>
            <p className="mt-4 text-pretty text-base leading-relaxed text-landing-copy dark:text-muted-foreground sm:text-lg">
              {t("description")}
            </p>
          </div>
        </div>
      </section>

      <div className="mx-auto grid max-w-[1040px] gap-5 px-4 pb-10 sm:px-6 lg:grid-cols-[minmax(0,1fr)_290px] lg:items-start lg:gap-5 lg:px-8 lg:pb-12">
        <div className="min-w-0">
          <div className="overflow-hidden rounded-2xl border border-landing-border bg-card shadow-xl shadow-landing-navy/5 dark:border-border dark:bg-card dark:shadow-foreground/5">
            <section aria-labelledby="quote-service-heading" className="p-5 sm:p-6">
              <StepHeading
                step={1}
                id="quote-service-heading"
                title={t("choose_service_title")}
              />

              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative min-w-0 flex-1">
                  <Printer
                    className="pointer-events-none absolute start-3.5 top-1/2 z-10 size-5 -translate-y-1/2 text-landing-navy dark:text-foreground"
                    aria-hidden="true"
                  />
                  <Select value={selectedId} onValueChange={selectService}>
                    <SelectTrigger
                      aria-label={t("choose_service_title")}
                      className="!h-11 w-full rounded-lg border-landing-border bg-background pe-10 ps-11 text-sm font-medium shadow-none focus-visible:border-landing-blue focus-visible:ring-landing-blue/20 dark:border-border dark:bg-input/30"
                    >
                      <SelectValue placeholder={t("choose_service_placeholder")} />
                    </SelectTrigger>
                    <SelectContent
                      position="popper"
                      className="mt-0 w-[var(--radix-select-trigger-width)]"
                    >
                      {serviceOptions.map((option) => (
                        <SelectItem
                          key={option.service.id}
                          value={String(option.service.id)}
                        >
                          {option.localized?.title ?? option.service.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <button
                  type="button"
                  onClick={() => setShowServicePicker((current) => !current)}
                  className="inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-landing-blue transition-colors hover:bg-landing-ice focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-landing-blue/30 dark:text-primary dark:hover:bg-primary/10"
                  aria-expanded={showServicePicker}
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  {t("change_service")}
                </button>
              </div>

              {displayDescription ? (
                <p className="mt-2 text-xs leading-relaxed text-landing-muted dark:text-muted-foreground">
                  {displayDescription}
                </p>
              ) : null}

              {showServicePicker ? (
                <div className="mt-4 rounded-xl border border-landing-border bg-landing-surface/60 p-3 dark:border-border dark:bg-muted/20">
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-landing-muted dark:text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder={t("search_services")}
                      aria-label={t("search_services")}
                      className={cn(FIELD_CLASSES, "ps-9")}
                    />
                  </div>

                  {filteredServices.length === 0 ? (
                    <p className="mt-3 text-sm text-landing-muted dark:text-muted-foreground">
                      {t("no_services")}
                    </p>
                  ) : (
                    <div className="mt-3 grid max-h-64 gap-2 overflow-y-auto pe-1 sm:grid-cols-2">
                      {filteredServices.map((option) => {
                        const active = String(option.service.id) === selectedId;
                        const Icon = resolveServiceIcon(
                          option.localized?.icon ?? option.service.icon,
                          option.service.iconName,
                        );
                        const title = option.localized?.title ?? option.service.title;
                        const description =
                          option.localized?.description ?? option.service.description;

                        return (
                          <button
                            key={option.service.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => selectService(String(option.service.id))}
                            className={cn(
                              "group flex items-start gap-3 rounded-lg border p-3 text-start transition-colors",
                              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-landing-blue/30",
                              active
                                ? "border-landing-blue bg-landing-ice dark:border-primary dark:bg-primary/10"
                                : "border-landing-border bg-background hover:border-landing-blue/50 hover:bg-landing-surface dark:border-border dark:bg-input/20 dark:hover:bg-muted/30",
                            )}
                          >
                            <span
                              className={cn(
                                "flex size-9 shrink-0 items-center justify-center rounded-lg",
                                active
                                  ? "bg-landing-blue text-white dark:bg-primary dark:text-primary-foreground"
                                  : "bg-landing-ice text-landing-blue dark:bg-primary/10 dark:text-primary",
                              )}
                            >
                              <Icon className="size-4" aria-hidden="true" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-2 text-sm font-semibold text-landing-navy dark:text-foreground">
                                {title}
                                {active ? (
                                  <Check className="size-4 text-landing-blue dark:text-primary" aria-hidden="true" />
                                ) : null}
                              </span>
                              <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-landing-muted dark:text-muted-foreground">
                                {description}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}

              {serviceError ? (
                <p className="mt-3 text-sm text-destructive" role="alert">
                  {serviceError}
                </p>
              ) : null}
            </section>

            {!selected ? (
              <div className="border-t border-landing-border p-8 text-center dark:border-border">
                <Printer
                  className="mx-auto size-8 text-landing-muted dark:text-muted-foreground"
                  aria-hidden="true"
                />
                <p className="mt-2 text-sm text-landing-muted dark:text-muted-foreground">
                  {t("empty_state")}
                </p>
              </div>
            ) : (
              <>
                <SectionDivider />

                <section aria-labelledby="quote-order-heading" className="p-5 sm:p-6">
                  <StepHeading
                    step={2}
                    id="quote-order-heading"
                    title={t("order_details_title")}
                  />

                      <div className="mt-4 grid gap-x-5 gap-y-4 sm:grid-cols-2">
                    <div className="min-w-0">
                      <span className="text-sm font-semibold text-landing-copy dark:text-foreground">
                        {t("product_label")}
                        <span className="ms-1 text-destructive" aria-hidden="true">
                          *
                        </span>
                      </span>
                      <div className="mt-1.5 flex h-9 items-center rounded-lg border border-landing-border bg-landing-surface/60 px-3.5 text-sm font-medium text-landing-copy dark:border-border dark:bg-muted/20 dark:text-foreground">
                        <span className="truncate">
                          {displayTitle || t("summary_not_selected")}
                        </span>
                      </div>
                    </div>

                    {orderFields.map((field) => (
                      <FieldControl
                        key={field.key}
                        field={field}
                        value={values[field.key]}
                        error={errors[field.key]}
                        required={isFieldRequired(field)}
                        label={fieldLabel(field)}
                        placeholder={fieldPlaceholder(field, fieldLabel(field))}
                        onChange={(value) => setFieldValue(field, value)}
                      />
                    ))}
                  </div>
                </section>

                {specFields.length > 0 ? (
                  <>
                    <SectionDivider />

                    <section aria-labelledby="quote-specs-heading" className="p-5 sm:p-6">
                      <StepHeading
                        step={3}
                        id="quote-specs-heading"
                        title={t("specs_title")}
                      />

                  <div className="mt-4 grid gap-x-5 gap-y-4 sm:grid-cols-2">
                        {specFields.map((field) => (
                          <FieldControl
                            key={field.key}
                            field={field}
                            value={values[field.key]}
                            error={errors[field.key]}
                            required={isFieldRequired(field)}
                            label={fieldLabel(field)}
                            placeholder={fieldPlaceholder(field, fieldLabel(field))}
                            onChange={(value) => setFieldValue(field, value)}
                          />
                        ))}
                      </div>
                    </section>
                  </>
                ) : null}

                <SectionDivider />

                <section aria-labelledby="quote-finishing-heading" className="p-5 sm:p-6">
                  <StepHeading
                    step={4}
                    id="quote-finishing-heading"
                    title={t("finishing_title")}
                  />

                  <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_240px] lg:items-start">
                    <div className="space-y-3">
                      {finishingFields.length === 0 ? (
                        <p className="text-sm text-landing-muted dark:text-muted-foreground">
                          {t("no_finishing_options")}
                        </p>
                      ) : (
                        finishingFields.map(renderFinishingField)
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="quote-delivery-date"
                        className="text-xs font-semibold text-landing-copy dark:text-foreground"
                      >
                        {t("delivery_date_label")}
                      </label>
                      <Input
                        id="quote-delivery-date"
                        type="date"
                        value={requestedDeliveryDate}
                        onChange={(event) => {
                          setRequestedDeliveryDate(event.target.value);
                          resetEstimate();
                        }}
                        className={cn(FIELD_CLASSES, "mt-1.5")}
                      />
                    </div>
                  </div>
                </section>

                <SectionDivider />

                <section aria-labelledby="quote-artwork-heading" className="p-5 sm:p-6">
                  <StepHeading
                    step={5}
                    id="quote-artwork-heading"
                    title={t("artwork_title")}
                  />

                  <div className="mt-4 space-y-3">
                    {needsDesignService ? (
                      <div className="rounded-xl border border-landing-border bg-landing-surface/60 p-4 dark:border-border dark:bg-muted/20">
                        <label
                          htmlFor="quote-design-details"
                          className="text-sm font-semibold text-landing-copy dark:text-foreground"
                        >
                          {t("design_details_label")}
                        </label>
                        <p className="mt-1 text-xs leading-relaxed text-landing-muted dark:text-muted-foreground">
                          {t("design_details_hint")}
                        </p>
                        <Textarea
                          id="quote-design-details"
                          value={designDetails}
                          onChange={(event) => {
                            setDesignDetails(event.target.value);
                            resetEstimate();
                          }}
                          placeholder={t("design_details_placeholder")}
                          maxLength={5000}
                          className={cn(FIELD_CLASSES, "mt-3 min-h-24 bg-background")}
                        />
                      </div>
                    ) : (
                      <div>
                        {designs.length > 0 ? (
                          <ul className="mb-3 space-y-2">
                            {designs.map((file) => (
                              <li
                                key={file.key}
                                className="flex items-center gap-2 rounded-lg border border-landing-border bg-background px-3 py-2 text-sm dark:border-border"
                              >
                                <FileCheck2
                                  className="size-4 shrink-0 text-landing-blue dark:text-primary"
                                  aria-hidden="true"
                                />
                                <span className="min-w-0 flex-1 truncate">{file.name}</span>
                                <button
                                  type="button"
                                  aria-label={t("remove_file")}
                                  onClick={() => {
                                    setDesigns((current) =>
                                      current.filter((item) => item.key !== file.key),
                                    );
                                    resetEstimate();
                                  }}
                                  className="rounded p-1 text-landing-muted transition-colors hover:bg-landing-surface hover:text-landing-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-landing-blue/30 dark:text-muted-foreground dark:hover:bg-muted"
                                >
                                  <X className="size-4" aria-hidden="true" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : null}

                        {designs.length < MAX_ARTWORK_FILES ? (
                          <div className="rounded-xl border border-dashed border-landing-border bg-landing-surface/40 p-3 dark:border-border dark:bg-muted/20">
                            <UploadDropzone
                              endpoint="publicQuoteUploader"
                              config={{ mode: "auto" }}
                              disabled={uploading}
                              content={{
                                label: t("upload_label"),
                                button: t("upload_choose"),
                                allowedContent: t("upload_hint"),
                              }}
                              onBeforeUploadBegin={(files) => {
                                setUploadError("");
                                const allowed = files.filter(
                                  (file) => file.size <= MAX_ARTWORK_BYTES,
                                );
                                const remaining = MAX_ARTWORK_FILES - designs.length;
                                if (allowed.length < files.length) {
                                  setUploadError(t("upload_error"));
                                }
                                return allowed.slice(0, remaining);
                              }}
                              onUploadBegin={() => {
                                setUploading(true);
                                setUploadProgress(0);
                                setUploadError("");
                              }}
                              onUploadProgress={(progress) => setUploadProgress(progress)}
                              onClientUploadComplete={(files) => {
                                setDesigns((current) => [
                                  ...current,
                                  ...files.map((file) => ({
                                    url: file.url,
                                    key: file.key,
                                    name: file.name,
                                    size: file.size,
                                    type: file.type,
                                  })),
                                ]);
                                setUploading(false);
                                setUploadProgress(100);
                                resetEstimate();
                              }}
                              onUploadError={() => {
                                setUploading(false);
                                setUploadError(t("upload_error"));
                              }}
                              appearance={{
                                container:
                                  "!rounded-none !border-0 !bg-transparent !px-4 !py-3 ut-label:text-landing-navy ut-button:bg-landing-blue ut-button:text-white ut-button:hover:bg-landing-blue/90 ut-allowed-content:text-landing-muted dark:ut-label:text-foreground dark:ut-button:bg-primary",
                                uploadIcon: "!h-10 !w-10",
                                label: "!mt-2",
                                button: "!hidden",
                              }}
                            />
                            {uploading ? (
                              <p className="mt-2 text-xs text-landing-muted dark:text-muted-foreground">
                                {t("upload_uploading", { progress: uploadProgress })}
                              </p>
                            ) : null}
                            {uploadError ? (
                              <p className="mt-2 text-xs text-destructive" role="alert">
                                {uploadError}
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    )}

                    <div>
                      <label htmlFor="quote-notes" className="sr-only">
                        {t("notes_label")}
                      </label>
                      <Textarea
                        id="quote-notes"
                        value={notes}
                        onChange={(event) => {
                          setNotes(event.target.value);
                          resetEstimate();
                        }}
                        placeholder={t("notes_placeholder")}
                        maxLength={5000}
                        className={cn(FIELD_CLASSES, "min-h-20")}
                      />
                    </div>

                    {!needsDesignService ? (
                      <p className="flex items-center gap-2 text-xs text-landing-muted dark:text-muted-foreground">
                        <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-landing-muted text-white dark:bg-muted-foreground dark:text-background">
                          <Info className="size-2.5" aria-hidden="true" />
                        </span>
                        {t("upload_helper")}
                      </p>
                    ) : null}
                  </div>
                </section>

                <div className="border-t border-landing-border p-4 sm:p-5 dark:border-border">
                  <Button
                    type="button"
                    onClick={handleCalculate}
                    disabled={!selected || estimating}
                    className="h-12 w-full rounded-xl bg-landing-blue text-base font-semibold text-white shadow-lg shadow-landing-blue/20 hover:bg-landing-blue/90 dark:bg-primary dark:text-primary-foreground dark:shadow-primary/20"
                  >
                    {estimating ? (
                      <Loader2
                        className="size-5 animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                    ) : (
                      <Calculator className="size-5" aria-hidden="true" />
                    )}
                    {estimating ? t("calculating") : t("calculate_bottom")}
                    {!estimating ? (
                      <ArrowRight className="size-5" aria-hidden="true" />
                    ) : null}
                  </Button>
                  <p className="mt-3 flex items-center justify-center gap-1.5 text-xs font-medium text-landing-muted dark:text-muted-foreground">
                    <BadgeCheck
                      className="size-4 text-landing-blue dark:text-primary"
                      aria-hidden="true"
                    />
                    {t("bottom_note")}
                  </p>
                </div>
              </>
            )}
          </div>
        </div>

        <aside className="space-y-5 lg:sticky lg:top-24">
          <div className="overflow-hidden rounded-2xl border border-landing-border bg-card shadow-xl shadow-landing-navy/5 dark:border-border dark:bg-card dark:shadow-foreground/5">
            <div className="flex items-center gap-3 bg-landing-navy px-5 py-4 text-white dark:bg-primary dark:text-primary-foreground">
              <FileText className="size-5" aria-hidden="true" />
              <h2 className="text-lg font-bold">{t("summary_title")}</h2>
            </div>

            <div className="p-5">
              <dl className="space-y-4">
                {summaryItems.map(({ key, label, value, icon: Icon }) => (
                  <div key={key} className="flex items-start gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-landing-ice text-landing-blue dark:bg-primary/10 dark:text-primary">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <dt className="text-sm font-medium text-landing-muted dark:text-muted-foreground">
                        {label}
                      </dt>
                      <dd
                        className={cn(
                          "truncate text-sm font-semibold",
                          value
                            ? "text-landing-navy dark:text-foreground"
                            : "text-landing-muted dark:text-muted-foreground",
                        )}
                      >
                        {value || t("summary_not_selected")}
                      </dd>
                    </div>
                  </div>
                ))}
              </dl>

              <div className="mt-5 border-t border-landing-border/80 dark:border-border" />

              <div className="mt-4 rounded-xl bg-landing-ice p-4 text-center dark:bg-primary/10">
                <p className="text-sm font-semibold text-landing-blue dark:text-primary">
                  {t("summary_estimate")}
                </p>
                <p className="mt-1 text-3xl font-extrabold tracking-tight text-landing-navy dark:text-foreground">
                  {estimateReady && estimate
                    ? estimate.formattedAmount ?? estimate.amount
                    : `${t("summary_currency")} —`}
                </p>
                {estimateReady && estimate?.formattedRange ? (
                  <p className="mt-1 text-xs font-medium text-landing-blue dark:text-primary">
                    {t("summary_range")}: {estimate.formattedRange}
                  </p>
                ) : null}
                {unitRange ? (
                  <p className="mt-1 text-xs font-medium text-landing-copy dark:text-muted-foreground">
                    {t("summary_unit_range")}: {unitRange}
                  </p>
                ) : null}
                <p className="mt-1 text-xs leading-relaxed text-landing-muted dark:text-muted-foreground">
                  {t("summary_estimate_note")}
                </p>
              </div>

              {errors._form ? (
                <p className="mt-3 text-sm text-destructive" role="alert">
                  {errors._form}
                </p>
              ) : null}

              {estimateNeedsReview ? (
                <div className="mt-4 rounded-xl border border-landing-border bg-landing-surface/60 p-4 text-sm dark:border-border dark:bg-muted/20">
                  <p className="flex items-start gap-2 font-medium">
                    <Info
                      className="mt-0.5 size-4 shrink-0 text-landing-blue dark:text-primary"
                      aria-hidden="true"
                    />
                    {t("estimate_needs_review")}
                  </p>
                  <p className="mt-2 text-landing-muted dark:text-muted-foreground">
                    {t("disclaimer")}
                  </p>
                </div>
              ) : null}

              {estimate && !estimateReady && !estimateNeedsReview ? (
                <div className="mt-4 rounded-xl border border-landing-border bg-landing-surface/60 p-4 text-sm dark:border-border dark:bg-muted/20">
                  <p>{t("estimate_unavailable")}</p>
                </div>
              ) : null}

              {estimateError ? (
                <p className="mt-3 text-sm text-destructive" role="alert">
                  {estimateError}
                </p>
              ) : null}

              <div className="mt-4 grid gap-2">
                <Button
                  type="button"
                  onClick={handleCalculate}
                  disabled={!selected || estimating}
                  className="h-10 w-full rounded-lg bg-landing-blue text-sm font-semibold text-white hover:bg-landing-blue/90 dark:bg-primary dark:text-primary-foreground"
                >
                  {estimating ? (
                    <Loader2
                      className="size-4 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  ) : (
                    <Zap className="size-4" aria-hidden="true" />
                  )}
                  {estimating ? t("calculating") : t("calculate")}
                </Button>

                {estimate && !estimateReady ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleCalculate}
                    disabled={estimating}
                    className="h-10 w-full rounded-lg border-landing-blue/40 text-sm font-semibold text-landing-blue hover:bg-landing-ice dark:border-primary/40 dark:text-primary dark:hover:bg-primary/10"
                  >
                    {t("retry")}
                  </Button>
                ) : null}

                <Button
                  type="button"
                  variant="outline"
                  onClick={resetSelections}
                  className="h-10 w-full rounded-lg border-landing-blue/40 text-sm font-semibold text-landing-blue hover:bg-landing-ice dark:border-primary/40 dark:text-primary dark:hover:bg-primary/10"
                >
                  <RotateCcw className="size-4" aria-hidden="true" />
                  {t("reset")}
                </Button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-landing-border bg-card p-5 shadow-xl shadow-landing-navy/5 dark:border-border dark:bg-card dark:shadow-foreground/5">
            <h3 className="text-lg font-bold text-landing-navy dark:text-foreground">
              {t("why_title")}
            </h3>
            <ul className="mt-4 space-y-3">
              {[t("why_quality"), t("why_pricing"), t("why_delivery")].map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 text-sm font-medium text-landing-copy dark:text-muted-foreground"
                >
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-landing-blue text-white dark:bg-primary dark:text-primary-foreground">
                    <Check className="size-3.5" aria-hidden="true" />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </main>
  );
}

type StepHeadingProps = {
  step: number;
  id: string;
  title: string;
};

function StepHeading({ step, id, title }: StepHeadingProps) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-landing-navy text-sm font-bold text-white dark:bg-primary dark:text-primary-foreground">
        {step}
      </span>
      <h2
        id={id}
        className="text-xl font-bold tracking-tight text-landing-navy dark:text-foreground"
      >
        {title}
      </h2>
    </div>
  );
}

function SectionDivider() {
  return (
    <div
      aria-hidden="true"
      className="border-t border-landing-border/80 dark:border-border"
    />
  );
}

type FieldControlProps = {
  field: PrintingFieldConfig;
  value: QuoteValue | undefined;
  error?: string;
  required: boolean;
  label: string;
  placeholder: string;
  onChange: (value: QuoteValue) => void;
};

function FieldControl({
  field,
  value,
  error,
  required,
  label,
  placeholder,
  onChange,
}: FieldControlProps) {
  const id = `quote-field-${field.key}`;
  const describedBy = error ? `${id}-error` : undefined;
  const isMulti = field.type === "multiselect";
  const fullWidth = field.type === "multiselect";

  return (
    <div className={cn("min-w-0", fullWidth && "sm:col-span-2")}>
      <label
        htmlFor={isMulti ? undefined : id}
        className="text-sm font-semibold text-landing-copy dark:text-foreground"
      >
        {label}
        {required ? (
          <span className="ms-1 text-destructive" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>

      <div className="mt-1.5">
        {field.type === "select" ? (
          <Select
            value={typeof value === "string" ? value : ""}
            onValueChange={(next) => onChange(next)}
          >
            <SelectTrigger
              id={id}
              aria-label={label}
              aria-invalid={Boolean(error)}
              aria-describedby={describedBy}
              className={cn("w-full", FIELD_CLASSES)}
            >
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent
              position="popper"
              className="mt-0 w-[var(--radix-select-trigger-width)]"
            >
              {(field.options ?? []).map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : isMulti ? (
          <div
            role="group"
            aria-label={label}
            aria-describedby={describedBy}
            className="grid gap-2 rounded-lg border border-landing-border bg-background p-3 dark:border-border dark:bg-input/30 sm:grid-cols-2"
          >
            {(field.options ?? []).map((option) => {
              const selected = Array.isArray(value) && value.includes(option);
              return (
                <label
                  key={option}
                  className="flex items-center gap-2 text-sm text-landing-copy dark:text-muted-foreground"
                >
                  <Checkbox
                    checked={selected}
                    onCheckedChange={(checked) => {
                      const current = Array.isArray(value) ? value : [];
                      onChange(
                        checked === true
                          ? [...current, option]
                          : current.filter((item) => item !== option),
                      );
                    }}
                  />
                  {option}
                </label>
              );
            })}
          </div>
        ) : field.type === "number" ? (
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            min={field.min}
            max={field.max}
            value={
              typeof value === "number" || typeof value === "string" ? value : ""
            }
            placeholder={placeholder}
            aria-label={label}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            className={FIELD_CLASSES}
            onChange={(event) => {
              const raw = event.target.value;
              onChange(raw === "" ? "" : Number(raw));
            }}
          />
        ) : (
          <Input
            id={id}
            value={typeof value === "string" ? value : ""}
            maxLength={field.maxLength}
            placeholder={placeholder}
            aria-label={label}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            className={FIELD_CLASSES}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </div>

      {error ? (
        <p id={`${id}-error`} className="mt-1 text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
