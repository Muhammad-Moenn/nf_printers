import Image from "next/image";
import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Check,
  ChevronRight,
  FileCheck2,
  Layers,
  LayoutGrid,
  MessageCircle,
  Palette,
  Ruler,
  Scale,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { getLocale, getTranslations } from "@/lib/i18n/server";

import { Button } from "@/components/ui/button";
import { resolveServiceIcon } from "@/components/service-icons";
import type { ServiceProps } from "@/data/services";
import { Link } from "@/lib/i18n/navigation";
import {
  getPrintingServiceCategory,
  getPrintingServiceConfig,
  printingServiceRegistry,
  type PrintingFieldConfig,
  type PrintingServiceCategory,
} from "@/lib/printing/requirement-config";
import { getServiceSlug, normalizeServiceKey } from "@/lib/service-utils";
import { cn } from "@/lib/utils";

type ServiceDetailPageProps = {
  service: ServiceProps;
};

type LocalizedService = {
  title?: string;
  description?: string;
  details?: string;
  features?: unknown;
  options?: unknown;
  idealFor?: unknown;
  slug?: string;
  link?: string;
};

type SpecGroupDefinition = {
  key: string;
  icon: LucideIcon;
  fieldKeys: readonly string[];
};

const SPEC_GROUPS: readonly SpecGroupDefinition[] = [
  { key: "size", icon: Ruler, fieldKeys: ["size"] },
  {
    key: "paper",
    icon: Layers,
    fieldKeys: ["paperType", "innerPaperType", "coverPaperType", "stickerMaterial"],
  },
  { key: "weight", icon: Scale, fieldKeys: ["gsm", "innerGsm", "coverGsm"] },
  {
    key: "printing",
    icon: Palette,
    fieldKeys: ["colorMode", "innerColorMode", "sides", "innerSides", "coverPrintSides"],
  },
  {
    key: "binding",
    icon: BookOpen,
    fieldKeys: ["bindingStyle", "copyType", "setsPerBook", "calendarHardware"],
  },
  {
    key: "layout",
    icon: LayoutGrid,
    fieldKeys: [
      "innerLayout",
      "calendarType",
      "leafCount",
      "cutShape",
      "serialNumbering",
      "foldingType",
      "packaging",
      "deliveryFormat",
    ],
  },
  { key: "finishing", icon: Sparkles, fieldKeys: ["extraServices", "coverFinish"] },
];

const WHATSAPP_NUMBER = "923045033707";

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
}

function firstNonEmptyList(...lists: Array<readonly string[] | undefined>): string[] {
  for (const list of lists) {
    if (list && list.length > 0) return [...list];
  }
  return [];
}

function isLocalizedServiceMatch(
  entry: LocalizedService,
  service: ServiceProps,
): boolean {
  const serviceSlug = normalizeServiceKey(getServiceSlug(service));
  const serviceTitle = normalizeServiceKey(service.title);
  const entrySlug = entry.slug ? normalizeServiceKey(entry.slug) : undefined;
  const entryLinkSlug = entry.link?.match(/\/services\/([^/?#]+)/)?.[1];
  const normalizedEntryLinkSlug = entryLinkSlug
    ? normalizeServiceKey(entryLinkSlug)
    : undefined;
  const entryTitle = entry.title ? normalizeServiceKey(entry.title) : undefined;

  return (
    entrySlug === serviceSlug ||
    normalizedEntryLinkSlug === serviceSlug ||
    entryTitle === serviceTitle
  );
}

function resolveConfig(service: ServiceProps) {
  const slug = normalizeServiceKey(getServiceSlug(service));
  const titleSlug = normalizeServiceKey(service.title);

  return (
    getPrintingServiceConfig(slug) ??
    getPrintingServiceConfig(titleSlug) ??
    printingServiceRegistry.find(
      (candidate) =>
        candidate.enabled &&
        normalizeServiceKey(candidate.label) === titleSlug,
    ) ??
    getPrintingServiceConfig("custom-printing") ??
    printingServiceRegistry[0]
  );
}

function getCategoryTranslationKey(category: PrintingServiceCategory) {
  return `categories.${category}`;
}

export default async function ServiceDetailPage({
  service,
}: ServiceDetailPageProps) {
  const [locale, t, servicesT] = await Promise.all([
    getLocale(),
    getTranslations("home.service_detail"),
    getTranslations("home.servic_section"),
  ]);

  const isRTL = locale === "ur";
  const catalogEntries = servicesT.raw("services");
  const localizedServices: LocalizedService[] = Array.isArray(catalogEntries)
    ? (catalogEntries as LocalizedService[])
    : [];
  const localizedService = localizedServices.find((entry) =>
    isLocalizedServiceMatch(entry, service),
  );

  const config = resolveConfig(service);
  const category = getPrintingServiceCategory(config?.key ?? "custom-printing");
  const Icon = resolveServiceIcon(service.icon, service.iconName);
  const serviceSlug = getServiceSlug(service);
  const displayTitle = localizedService?.title || service.title;
  const displayDescription =
    localizedService?.description || service.description;
  const details =
    localizedService?.details ||
    service.details ||
    localizedService?.description ||
    service.description;
  const quoteHref = `/quote?service=${encodeURIComponent(serviceSlug)}`;
  const whatsappHref = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
    t("whatsapp_message", { service: displayTitle }),
  )}`;

  const features = firstNonEmptyList(
    readStringArray(localizedService?.features),
    service.features,
    readStringArray(t.raw(`fallback.features.${category}`)),
  );
  const idealFor = firstNonEmptyList(
    readStringArray(localizedService?.idealFor),
    service.idealFor,
    readStringArray(t.raw(`fallback.ideal_for.${category}`)),
  );
  const quoteSteps = readStringArray(t.raw(`quote.steps.${category}`));
  const prepTips = readStringArray(t.raw(`tips.${category}`));
  const categoryLabel = t(getCategoryTranslationKey(category));

  const fieldByKey = new Map(
    (config?.fields ?? []).map((field) => [field.key, field]),
  );
  const specGroups = SPEC_GROUPS.map((group) => {
    const fields = group.fieldKeys
      .map((key) => fieldByKey.get(key))
      .filter(
        (field): field is PrintingFieldConfig =>
          Boolean(
            field &&
              !field.key.startsWith("custom") &&
              (field.type === "select" || field.type === "multiselect") &&
              field.options?.length,
          ),
      );

    return { ...group, fields };
  }).filter((group) => group.fields.length > 0);

  const fieldLabel = (field: PrintingFieldConfig) =>
    t.has(`fields.${field.key}`) ? t(`fields.${field.key}`) : (field.label ?? field.key);

  const heroChips = specGroups
    .flatMap((group) => {
      const field = group.fields[0];
      const option = field?.options?.find((value) => value !== "Custom");
      return field && option
        ? [{ label: fieldLabel(field), value: option }]
        : [];
    })
    .slice(0, 3);

  const isRemoteImage = Boolean(
    service.imageUrl && /^https?:\/\//i.test(service.imageUrl),
  );

  return (
    <div dir={isRTL ? "rtl" : "ltr"} className="w-full overflow-x-hidden">
      <section
        aria-labelledby="service-detail-title"
        className="relative isolate overflow-hidden border-b border-border/60"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
        >
          <div className="absolute -start-24 top-8 size-72 rounded-full bg-primary/10 blur-3xl" />
          <div className="absolute -end-28 bottom-0 size-80 rounded-full bg-landing-sky/25 blur-3xl" />
          <div
            className="absolute end-8 top-12 size-24 opacity-45"
            style={{
              backgroundImage:
                "radial-gradient(color-mix(in oklab, var(--primary) 55%, transparent) 1.5px, transparent 1.5px)",
              backgroundSize: "14px 14px",
            }}
          />
        </div>

        <div className="mx-auto w-full max-w-[var(--hero-max-width)] px-[var(--hero-padding-x)] py-[var(--space-8)] sm:px-[var(--space-6)] sm:py-[var(--space-10)] lg:px-[var(--space-8)] lg:py-[var(--space-12)]">
          <nav
            aria-label={t("breadcrumb_label")}
            className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm"
          >
            <Link href="/" className="transition-colors hover:text-primary-text">
              {t("breadcrumb_home")}
            </Link>
            <ChevronRight
              aria-hidden="true"
              className="size-3.5 shrink-0 rtl:rotate-180"
            />
            <Link
              href="/services"
              className="transition-colors hover:text-primary-text"
            >
              {t("breadcrumb_services")}
            </Link>
            <ChevronRight
              aria-hidden="true"
              className="size-3.5 shrink-0 rtl:rotate-180"
            />
            <span aria-current="page" className="min-w-0 break-words text-heading">
              {displayTitle}
            </span>
          </nav>

          <div className="mt-[var(--space-6)] grid items-center gap-[var(--space-6)] lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-[var(--space-8)]">
            <div className="min-w-0">
              <span className="landing-eyebrow">
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {categoryLabel}
              </span>

              <h1
                id="service-detail-title"
                className="mt-[var(--space-4)] max-w-3xl font-hero text-hero font-bold leading-hero tracking-hero text-heading"
              >
                {displayTitle}
              </h1>

              <p className="landing-section-description mt-[var(--space-4)] max-w-2xl text-base sm:text-lg">
                {displayDescription || details}
              </p>

              {details && details !== displayDescription ? (
                <p className="mt-[var(--space-3)] max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base sm:leading-7 dark:text-neutral-300">
                  {details}
                </p>
              ) : null}

              <div className="mt-[var(--space-6)] flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <Button
                  asChild
                  size="lg"
                  className="group min-h-12 rounded-full !px-[var(--space-6)] font-hero text-control font-semibold text-primary-foreground shadow-[var(--shadow-md)] transition-transform duration-300 hover:-translate-y-0.5 hover:bg-primary-hover motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                >
                  <Link href={quoteHref} className="flex items-center gap-2">
                    {t("primary_cta")}
                    <ArrowRight
                      aria-hidden="true"
                      className="size-4 transition-transform duration-300 group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                    />
                  </Link>
                </Button>

                <Button
                  asChild
                  size="lg"
                  variant="outline"
                  className="group min-h-12 rounded-full border-primary-border/70 bg-card/80 !px-[var(--space-5)] font-hero text-control font-semibold text-heading shadow-[var(--shadow-sm)] transition-transform duration-300 hover:-translate-y-0.5 hover:bg-primary-soft motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                >
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2"
                  >
                    <MessageCircle aria-hidden="true" className="size-4" />
                    {t("whatsapp_cta")}
                  </a>
                </Button>
              </div>

              <ul className="mt-[var(--space-5)] flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium text-muted-foreground sm:text-sm">
                {[
                  t("trust_quality"),
                  t("trust_pricing"),
                  t("trust_turnaround"),
                ].map((item) => (
                  <li key={item} className="inline-flex items-center gap-1.5">
                    <BadgeCheck
                      aria-hidden="true"
                      className="size-4 shrink-0 text-primary-text"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="relative mx-auto w-full max-w-xl lg:mx-0 lg:max-w-none">
              <div className="relative aspect-[4/3] overflow-hidden rounded-[var(--radius-3xl)] border border-primary-border/60 bg-gradient-to-br from-primary-soft via-card to-card shadow-[var(--landing-card-shadow)] dark:border-on-color/10 dark:from-primary/10 dark:via-background dark:to-background">
                {service.imageUrl && isRemoteImage ? (
                  <img
                    src={service.imageUrl}
                    alt={t("image_alt", { service: displayTitle })}
                    className="absolute inset-0 size-full object-cover"
                  />
                ) : service.imageUrl ? (
                  <Image
                    src={service.imageUrl}
                    alt={t("image_alt", { service: displayTitle })}
                    fill
                    priority
                    sizes="(max-width: 1023px) 92vw, 46vw"
                    className="object-cover"
                  />
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
                    <span className="flex size-24 items-center justify-center rounded-[var(--radius-2xl)] border border-primary-border/70 bg-card/90 text-primary-text shadow-[var(--shadow-md)] dark:border-on-color/15 dark:bg-background/80">
                      <Icon aria-hidden="true" className="size-12" />
                    </span>
                    <span className="font-hero text-sm font-semibold uppercase tracking-wide text-primary-text dark:text-primary-soft-foreground">
                      {t("visual_label")}
                    </span>
                  </div>
                )}

                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-landing-navy/45 via-transparent to-transparent" />

                {heroChips.length > 0 ? (
                  <div className="absolute inset-x-3 bottom-3 flex flex-wrap gap-2 sm:inset-x-4 sm:bottom-4">
                    {heroChips.map((chip) => (
                      <span
                        key={`${chip.label}-${chip.value}`}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-on-color/20 bg-landing-navy/75 px-3 py-1.5 text-[11px] font-medium text-on-color shadow-[var(--shadow-sm)] backdrop-blur sm:text-xs"
                      >
                        <span className="text-on-color/70">{chip.label}</span>
                        <span className="truncate">{chip.value}</span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section
        aria-labelledby="service-quote-heading"
        className="relative py-[var(--space-10)] sm:py-[var(--space-12)]"
      >
        <div className="mx-auto w-full max-w-[var(--hero-max-width)] px-[var(--hero-padding-x)] sm:px-[var(--space-6)] lg:px-[var(--space-8)]">
          <div className="rounded-[var(--radius-3xl)] border border-primary-border/60 bg-card/85 p-[var(--space-5)] shadow-[var(--landing-card-shadow)] sm:p-[var(--space-7)] lg:p-[var(--space-8)] dark:border-on-color/10 dark:bg-background/80">
            <div className="max-w-3xl">
              <span className="landing-eyebrow">
                <FileCheck2 aria-hidden="true" className="size-4 shrink-0" />
                {t("quote_eyebrow")}
              </span>
              <h2
                id="service-quote-heading"
                className="landing-section-title mt-[var(--space-4)]"
              >
                {t("quote_title")}
              </h2>
              <p className="landing-section-description mt-[var(--space-3)]">
                {t("quote_description", { service: displayTitle })}
              </p>
            </div>

            <ol className="mt-[var(--space-6)] grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {quoteSteps.map((step, index) => (
                <li
                  key={step}
                  className="relative flex min-w-0 gap-3 rounded-[var(--radius-2xl)] border border-border/70 bg-background/70 p-4 dark:border-on-color/10 dark:bg-background/60"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                    {index + 1}
                  </span>
                  <span className="min-w-0 break-words text-sm font-medium leading-6 text-heading">
                    {step}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section
        id="specifications"
        aria-labelledby="service-specs-heading"
        className="relative py-[var(--space-8)] sm:py-[var(--space-10)]"
      >
        <div className="mx-auto w-full max-w-[var(--hero-max-width)] px-[var(--hero-padding-x)] sm:px-[var(--space-6)] lg:px-[var(--space-8)]">
          <div className="grid gap-[var(--space-6)] lg:grid-cols-[minmax(0,1.45fr)_minmax(0,0.8fr)] lg:gap-[var(--space-8)]">
            <div className="min-w-0">
              <span className="landing-eyebrow">
                <Layers aria-hidden="true" className="size-4 shrink-0" />
                {t("specs_eyebrow")}
              </span>
              <h2
                id="service-specs-heading"
                className="landing-section-title mt-[var(--space-4)]"
              >
                {t("specs_title")}
              </h2>
              <p className="landing-section-description mt-[var(--space-3)]">
                {t("specs_description", { service: displayTitle })}
              </p>

              {specGroups.length > 0 ? (
                <div className="mt-[var(--space-6)] grid gap-3 sm:grid-cols-2">
                  {specGroups.map((group) => {
                    const GroupIcon = group.icon;

                    return (
                      <article
                        key={group.key}
                        className="min-w-0 rounded-[var(--radius-2xl)] border border-border/70 bg-card/85 p-4 shadow-[var(--shadow-sm)] dark:border-on-color/10 dark:bg-background/70"
                      >
                        <div className="flex items-center gap-2">
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-text dark:bg-primary/15 dark:text-primary-soft-foreground">
                            <GroupIcon aria-hidden="true" className="size-4" />
                          </span>
                          <h3 className="min-w-0 break-words font-hero text-sm font-bold text-heading">
                            {t.has(`groups.${group.key}`)
                              ? t(`groups.${group.key}`)
                              : group.key}
                          </h3>
                        </div>

                        <dl className="mt-3 space-y-3">
                          {group.fields.map((field) => {
                            const options = (field.options ?? []).filter(
                              (option) => option !== "Custom",
                            );
                            const visibleOptions = options.slice(0, 8);
                            const hiddenCount = options.length - visibleOptions.length;

                            return (
                              <div key={field.key} className="min-w-0">
                                <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                  {fieldLabel(field)}
                                </dt>
                                <dd className="mt-1.5">
                                  <ul className="flex flex-wrap gap-1.5">
                                    {visibleOptions.map((option) => (
                                      <li
                                        key={option}
                                        className="max-w-full break-words rounded-full border border-primary-border/60 bg-primary-soft px-2.5 py-1 text-[11px] font-medium text-primary-text dark:border-on-color/15 dark:bg-primary/15 dark:text-primary-soft-foreground"
                                      >
                                        {option}
                                      </li>
                                    ))}
                                    {hiddenCount > 0 ? (
                                      <li className="rounded-full border border-dashed border-border px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                                        {t("more_options", { count: hiddenCount })}
                                      </li>
                                    ) : null}
                                  </ul>
                                </dd>
                              </div>
                            );
                          })}
                        </dl>
                      </article>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <aside className="min-w-0 space-y-3">
              {features.length > 0 ? (
                <div className="rounded-[var(--radius-2xl)] border border-border/70 bg-card/85 p-5 shadow-[var(--shadow-sm)] dark:border-on-color/10 dark:bg-background/70">
                  <h3 className="font-hero text-base font-bold text-heading">
                    {t("features_title")}
                  </h3>
                  <ul className="mt-3 space-y-2.5">
                    {features.map((feature) => (
                      <li
                        key={feature}
                        className="flex min-w-0 gap-2 text-sm leading-6 text-muted-foreground dark:text-neutral-300"
                      >
                        <Check
                          aria-hidden="true"
                          className="mt-1 size-4 shrink-0 text-primary-text"
                        />
                        <span className="min-w-0 break-words">{feature}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {idealFor.length > 0 ? (
                <div className="rounded-[var(--radius-2xl)] border border-border/70 bg-card/85 p-5 shadow-[var(--shadow-sm)] dark:border-on-color/10 dark:bg-background/70">
                  <h3 className="font-hero text-base font-bold text-heading">
                    {t("ideal_for_title")}
                  </h3>
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {idealFor.map((item) => (
                      <li
                        key={item}
                        className="max-w-full break-words rounded-full border border-accent-border/70 bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent-text dark:border-on-color/15 dark:bg-accent/15 dark:text-accent-soft-foreground"
                      >
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {prepTips.length > 0 ? (
                <div className="rounded-[var(--radius-2xl)] border border-primary-border/60 bg-primary-soft p-5 dark:border-on-color/15 dark:bg-primary/10">
                  <h3 className="font-hero text-base font-bold text-heading">
                    {t("tips_title")}
                  </h3>
                  <ul className="mt-3 space-y-2.5">
                    {prepTips.map((tip) => (
                      <li
                        key={tip}
                        className="flex min-w-0 gap-2 text-sm leading-6 text-heading/85 dark:text-neutral-200"
                      >
                        <span
                          aria-hidden="true"
                          className="mt-2 size-1.5 shrink-0 rounded-full bg-primary"
                        />
                        <span className="min-w-0 break-words">{tip}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </aside>
          </div>
        </div>
      </section>

      <section
        aria-labelledby="service-cta-heading"
        className="relative overflow-hidden py-[var(--space-10)] sm:py-[var(--space-12)]"
      >
        <div className="mx-auto w-full max-w-[var(--hero-max-width)] px-[var(--hero-padding-x)] sm:px-[var(--space-6)] lg:px-[var(--space-8)]">
          <div
            className={cn(
              "relative isolate overflow-hidden rounded-[var(--radius-3xl)] border border-primary-border/40 px-[var(--space-5)] py-[var(--space-7)] shadow-[var(--shadow-lg)] sm:px-[var(--space-8)] sm:py-[var(--space-8)] lg:px-[var(--space-10)]",
              isRTL
                ? "bg-gradient-to-l from-[var(--landing-footer)] via-primary-hover to-primary"
                : "bg-gradient-to-bl from-primary to-[var(--landing-footer)]",
            )}
          >
            <Image
              src="/printingImage.jpg"
              alt=""
              aria-hidden="true"
              width={960}
              height={640}
              sizes="(max-width: 639px) 64vw, (max-width: 1023px) 52vw, 44vw"
              className={cn(
                "pointer-events-none absolute bottom-0 end-0 z-0 h-full w-[64%] object-cover object-right-bottom opacity-25 mix-blend-luminosity sm:w-[52%] lg:w-[44%]",
                isRTL && "object-left-bottom",
              )}
            />

            <div className="relative z-10 max-w-2xl">
              <h2
                id="service-cta-heading"
                className="landing-section-title text-on-color"
              >
                {t("cta_title", { service: displayTitle })}
              </h2>
              <p className="landing-section-description mt-[var(--space-3)] text-on-color/85">
                {t("cta_description")}
              </p>

              <div className="mt-[var(--space-5)] flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <Button
                  asChild
                  size="lg"
                  className="group min-h-12 rounded-full bg-on-color !px-[var(--space-5)] font-hero text-control font-bold text-primary-text shadow-[var(--shadow-md)] transition-transform duration-300 hover:-translate-y-0.5 hover:bg-primary-soft motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                >
                  <Link href={quoteHref} className="flex items-center gap-2">
                    {t("primary_cta")}
                    <ArrowRight
                      aria-hidden="true"
                      className="size-4 transition-transform duration-300 group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                    />
                  </Link>
                </Button>

                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-on-color/30 px-4 font-hero text-sm font-semibold text-on-color transition-colors hover:bg-on-color/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-on-color/70"
                >
                  <MessageCircle aria-hidden="true" className="size-4" />
                  {t("whatsapp_cta")}
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
