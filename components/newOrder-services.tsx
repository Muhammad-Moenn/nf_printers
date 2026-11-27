"use client";

import { useSaveDesign, useUserDesigns } from "@/lib/query/hooks/use-designs";
import { useReorderOrder } from "@/lib/query/hooks/use-orders";
import { usePricingEstimate } from "@/lib/query/hooks/use-pricing";
import { newOrderPrintingDetailsSchema } from "@/app/schemas/order-printing-details";
import { analyzePrintingRequirement, researchLocalMarketRates } from "@/lib/data/printing-requirements";
import {
  cancelOrderDraft as cancelSavedOrderDraft,
  getOrderDraft,
  listOrderDrafts,
  saveOrderDraft,
  submitOrderDraft,
  type OrderDraftListItem,
} from "@/lib/data/order-drafts-client";
import type { OrderDraftSnapshot } from "@/app/schemas/order-draft";
import { useCartStore } from "@/app/store/cart-store";
import { ApiError } from "@/lib/api/client";
import { customPrintService, services, type ServiceProps } from "@/data/services";
import {
  fieldOptions,
  getFinishesForService,
  type CustomFieldKey,
  printingServiceRegistry,
  requirementOptions,
} from "@/lib/printing/requirement-config";
import type { Order } from "@/types/order";
import type { RequirementAnalysisResponse } from "@/lib/ai/requirements/schema";
import { validateDesignFileSelection } from "@/lib/ai/requirements/design-file";
import { RequirementClarificationChat } from "@/components/requirement-clarification-chat";
import { UploadDropzone } from "@/utils/uploadthing";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Archive,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Check,
  CircleHelp,
  FileText,
  Image as ImageIcon,
  Layers,
  LoaderCircle,
  Minus,
  NotebookPen,
  Plus,
  Printer,
  Receipt,
  Scissors,
  Search,
  ShieldCheck,
  ShoppingCart,
  Sticker,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "react-toastify";

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  notebookPen: NotebookPen,
  bookOpen: BookOpen,
  layers: Layers,
  fileText: FileText,
  archive: Archive,
  printer: Printer,
  image: ImageIcon,
  receipt: Receipt,
  sticker: Sticker,
  calendarDays: CalendarDays,
  scissors: Scissors,
  shieldCheck: ShieldCheck,
};
const featuredTitles = [
  "File & Document Printing",
  "Book Printing",
  "Title & Cover Printing",
  "Poster Printing",
  "Invoice & Receipt Books",
];
const orderServiceOptions = [...services, customPrintService];
const paperTypes = [...fieldOptions.paperType];
const sizes = [...requirementOptions.size];
const weights = fieldOptions.gsm.map((gsm) => gsm.replace(/ GSM$/, ""));
type DesignFile = {
  url: string;
  key: string;
  size?: number | null;
  name?: string;
  type?: string;
};
const MAX_DESIGN_FILES = 3;
const freshOrder = (): Order => ({
  id: "",
  service: "",
  product: "",
  quantity: "1",
  quantityUnit: "",
  paperType: "",
  paperBrand: "",
  size: "",
  customWidth: undefined,
  customHeight: undefined,
  sizeUnit: "",
  gsm: "",
  colorMode: "",
  colorCount: undefined,
  sides: "",
  pageCount: undefined,
  country: "",
  city: "",
  amount: "0",
  designs: [],
  finishingOptions: [],
  requirements: "",
  orderDate: new Date(),
  deliveryDate: null,
  isReorder: false,
});
const fieldClass =
  "h-9 w-full rounded-control border-border bg-card text-sm shadow-none focus-visible:ring-2 focus-visible:ring-primary/20 dark:border-on-color/15 dark:bg-neutral-900";

function dateInputValue(value: Date | string | null | undefined) {
  if (!value) return "";
  if (typeof value === "string") return value.slice(0, 10);
  return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
}

function makeDraftSnapshot(
  draft: Order,
  customFields: Partial<Record<CustomFieldKey, boolean>>,
): OrderDraftSnapshot {
  const dateValue = draft.deliveryDate ? new Date(draft.deliveryDate) : null;
  return {
    form: {
      service: draft.service,
      product: draft.product,
      quantity: draft.quantity,
      quantityUnit: draft.quantityUnit || null,
      paperType: draft.paperType || "",
      paperBrand: draft.paperBrand || null,
      size: draft.size || "",
      customWidth: draft.customWidth ?? null,
      customHeight: draft.customHeight ?? null,
      sizeUnit: draft.sizeUnit === "mm" || draft.sizeUnit === "cm" || draft.sizeUnit === "in"
        ? draft.sizeUnit
        : null,
      gsm: draft.gsm || "",
      colorMode: draft.colorMode || "",
      colorCount: draft.colorCount ?? null,
      sides: draft.sides || "",
      pageCount: draft.pageCount ?? null,
      country: draft.country || null,
      city: draft.city || null,
      designs: ((draft.designs ?? []) as DesignFile[]).map((design) => ({
        url: design.url,
        key: design.key,
        size: design.size ?? null,
        name: design.name ?? design.key.split("/").pop() ?? "design",
        type: design.type ?? "",
      })),
      finishingOptions: draft.finishingOptions ?? [],
      requirements: draft.requirements ?? "",
      deliveryDate: dateValue && !Number.isNaN(dateValue.getTime())
        ? dateValue.toISOString()
        : null,
      isReorder: Boolean(draft.isReorder),
    },
    customFields: Object.fromEntries(
      Object.entries(customFields).filter(([, enabled]) => enabled),
    ),
  };
}

function formatEstimateCurrency(amount: number, currency: string | null) {
  if (!currency) return amount.toLocaleString();
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

function estimateRetryAfterSeconds(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 429 || !error.payload || typeof error.payload !== "object") {
    return null;
  }
  const seconds = (error.payload as Record<string, unknown>).retryAfterSeconds;
  return typeof seconds === "number" && Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : null;
}

export default function NewOrderServices({ userId }: { userId: string }) {
  const tOrder = useTranslations("newOrder");
  const tRequirement = useTranslations("printingRequirement.fields");
  const locale = useLocale();
  const analysisFieldLabels: Record<string, string> = {
    product: tRequirement("product"),
    customerName: tRequirement("customerName"),
    quantity: tRequirement("quantity"),
    paperType: tRequirement("paperType"),
    size: tRequirement("size"),
    width: tRequirement("width"),
    height: tRequirement("height"),
    sizeUnit: tOrder("sizeUnit"),
    gsm: tRequirement("gsm"),
    colorCount: tOrder("colorCount"),
    colorMode: tRequirement("colorMode"),
    sides: tRequirement("sides"),
    extraServices: tRequirement("extraServices"),
    paperBrand: tOrder("paperBrand"),
    quantityUnit: tOrder("quantityUnit"),
    country: tOrder("country"),
    city: tOrder("city"),
    pageCount: tOrder("pageCount"),
  };
  const addToCart = useCartStore((s) => s.addToCart);
  const [draft, setDraft] = useState<Order>(freshOrder);
  const [entryMode, setEntryMode] = useState<"fields" | "describe" | "both">("fields");
  const [orderDraftId, setOrderDraftId] = useState<string>();
  const orderDraftIdRef = useRef<string | undefined>(undefined);
  const draftSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftSaveInFlightRef = useRef<Promise<string> | null>(null);
  const initialDraftSaveStartedRef = useRef(false);
  const [savedDrafts, setSavedDrafts] = useState<OrderDraftListItem[]>([]);
  const [draftSaving, setDraftSaving] = useState(false);
  const [draftSaveError, setDraftSaveError] = useState(false);
  const [resumingDraft, setResumingDraft] = useState(false);
  const [customFields, setCustomFields] = useState<
    Partial<Record<CustomFieldKey, boolean>>
  >({});
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [designDialog, setDesignDialog] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [analysis, setAnalysis] = useState<RequirementAnalysisResponse | null>(null);
  const [analysisError, setAnalysisError] = useState(false);
  const [analysisErrorMessage, setAnalysisErrorMessage] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const analyzeLockRef = useRef(false);
  const [clarifying, setClarifying] = useState(false);
  const [researchingRates, setResearchingRates] = useState(false);
  const [unreadableDesignCount, setUnreadableDesignCount] = useState(0);
  const analysisInputVersionRef = useRef(0);
  const [reorderSourceId, setReorderSourceId] = useState("");
  const { data: savedDesigns = [] } = useUserDesigns(userId);
  const saveDesignMutation = useSaveDesign(userId);
  const [reorderId, setReorderId] = useState<string | null>(null);
  const { data: reorderSource, isError: reorderError } = useReorderOrder(
    userId,
    reorderId
  );
  const appliedReorderRef = useRef<string | null>(null);
  const {
    data: pricingResult,
    isFetching: pricingLoading,
    isError: pricingError,
    error: pricingQueryError,
    refetch: refetchPricingEstimate,
  } = usePricingEstimate({
    ...(draft as unknown as Record<string, unknown>),
    ...(analysis?.status === "READY_FOR_NEXT_PHASE" && analysis.requirementsComplete ? { analysisId: analysis.analysisId } : {}),
  }, {
    enabled: Boolean(analysis?.status === "READY_FOR_NEXT_PHASE" && analysis.requirementsComplete),
  });
  const pricing =
    analysis?.status === "READY_FOR_NEXT_PHASE" && analysis.requirementsComplete && pricingResult && !pricingError &&
      pricingResult.analysisId === analysis.analysisId
      ? {
          formattedAmount: pricingResult.formattedAmount,
          predictedAmount: pricingResult.predictedAmount,
        }
      : null;
  const pricingResultMatchesAnalysis = Boolean(
    analysis?.status === "READY_FOR_NEXT_PHASE" && pricingResult?.analysisId === analysis.analysisId,
  );
  const pricingRetryAfterSeconds = estimateRetryAfterSeconds(pricingQueryError);
  const pricingReady = pricingResultMatchesAnalysis
    ? pricingResult?.pricingReady === true
    : analysis?.pricingReady === true;
  const adminReviewRequired = pricingResultMatchesAnalysis
    ? Boolean(pricingResult?.adminReviewRequired) && !pricingResult?.retryable
    : Boolean(analysis?.adminReviewRequired);
  const estimatePlaceholder = Boolean(
    pricingResultMatchesAnalysis &&
    pricingResult?.retryable &&
    pricingResult.components?.length === 1 &&
    pricingResult.components[0]?.componentKey === "component_discovery",
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reorder = params.get("reorder");
    setReorderId(reorder);

    if (reorder) return;

    const requestedService = params.get("service")?.trim();
    const serviceTitle =
      params.get("custom") === "1" ? customPrintService.title : requestedService;
    if (!serviceTitle || serviceTitle.length > 120) return;
    const selectedService = orderServiceOptions.find(
      (service) => service.title.toLocaleLowerCase() === serviceTitle.toLocaleLowerCase(),
    );
    const selectedTitle = selectedService?.title ?? serviceTitle;

    setDraft((current) => ({
      ...current,
      service: selectedTitle,
      product: selectedTitle,
    }));
    if (selectedTitle === customPrintService.title) setShowAll(true);
  }, []);

  const visibleServices = useMemo(() => {
    const includeSelected =
      Boolean(draft.service) && !featuredTitles.includes(draft.service);
    const list =
      showAll || query || includeSelected
        ? orderServiceOptions
        : orderServiceOptions.filter((s) => featuredTitles.includes(s.title));
    const selectedServiceIsKnown = orderServiceOptions.some(
      (service) => service.title === draft.service,
    );
    const selectedServiceOption: ServiceProps | null =
      draft.service && !selectedServiceIsKnown
        ? {
            id: `selected-${draft.service}`,
            title: draft.service,
            description: "Selected from the Services page.",
            icon: "printer",
            iconColor: "text-primary-text",
            iconBg: "bg-primary/10",
            link: "/user-dashboard/new-order",
          }
        : null;
    const servicesToFilter = selectedServiceOption
      ? [selectedServiceOption, ...list]
      : list;
    return servicesToFilter.filter((s) =>
      `${s.title} ${s.description}`.toLowerCase().includes(query.toLowerCase()),
    );
  }, [draft.service, query, showAll]);
  const selectedServiceConfig = printingServiceRegistry.find(
    (service) => service.enabled && service.label === draft.service,
  );
  const pageCountApplies = Boolean(
    selectedServiceConfig?.extraFields.some((field) => field.key === "pageCount"),
  );
  const relevantFinishes = getFinishesForService(draft.service);
  const selectedDesigns = (draft.designs ?? []) as DesignFile[];

  const refreshSavedDrafts = async () => {
    try {
      const result = await listOrderDrafts();
      setSavedDrafts(result.drafts);
    } catch {
      // Draft autosave and the current form remain usable if the list request fails.
    }
  };

  const persistDraftSnapshot = async (snapshot = makeDraftSnapshot(draft, customFields)) => {
    while (draftSaveInFlightRef.current) {
      await draftSaveInFlightRef.current.catch(() => undefined);
    }
    const saving = saveOrderDraft(orderDraftIdRef.current, snapshot).then((result) => {
      orderDraftIdRef.current = result.id;
      setOrderDraftId(result.id);
      setDraftSaveError(false);
      setSavedDrafts((current) => [
        {
          id: result.id,
          snapshot,
          updatedAt: result.updatedAt,
          analysisStale: result.analysisStale,
        },
        ...current.filter((item) => item.id !== result.id),
      ].slice(0, 10));
      return result.id;
    });
    draftSaveInFlightRef.current = saving;
    setDraftSaving(true);
    try {
      return await saving;
    } finally {
      if (draftSaveInFlightRef.current === saving) draftSaveInFlightRef.current = null;
      setDraftSaving(false);
    }
  };

  useEffect(() => {
    void refreshSavedDrafts();
  }, [userId]);

  useEffect(() => {
    const hasDraftContent = Boolean(
      draft.service ||
      draft.requirements?.trim() ||
      selectedDesigns.length ||
      draft.quantity !== "1" ||
      draft.quantityUnit ||
      draft.paperType ||
      draft.paperBrand ||
      draft.size ||
      draft.customWidth ||
      draft.customHeight ||
      draft.gsm ||
      draft.colorMode ||
      draft.colorCount != null ||
      draft.sides ||
      draft.pageCount != null ||
      draft.country ||
      draft.city ||
      draft.finishingOptions?.length ||
      draft.deliveryDate ||
      Object.values(customFields).some(Boolean),
    );
    if (!hasDraftContent || uploading || resumingDraft) return;
    if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
    const snapshot = makeDraftSnapshot(draft, customFields);
    if (!orderDraftIdRef.current && !initialDraftSaveStartedRef.current) {
      initialDraftSaveStartedRef.current = true;
      void persistDraftSnapshot(snapshot).catch(() => {
        initialDraftSaveStartedRef.current = false;
        setDraftSaveError(true);
      });
      return;
    }
    draftSaveTimerRef.current = setTimeout(() => {
      void persistDraftSnapshot(snapshot).catch(() => setDraftSaveError(true));
    }, 1200);
    return () => {
      if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
    };
  }, [draft, customFields, uploading, resumingDraft]);

  const handleResumeDraft = async (id: string) => {
    if (resumingDraft) return;
    setResumingDraft(true);
    try {
      const saved = await getOrderDraft(id);
      const form = saved.snapshot.form;
      orderDraftIdRef.current = saved.id;
      initialDraftSaveStartedRef.current = true;
      setOrderDraftId(saved.id);
      setDraft({
        ...freshOrder(),
        ...form,
        amount: "0",
        orderDate: new Date(),
      });
      setCustomFields(saved.snapshot.customFields as Partial<Record<CustomFieldKey, boolean>>);
      setAnalysis(saved.analysis);
      setAnalysisError(false);
      setAnalysisErrorMessage("");
      setEntryMode(!form.service && form.requirements?.trim() ? "describe" : "fields");
      setErrors({});
      setReorderSourceId("");
      if (form.service === customPrintService.title) setShowAll(true);
      toast.success(tOrder("draftResumed"));
    } catch {
      toast.error(tOrder("draftResumeFailed"));
      await refreshSavedDrafts();
    } finally {
      setResumingDraft(false);
    }
  };

  const handleDiscardDraft = async (id: string) => {
    try {
      if (orderDraftIdRef.current === id && draftSaveTimerRef.current) {
        clearTimeout(draftSaveTimerRef.current);
      }
      if (draftSaveInFlightRef.current) await draftSaveInFlightRef.current;
      await cancelSavedOrderDraft(id);
      setSavedDrafts((current) => current.filter((item) => item.id !== id));
      if (orderDraftIdRef.current === id) {
        orderDraftIdRef.current = undefined;
        initialDraftSaveStartedRef.current = false;
        setOrderDraftId(undefined);
        setDraft(freshOrder());
        setCustomFields({});
        setAnalysis(null);
      }
    } catch {
      toast.error(tOrder("draftDiscardFailed"));
    }
  };

  useEffect(() => {
    if (!reorderSource || appliedReorderRef.current === reorderSource.id) {
      return;
    }

    appliedReorderRef.current = reorderSource.id;
    const source = reorderSource;
    orderDraftIdRef.current = undefined;
    initialDraftSaveStartedRef.current = false;
    setOrderDraftId(undefined);
    setAnalysis(null);

    setDraft({
      ...freshOrder(),
      service: source.service || "",
      product: source.product || source.service || "",
      quantity: source.quantity || "1",
      quantityUnit: source.quantityUnit || "",
      paperType: source.paperType || "",
      paperBrand: source.paperBrand || "",
      sides: source.sides || "",
      size: source.size || "",
      customWidth: source.customWidth ?? undefined,
      customHeight: source.customHeight ?? undefined,
      sizeUnit: source.sizeUnit || "",
      gsm: source.gsm || "",
      colorMode: source.colorMode || "",
      colorCount: source.colorCount ?? undefined,
      pageCount: source.pageCount ?? undefined,
      country: source.country || "",
      city: source.city || "",
      requirements: source.requirements || "",
      finishingOptions: Array.isArray(source.finishingOptions)
        ? source.finishingOptions.filter((option) =>
            getFinishesForService(source.service || "").includes(option),
          )
        : [],
      designs: source.designs,
      isReorder: true,
    });
    setCustomFields({
      paperType: Boolean(
        source.paperType && !fieldOptions.paperType.includes(source.paperType)
      ),
      sides: Boolean(
        source.sides && !requirementOptions.sides.some((option) => option === source.sides)
      ),
      size: Boolean(source.size && !fieldOptions.size.includes(source.size)),
      gsm: Boolean(source.gsm && !fieldOptions.gsm.includes(source.gsm)),
      colorMode: Boolean(
        source.colorMode && !fieldOptions.colorMode.includes(source.colorMode)
      ),
    });
    setReorderSourceId(source.id);
    toast.info(
      `Order #${source.id.slice(-6).toUpperCase()} loaded. Review the details before adding it to your cart.`
    );
  }, [reorderSource]);

  useEffect(() => {
    if (reorderError) {
      toast.error(
        "Could not load that order for reorder. Please choose another order."
      );
    }
  }, [reorderError]);

  useEffect(() => {
    if (!pricingResult || pricingResult.predictedAmount === null || analysis?.status !== "READY_FOR_NEXT_PHASE" ||
      !analysis.requirementsComplete || pricingResult.analysisId !== analysis.analysisId) return;

    setDraft((current) =>
      current.amount === String(pricingResult.predictedAmount) && current.currency === pricingResult.currency
        ? current
        : { ...current, amount: String(pricingResult.predictedAmount), currency: pricingResult.currency ?? undefined }
    );
  }, [analysis, pricingResult]);

  // TEMP DEBUG: remove after verifying the five New Order fields.
  useEffect(() => {
    console.log("[New Order fields]", {
      paperBrand: draft.paperBrand,
      quantityUnit: draft.quantityUnit,
      country: draft.country,
      city: draft.city,
      deliveryDate: draft.deliveryDate,
    });
  }, [
    draft.paperBrand,
    draft.quantityUnit,
    draft.country,
    draft.city,
    draft.deliveryDate,
  ]);

  const update = (key: keyof Order, value: unknown) => {
    analysisInputVersionRef.current += 1;
    setDraft((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
    setAnalysis(null);
    setAnalysisError(false);
    setAnalysisErrorMessage("");
  };
  const selectService = (title: string) => {
    analysisInputVersionRef.current += 1;
    const selectedConfig = printingServiceRegistry.find(
      (service) => service.enabled && service.label === title,
    );
    const pageCountApplies = Boolean(
      selectedConfig?.extraFields.some((field) => field.key === "pageCount"),
    );
    setDraft((current) => ({
      ...current,
      service: title,
      product: title,
      pageCount: pageCountApplies ? current.pageCount : undefined,
      finishingOptions: (current.finishingOptions ?? []).filter((option) =>
        getFinishesForService(title).includes(option),
      ),
    }));
    setAnalysis(null);
    setAnalysisError(false);
    setErrors((current) => ({ ...current, service: "" }));
  };
  const handleAnalyzeRequirements = async () => {
    if (analyzeLockRef.current || analyzing || uploading || saveDesignMutation.isPending) return;
    const hasDescription = Boolean(draft.requirements?.trim());
    if (!draft.service && (entryMode === "fields" || !hasDescription)) {
      toast.info(tOrder("analysisSelectService"));
      return;
    }
    const serviceConfig = printingServiceRegistry.find(
      (service) => service.enabled && service.label === draft.service,
    );
    if (draft.service && !serviceConfig) {
      setAnalysisError(true);
      return;
    }

    const rawValues: Record<string, unknown> = {
      product: draft.product || draft.service,
      customerName: (draft as Order & { customerName?: string }).customerName,
      quantity: Number(draft.quantity),
      quantityUnit: draft.quantityUnit,
      paperType: draft.paperType,
      paperBrand: draft.paperBrand,
      size: draft.size,
      width: draft.customWidth,
      height: draft.customHeight,
      gsm: draft.gsm,
      colorMode: draft.colorMode,
      colorCount: draft.colorCount == null ? undefined : String(draft.colorCount),
      sides: draft.sides,
      sizeUnit: draft.size === "Custom" ? draft.sizeUnit : undefined,
      pageCount: draft.pageCount,
      country: draft.country,
      city: draft.city,
      extraServices: draft.finishingOptions,
    };
    const values = serviceConfig ? Object.fromEntries(
      [...serviceConfig.fields, ...serviceConfig.extraFields]
        .map((field) => [field.key, rawValues[field.key]] as const)
        .filter(([, value]) =>
          value !== undefined && value !== null && value !== "" &&
          !(Array.isArray(value) && value.length === 0),
        ),
    ) : {};
    const supportedDesigns = selectedDesigns.filter((design) => {
      const name = design.name ?? design.key.split("/").pop() ?? "design";
      const extension = name.split(".").pop()?.toLowerCase();
      const type = design.type || (extension === "pdf"
        ? "application/pdf"
        : extension === "png"
          ? "image/png"
          : extension === "jpg" || extension === "jpeg"
            ? "image/jpeg"
            : "");
      return validateDesignFileSelection({
        name,
        type,
        size: design.size ?? 1,
      }).success;
    });

    const requestVersion = analysisInputVersionRef.current;
    analyzeLockRef.current = true;
    setAnalyzing(true);
    setAnalysis(null);
    setAnalysisError(false);
    setAnalysisErrorMessage("");
    setUnreadableDesignCount(selectedDesigns.length - supportedDesigns.length);
    try {
      const savedDraftId = await persistDraftSnapshot();
      const result = await analyzePrintingRequirement({
        mode: "start",
        orderDraftId: savedDraftId,
        input: {
          serviceKey: serviceConfig?.key ?? "",
          values,
          extraServiceOptions: {},
          additionalNotes: draft.requirements ?? "",
          designKeys: supportedDesigns.map((design) => design.key),
          customFieldKeys: Object.entries(customFields)
            .filter(([, enabled]) => enabled)
            .map(([key]) => key),
          locale: locale === "ur" ? "ur" : "en",
        },
      });
      if (analysisInputVersionRef.current === requestVersion) setAnalysis(result);
    } catch (error) {
      if (analysisInputVersionRef.current === requestVersion) {
        setAnalysisError(true);
        setAnalysisErrorMessage(error instanceof ApiError ? error.message : tOrder("analysisFailed"));
      }
    } finally {
      analyzeLockRef.current = false;
      setAnalyzing(false);
    }
  };
  const handleSubmitClarifications = async (
    patch: Extract<import("@/lib/ai/requirements/schema").RequirementAnalysisRequest, { mode: "clarify" }>["patch"],
  ) => {
    if (!analysis || clarifying) return;
    setClarifying(true);
    setAnalysisError(false);
    try {
      const result = await analyzePrintingRequirement({
        mode: "clarify",
        analysisId: analysis.analysisId,
        patch,
      });
      analysisInputVersionRef.current += 1;
      setAnalysis(result);
      setDraft((current) => {
        const next = { ...current };
        for (const [key, value] of Object.entries(patch.values)) {
          switch (key) {
            case "product": next.product = String(value); break;
            case "quantity": next.quantity = String(value); break;
            case "quantityUnit": next.quantityUnit = String(value); break;
            case "paperType": next.paperType = String(value); break;
            case "paperBrand": next.paperBrand = String(value); break;
            case "size": next.size = String(value); break;
            case "width": next.customWidth = Number(value); break;
            case "height": next.customHeight = Number(value); break;
            case "sizeUnit": next.sizeUnit = String(value); break;
            case "gsm": next.gsm = String(value); break;
            case "colorMode": next.colorMode = String(value); break;
            case "colorCount": next.colorCount = Number(value); break;
            case "sides": next.sides = String(value); break;
            case "pageCount": next.pageCount = Number(value); break;
            case "country": next.country = String(value); break;
            case "city": next.city = String(value); break;
            case "extraServices": next.finishingOptions = Array.isArray(value) ? value.map(String) : []; break;
          }
        }
        next.requirements = result.currentSubmission.additionalNotes;
        return next;
      });
      setCustomFields((current) => ({
        ...current,
        ...(patch.values.paperType !== undefined ? { paperType: patch.customFieldKeys.includes("paperType") } : {}),
        ...(patch.values.sides !== undefined ? { sides: patch.customFieldKeys.includes("sides") } : {}),
        ...(patch.values.size !== undefined ? { size: patch.customFieldKeys.includes("size") } : {}),
        ...(patch.values.gsm !== undefined ? { gsm: patch.customFieldKeys.includes("gsm") } : {}),
        ...(patch.values.colorMode !== undefined ? { colorMode: patch.customFieldKeys.includes("colorMode") } : {}),
      }));
    } catch {
      setAnalysisError(true);
    } finally {
      setClarifying(false);
    }
  };

  const handleResearchLocalRates = async () => {
    if (!analysis || analysis.status !== "READY_FOR_NEXT_PHASE" || researchingRates) return;
    setResearchingRates(true);
    try {
      const result = await researchLocalMarketRates(analysis.analysisId);
      toast.success(tOrder("marketResearchConsoleSuccess", { count: result.count }));
    } catch {
      toast.error(tOrder("marketResearchConsoleFailed"));
    } finally {
      setResearchingRates(false);
    }
  };
  const toggleFinish = (item: string) =>
    update(
      "finishingOptions",
      draft.finishingOptions?.includes(item)
        ? draft.finishingOptions.filter((x) => x !== item)
        : [...(draft.finishingOptions ?? []), item],
    );
  const analyzedValue = (key: string): unknown =>
    analysis?.status === "READY_FOR_NEXT_PHASE" ? analysis.normalizedValues[key] : undefined;
  const analyzedText = (key: string, fallback?: string | null) => {
    const value = analyzedValue(key);
    return typeof value === "string" || typeof value === "number" ? String(value) : fallback ?? "";
  };
  const analyzedNumber = (key: string, fallback?: number | null) => {
    const value = analyzedValue(key);
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
    return fallback ?? null;
  };
  const validate = () => {
    const next: Record<string, string> = {};
    const effectiveService = draft.service || (analysis?.status === "READY_FOR_NEXT_PHASE" ? analysis.service.label : "");
    if (!effectiveService) next.service = "Choose a service or describe the job so AI can identify it.";
    const hasDescription = Boolean(draft.requirements?.trim());
    if (!hasDescription) {
      if (!draft.paperType) next.paperType = "Select a paper type or describe it below.";
      if (!draft.sides) next.sides = "Select print sides or describe them below.";
      if (!draft.size) next.size = "Select a print size or describe it below.";
      if (!draft.gsm) next.gsm = "Select a paper weight or describe it below.";
      if (!draft.colorMode) next.colorMode = "Select a color mode or describe it below.";
    }
    if (
      !Number.isInteger(Number(analyzedNumber("quantity", Number(draft.quantity)))) ||
      Number(analyzedNumber("quantity", Number(draft.quantity))) < 1 ||
      Number(analyzedNumber("quantity", Number(draft.quantity))) > 100000
    )
      next.quantity = "Enter a quantity from 1 to 100,000.";
    const details = newOrderPrintingDetailsSchema.safeParse({
      size: analyzedText("size", draft.size),
      paperBrand: analyzedText("paperBrand", draft.paperBrand),
      pageCount: analyzedNumber("pageCount", draft.pageCount),
      colorCount: analyzedNumber("colorCount", draft.colorCount),
      quantityUnit: analyzedText("quantityUnit", draft.quantityUnit),
      country: analyzedText("country", draft.country),
      city: analyzedText("city", draft.city),
      customWidth: analyzedNumber("width", draft.customWidth),
      customHeight: analyzedNumber("height", draft.customHeight),
      sizeUnit: analyzedText("sizeUnit", draft.sizeUnit),
    });
    if (!details.success) {
      for (const issue of details.error.issues) {
        const field = issue.path[0];
        if (typeof field === "string") next[field] = issue.message;
      }
    }
    setErrors(next);
    if (Object.keys(next).length) {
      toast.warning("Please complete the required order details.");
      return false;
    }
    return true;
  };
  const handleAddToCart = async () => {
    if (submitLock.current || !validate()) return;
    if (pricingLoading) {
      toast.info("Wait for the price estimate before adding this order.");
      return;
    }
    if (!pricing || pricing.predictedAmount === null) {
      toast.info(tOrder(pricingResult?.retryable ? "estimateTemporarilyUnavailable" : "estimateNeedsReview"));
      return;
    }
    if (pricingResult?.adminReviewRequired && !pricingResult.retryable) toast.info(tOrder("estimateAdminReviewNotice"));
    submitLock.current = true;
    analysisInputVersionRef.current += 1;
    if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
    setSubmitting(true);
    let savedDraftId: string;
    try {
      savedDraftId = await persistDraftSnapshot();
    } catch {
      submitLock.current = false;
      setSubmitting(false);
      setDraftSaveError(true);
      toast.error(tOrder("draftSaveFailed"));
      return;
    }
    try {
      await submitOrderDraft(savedDraftId);
      setSavedDrafts((current) => current.filter((item) => item.id !== savedDraftId));
    } catch {
      console.error("Failed to mark the order draft as submitted.");
      void refreshSavedDrafts();
    }
    const analyzedFinishing = analyzedValue("extraServices");
    addToCart({
      ...draft,
      service: draft.service || analysis?.service.label || "",
      product: analyzedText("product", draft.product || analysis?.service.label || ""),
      quantity: analyzedText("quantity", draft.quantity),
      quantityUnit: analyzedText("quantityUnit", draft.quantityUnit),
      paperType: analyzedText("paperType", draft.paperType),
      paperBrand: analyzedText("paperBrand", draft.paperBrand),
      size: analyzedText("size", draft.size),
      customWidth: analyzedNumber("width", draft.customWidth),
      customHeight: analyzedNumber("height", draft.customHeight),
      sizeUnit: analyzedText("sizeUnit", draft.sizeUnit),
      gsm: analyzedText("gsm", draft.gsm),
      colorMode: analyzedText("colorMode", draft.colorMode),
      colorCount: analyzedNumber("colorCount", draft.colorCount),
      sides: analyzedText("sides", draft.sides),
      pageCount: analyzedNumber("pageCount", draft.pageCount),
      country: analyzedText("country", draft.country),
      city: analyzedText("city", draft.city),
      finishingOptions: Array.isArray(analyzedFinishing)
        ? analyzedFinishing.filter((item): item is string => typeof item === "string")
        : draft.finishingOptions,
      id: crypto.randomUUID(),
      orderDraftId: savedDraftId,
      ...(analysis?.status === "READY_FOR_NEXT_PHASE" ? { requirementAnalysisId: analysis.analysisId } : {}),
      amount:
        pricing?.predictedAmount != null
          ? String(pricing.predictedAmount)
          : "0",
      currency: pricingResult?.currency ?? "PKR",
    });
    toast.success("Order added to your cart.");
    setDraft(freshOrder());
    orderDraftIdRef.current = undefined;
    setOrderDraftId(undefined);
    setCustomFields({});
    setErrors({});
    setAnalysis(null);
    setAnalysisError(false);
    setUnreadableDesignCount(0);
    setReorderSourceId("");
    const url = new URL(window.location.href);
    if (url.searchParams.has("reorder")) {
      url.searchParams.delete("reorder");
      window.history.replaceState({}, "", url.toString());
    }
    window.setTimeout(() => {
      submitLock.current = false;
      setSubmitting(false);
    }, 250);
  };
  const handleCancel = async () => {
    analysisInputVersionRef.current += 1;
    if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
    if (draftSaveInFlightRef.current) await draftSaveInFlightRef.current.catch(() => undefined);
    if (orderDraftIdRef.current) {
      await cancelSavedOrderDraft(orderDraftIdRef.current).catch(() => undefined);
    }
    orderDraftIdRef.current = undefined;
    setOrderDraftId(undefined);
    setDraft(freshOrder());
    setCustomFields({});
    setErrors({});
    setAnalysis(null);
    setAnalysisError(false);
    setUnreadableDesignCount(0);
    setReorderSourceId("");
    const url = new URL(window.location.href);
    if (url.searchParams.has("reorder")) {
      url.searchParams.delete("reorder");
      window.history.replaceState({}, "", url.toString());
    }
  };
  const uploadComplete = async (
    files: {
      ufsUrl: string;
      key: string;
      size: number;
      name: string;
      type: string;
    }[],
  ) => {
    const remaining = Math.max(0, MAX_DESIGN_FILES - selectedDesigns.length);
    const designs = files.slice(0, remaining).map((file) => ({
      url: file.ufsUrl,
      key: file.key,
      size: file.size,
      name: file.name,
      type: file.type,
    }));
    if (!designs.length) {
      setUploading(false);
      toast.info(`You can attach up to ${MAX_DESIGN_FILES} design files.`);
      return;
    }
    analysisInputVersionRef.current += 1;
    setDraft((current) => ({
      ...current,
      designs: [...((current.designs ?? []) as DesignFile[]), ...designs],
    }));
    setErrors((current) => ({ ...current, designs: "" }));
    setAnalysis(null);
    setAnalysisError(false);
    setUnreadableDesignCount(0);
    setUploadProgress(100);

    // Keep newly uploaded files available in the user's existing designs list.
    const saved = await Promise.allSettled(
      designs.map((design) => saveDesignMutation.mutateAsync(design)),
    );
    const failedSaves = saved.filter(
      (result) => result.status === "rejected",
    ).length;
    if (failedSaves) {
      toast.warning(
        "The files are attached to this order, but some could not be saved to My Designs.",
      );
    } else {
      toast.success(
        `${designs.length} design ${designs.length === 1 ? "file uploaded" : "files uploaded"}.`,
      );
    }
    setUploading(false);
  };
  const removeDesign = (design: DesignFile) => {
    analysisInputVersionRef.current += 1;
    setDraft((current) => ({
      ...current,
      designs: (current.designs ?? []).filter(
        (item) => item.key !== design.key,
      ),
    }));
    setAnalysis(null);
    setAnalysisError(false);
    setUnreadableDesignCount(0);
  };

  const customSelect = (
    key: CustomFieldKey,
    value: string,
    placeholder: string,
    options: string[],
  ) => (
    <div className="w-full space-y-2">
      <Select
        value={customFields[key] ? "__custom__" : value}
        onValueChange={(nextValue) => {
          if (nextValue === "__custom__") {
            setCustomFields((current) => ({ ...current, [key]: true }));
            update(key, "");
          } else {
            setCustomFields((current) => ({ ...current, [key]: false }));
            update(key, nextValue);
          }
        }}
      >
        <SelectTrigger className={fieldClass}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
          <SelectItem value="__custom__">Custom</SelectItem>
        </SelectContent>
      </Select>
      {customFields[key] && (
        <Input
          className={fieldClass}
          value={value}
          onChange={(event) => update(key, event.target.value)}
          placeholder={`Enter custom ${key === "gsm" ? "paper weight" : key === "paperType" ? "paper type" : key}`}
          aria-label={`Custom ${key}`}
        />
      )}
    </div>
  );
  const summarySize = draft.size === "Custom" && draft.customWidth && draft.customHeight && draft.sizeUnit
    ? `${draft.customWidth} × ${draft.customHeight} ${draft.sizeUnit}`
    : draft.size;
  const summaryPaper = [draft.paperType, draft.gsm ? `${draft.gsm} GSM` : "", draft.paperBrand].filter(Boolean).join(" · ");
  const summaryPrinting = [
    draft.colorMode,
    draft.sides,
    draft.colorCount ? `${draft.colorCount} ${tOrder("summaryColors")}` : "",
  ].filter(Boolean).join(" · ");
  const summaryRows: Array<[string, string]> = [
    [tOrder("summaryService"), draft.service || tOrder("summaryNotSet")],
    [tOrder("summaryQuantity"), `${draft.quantity || "1"}${draft.quantityUnit ? ` ${draft.quantityUnit}` : ""}`],
    ...(summarySize ? [[tOrder("summarySize"), summarySize] as [string, string]] : []),
    ...(summaryPaper ? [[tOrder("summaryPaper"), summaryPaper] as [string, string]] : []),
    ...(summaryPrinting ? [[tOrder("summaryPrinting"), summaryPrinting] as [string, string]] : []),
    ...(draft.pageCount ? [[tOrder("summaryPages"), String(draft.pageCount)] as [string, string]] : []),
    ...(draft.finishingOptions?.length ? [[tOrder("summaryFinishing"), draft.finishingOptions.join(", ")] as [string, string]] : []),
    ...((draft.city || draft.country)
      ? [[tOrder("summaryLocation"), [draft.city, draft.country].filter(Boolean).join(", ")] as [string, string]]
      : []),
  ];

  return (
    <main className="mx-auto w-full max-w-[1200px] space-y-4 px-3 pb-8 sm:px-5 lg:px-7">
      <section className="pt-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground dark:text-neutral-100 sm:text-[27px]">
          Create Your Order
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{tOrder("inputModeHelp")}</p>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label={tOrder("inputModeLabel")}>
          <Button type="button" size="sm" variant={entryMode === "fields" ? "default" : "outline"} aria-pressed={entryMode === "fields"} onClick={() => setEntryMode("fields")}>{tOrder("inputModeFields")}</Button>
          <Button type="button" size="sm" variant={entryMode === "describe" ? "default" : "outline"} aria-pressed={entryMode === "describe"} onClick={() => setEntryMode("describe")}>{tOrder("inputModeDescribe")}</Button>
          <Button type="button" size="sm" variant={entryMode === "both" ? "default" : "outline"} aria-pressed={entryMode === "both"} onClick={() => setEntryMode("both")}>{tOrder("inputModeBoth")}</Button>
        </div>
        {reorderSourceId && (
          <div className="mt-3 rounded-lg border border-primary-border bg-primary-soft px-3 py-2 text-xs text-primary-text dark:border-primary dark:bg-primary/40 dark:text-primary-soft-foreground">
            Order #{reorderSourceId.slice(-6).toUpperCase()} is prefilled.
            Review or edit the details, then add it to your cart to create a new
            item.
          </div>
        )}
      </section>

      {(savedDrafts.length > 0 || draftSaving || draftSaveError) && (
        <section aria-labelledby="saved-drafts-title" className="rounded-lg border border-border bg-card p-3 dark:border-on-color/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="saved-drafts-title" className="text-sm font-semibold">{tOrder("savedDrafts")}</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {draftSaving ? tOrder("draftSaving") : draftSaveError ? tOrder("draftSaveFailed") : tOrder("draftSaveDescription")}
              </p>
            </div>
          </div>
          {savedDrafts.length > 0 && <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {savedDrafts.map((item) => (
              <li key={item.id} className="flex min-w-0 items-center gap-2 rounded-md border border-border-subtle p-2 dark:border-on-color/10">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={resumingDraft}
                  onClick={() => void handleResumeDraft(item.id)}
                  className="h-auto min-w-0 flex-1 justify-start px-2 py-1 text-start"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-medium">
                      {item.snapshot.form.product || item.snapshot.form.service || tOrder("untitledDraft")}
                      {item.id === orderDraftId ? ` · ${tOrder("currentDraft")}` : ""}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      {new Date(item.updatedAt).toLocaleDateString(locale)}
                    </span>
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={tOrder("discardDraft")}
                  onClick={() => void handleDiscardDraft(item.id)}
                  className="shrink-0 text-muted-foreground hover:text-destructive-text"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>}
        </section>
      )}

      {entryMode !== "describe" && <section aria-labelledby="services-title" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id="services-title"
            className="border-l-[3px] border-primary pl-2.5 text-base font-semibold text-foreground dark:text-neutral-100"
          >
            Our Services
          </h2>
          <label className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search services..."
              className="h-9 rounded-control border-border bg-card pl-9 text-xs dark:border-on-color/10 dark:bg-neutral-900"
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {visibleServices.map((service) => {
            const Icon = iconMap[service.icon] ?? Printer;
            const selected = draft.service === service.title;
            return (
              <button
                key={service.id}
                type="button"
                onClick={() => selectService(service.title)}
                aria-pressed={selected}
                className={`relative flex min-h-[108px] flex-col items-center justify-center rounded-lg border bg-card px-3 py-3 text-center transition hover:border-primary-border hover:shadow-sm dark:bg-card ${selected ? "border-primary ring-1 ring-primary/30" : "border-border dark:border-on-color/10"}`}
              >
                {selected && (
                  <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-on-color">
                    <Check className="h-3 w-3" />
                  </span>
                )}
                <span className="mb-2 flex h-9 w-9 items-center justify-center rounded-lg bg-primary-soft text-primary-text dark:bg-primary/10">
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                <span className="text-xs font-semibold leading-4 text-foreground dark:text-neutral-100">
                  {service.title}
                </span>
                <span className="mt-1 line-clamp-2 text-[10px] leading-3.5 text-muted-foreground">
                  {service.description}
                </span>
              </button>
            );
          })}
          {!query && (
            <button
              type="button"
              onClick={() => setShowAll((value) => !value)}
              className="flex min-h-[108px] flex-col items-center justify-center rounded-lg border border-border bg-card px-3 py-3 text-center hover:border-primary-border dark:border-on-color/10 dark:bg-card"
            >
              <span className="mb-2 flex h-9 w-9 items-center justify-center rounded-lg bg-primary-soft text-primary-text dark:bg-primary/10">
                <ArrowRight
                  className={`h-[18px] w-[18px] transition-transform ${showAll ? "rotate-90" : ""}`}
                />
              </span>
              <span className="text-xs font-semibold">
                {showAll ? "Fewer Services" : "More Services"}
              </span>
              <span className="mt-1 text-[10px] text-muted-foreground">
                {showAll ? "Show featured services" : "Explore all services"}
              </span>
            </button>
          )}
        </div>
        {errors.service && (
          <p className="text-xs text-destructive-text">{errors.service}</p>
        )}
      </section>}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <section className="rounded-lg border border-border bg-card p-4 shadow-sm dark:border-on-color/10 dark:bg-card sm:p-5">
          <h2 className="mb-4 border-l-[3px] border-primary pl-2.5 text-base font-semibold">
            Order Details
          </h2>
          {entryMode !== "describe" && <div className="grid gap-x-5 gap-y-4 md:grid-cols-2">
            <Field label="Paper Type" error={errors.paperType}>
              {customSelect(
                "paperType",
                draft.paperType ?? "",
                "Select paper type",
                paperTypes,
              )}
            </Field>
            <Field label={tOrder("paperBrand")} error={errors.paperBrand}>
              <Input
                value={draft.paperBrand ?? ""}
                onChange={(event) => update("paperBrand", event.target.value)}
                maxLength={120}
                placeholder={tOrder("paperBrandPlaceholder")}
                className={fieldClass}
              />
            </Field>
            <Field label="Sides" error={errors.sides}>
              {customSelect("sides", draft.sides ?? "", "Select sides", [
                "Single Side",
                "Double Side (use single copy)",
                "Double Side (use two copies)",
              ])}
            </Field>
            <Field label="Size" error={errors.size}>
              {customSelect("size", draft.size ?? "", "Select size", sizes)}
            </Field>
            {draft.size === "Custom" && (
              <>
                <Field label={tOrder("customWidth")} error={errors.customWidth}>
                  <Input
                    type="number"
                    min="0.1"
                    max="10000"
                    step="any"
                    value={draft.customWidth ?? ""}
                    onChange={(event) =>
                      update(
                        "customWidth",
                        event.target.value === "" ? undefined : Number(event.target.value),
                      )
                    }
                    className={fieldClass}
                  />
                </Field>
                <Field label={tOrder("customHeight")} error={errors.customHeight}>
                  <Input
                    type="number"
                    min="0.1"
                    max="10000"
                    step="any"
                    value={draft.customHeight ?? ""}
                    onChange={(event) =>
                      update(
                        "customHeight",
                        event.target.value === "" ? undefined : Number(event.target.value),
                      )
                    }
                    className={fieldClass}
                  />
                </Field>
                <Field label={tOrder("sizeUnit")} error={errors.sizeUnit}>
                  <Select
                    value={draft.sizeUnit ?? ""}
                    onValueChange={(value) => update("sizeUnit", value)}
                  >
                    <SelectTrigger className={fieldClass}>
                      <SelectValue placeholder={tOrder("selectUnit")} />
                    </SelectTrigger>
                    <SelectContent>
                      {requirementOptions.sizeUnit.map((unit) => (
                        <SelectItem key={unit} value={unit}>
                          {unit}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </>
            )}
            <Field label="Paper Weight (GSM)" error={errors.gsm}>
              {customSelect(
                "gsm",
                draft.gsm ?? "",
                "Select paper weight",
                weights.map((w) => `${w} GSM`),
              )}
            </Field>
            <Field label="Color Mode" error={errors.colorMode}>
              {customSelect(
                "colorMode",
                draft.colorMode ?? "",
                "Select color mode",
                ["Black & White", "Two Color (CMYK)", "Full Color (CMYK)"],
              )}
            </Field>
            <Field label={tOrder("colorCount")} error={errors.colorCount}>
              <Select
                value={draft.colorCount ? String(draft.colorCount) : ""}
                onValueChange={(value) => update("colorCount", Number(value))}
              >
                <SelectTrigger className={fieldClass}>
                  <SelectValue placeholder={tOrder("selectColorCount")} />
                </SelectTrigger>
                <SelectContent>
                  {requirementOptions.colorCount.map((count) => (
                    <SelectItem key={count} value={count}>
                      {count}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {pageCountApplies && (
              <Field label={tOrder("pageCount")} error={errors.pageCount}>
                <Input
                  type="number"
                  min="1"
                  max="10000"
                  step="1"
                  value={draft.pageCount ?? ""}
                  onChange={(event) =>
                    update(
                      "pageCount",
                      event.target.value === "" ? undefined : Number(event.target.value),
                    )
                  }
                  className={fieldClass}
                />
              </Field>
            )}
            <Field label="Quantity" error={errors.quantity}>
              <div className="flex h-9 items-center justify-between rounded-control border border-border bg-card px-2 dark:border-on-color/15 dark:bg-neutral-900">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  onClick={() =>
                    update(
                      "quantity",
                      String(Math.max(1, Number(draft.quantity || 1) - 1)),
                    )
                  }
                  className="p-1 text-muted-foreground"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <Input
                  aria-label="Quantity"
                  inputMode="numeric"
                  value={draft.quantity}
                  onChange={(e) =>
                    update("quantity", e.target.value.replace(/\D/g, ""))
                  }
                  className="h-8 max-w-28 border-0 text-center shadow-none focus-visible:ring-0"
                />
                <button
                  type="button"
                  aria-label="Increase quantity"
                  onClick={() =>
                    update(
                      "quantity",
                      String(Math.min(100000, Number(draft.quantity || 1) + 1)),
                    )
                  }
                  className="p-1 text-muted-foreground"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </Field>
            <Field label={tOrder("quantityUnit")} error={errors.quantityUnit}>
              <Input
                value={draft.quantityUnit ?? ""}
                onChange={(event) => update("quantityUnit", event.target.value)}
                maxLength={40}
                placeholder={tOrder("quantityUnitPlaceholder")}
                className={fieldClass}
              />
            </Field>
            <Field label={tOrder("country")} error={errors.country} required>
              <Input
                autoComplete="country-name"
                value={draft.country ?? ""}
                onChange={(event) => update("country", event.target.value)}
                maxLength={100}
                required
                className={fieldClass}
              />
            </Field>
            <Field label={tOrder("city")} error={errors.city} required>
              <Input
                autoComplete="address-level2"
                value={draft.city ?? ""}
                onChange={(event) => update("city", event.target.value)}
                maxLength={100}
                required
                className={fieldClass}
              />
            </Field>
            <Field label={tOrder("deliveryDate")} error={errors.deliveryDate}>
              <Input
                type="date"
                value={dateInputValue(draft.deliveryDate)}
                onChange={(event) =>
                  update("deliveryDate", event.target.value || null)
                }
                className={fieldClass}
              />
            </Field>
          </div>}
          <Field className="mt-3" label={entryMode === "fields" ? tOrder("description") : tOrder("describeOrder")}>
            <Textarea
              value={draft.requirements ?? ""}
              onChange={(e) => update("requirements", e.target.value)}
              maxLength={5000}
              rows={entryMode === "fields" ? 2 : 7}
              placeholder={tOrder(entryMode === "fields" ? "descriptionPlaceholder" : "describeOrderPlaceholder")}
              className={`resize-y rounded-control border-border text-sm dark:border-on-color/15 ${entryMode === "fields" ? "min-h-16" : "min-h-40"}`}
            />
          </Field>

          {entryMode !== "describe" && <section className="mt-4">
            <h3 className="mb-2 border-l-[3px] border-primary pl-2.5 text-sm font-semibold">
              Finishing Options
            </h3>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {relevantFinishes.map((option) => (
                <label
                  key={option}
                  className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground dark:text-neutral-300"
                >
                  <Checkbox
                    checked={draft.finishingOptions?.includes(option)}
                    onCheckedChange={() => toggleFinish(option)}
                  />
                  {option}
                </label>
              ))}
            </div>
          </section>}

          <section className="mt-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className="border-l-[3px] border-primary pl-2.5 text-sm font-semibold">
                Upload Design
              </h3>
              <Dialog open={designDialog} onOpenChange={setDesignDialog}>
                <DialogTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 rounded-control text-xs"
                  >
                    <ImageIcon className="mr-1.5 h-3.5 w-3.5" />
                    Use Existing Design
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-h-[85vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>Select a saved design</DialogTitle>
                  </DialogHeader>
                  {savedDesigns.length ? (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {savedDesigns.map((design) => {
                        const alreadySelected = selectedDesigns.some(
                          (selected) => selected.key === design.key,
                        );
                        const isPdf = design.key.toLowerCase().endsWith(".pdf");
                        return (
                          <button
                            key={design.key}
                            type="button"
                            disabled={
                              alreadySelected ||
                              selectedDesigns.length >= MAX_DESIGN_FILES
                            }
                            onClick={() => {
                              if (selectedDesigns.length >= MAX_DESIGN_FILES) {
                                toast.info(
                                  `You can attach up to ${MAX_DESIGN_FILES} design files.`,
                                );
                                return;
                              }
                              update("designs", [
                                ...selectedDesigns,
                                {
                                  url: design.url,
                                  key: design.key,
                                  size: design.size,
                                },
                              ]);
                              setDesignDialog(false);
                            }}
                            className="overflow-hidden rounded-lg border border-border text-left hover:border-primary disabled:opacity-50"
                          >
                            {isPdf ? (
                              <div className="flex h-28 items-center justify-center bg-primary-soft">
                                <FileText className="h-8 w-8 text-primary-text" />
                              </div>
                            ) : (
                              <img
                                src={design.url}
                                alt="Saved design"
                                className="h-28 w-full object-cover"
                              />
                            )}
                            <span className="block truncate px-2 py-1.5 text-xs">
                              {design.key.split("/").pop()}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      You have no saved designs yet.
                    </p>
                  )}
                </DialogContent>
              </Dialog>
            </div>
            {selectedDesigns.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2 rounded-lg border border-border p-2 dark:border-on-color/10">
                {selectedDesigns.map((design) => {
                  const isPdf =
                    design.type === "application/pdf" ||
                    design.name?.toLowerCase().endsWith(".pdf") ||
                    design.key.toLowerCase().endsWith(".pdf");
                  return (
                    <div
                      key={design.key}
                      className="flex min-w-0 items-center gap-2 rounded-md bg-surface-2 p-2 dark:bg-neutral-900"
                    >
                      {isPdf ? (
                        <FileText className="h-8 w-8 text-primary-text" />
                      ) : (
                        <img
                          src={design.url}
                          alt={design.name ?? "Selected design"}
                          className="h-12 w-12 rounded object-cover"
                        />
                      )}
                      <span className="max-w-[180px] truncate text-xs">
                        {design.name ?? design.key.split("/").pop()}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeDesign(design)}
                        aria-label="Remove design"
                        className="p-1 text-muted-foreground hover:text-destructive-text"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="rounded-lg border border-dashed border-primary-border bg-primary-soft/30 p-1 dark:border-primary dark:bg-primary/10">
              <UploadDropzone
                endpoint="imageUploader"
                config={{ mode: "auto" }}
                disabled={
                  uploading || selectedDesigns.length >= MAX_DESIGN_FILES
                }
                onBeforeUploadBegin={(files) => {
                  const remaining = MAX_DESIGN_FILES - selectedDesigns.length;
                  if (files.length > remaining)
                    toast.info(
                      `Only ${remaining} more design file${remaining === 1 ? "" : "s"} can be added.`,
                    );
                  return files
                    .filter((file) => {
                      if (file.size > 10 * 1024 * 1024) {
                        toast.error(
                          `${file.name} exceeds the 10 MB file size limit.`,
                        );
                        return false;
                      }
                      return true;
                    })
                    .slice(0, remaining);
                }}
                onUploadBegin={() => {
                  analysisInputVersionRef.current += 1;
                  setAnalysis(null);
                  setAnalysisError(false);
                  setUploading(true);
                  setUploadProgress(0);
                }}
                onUploadProgress={setUploadProgress}
                onClientUploadComplete={uploadComplete}
                onUploadError={(error) => {
                  setUploading(false);
                  setUploadProgress(0);
                  toast.error(
                    error.message || "Upload failed. Please try again.",
                  );
                }}
                appearance={{
                  container: "min-h-24 border-0 bg-transparent",
                  label: "text-xs text-muted-foreground",
                  button:
                    "h-8 rounded-md bg-primary px-3 text-xs text-on-color after:hidden",
                  allowedContent: "text-[10px] text-muted-foreground",
                  uploadIcon: "h-6 w-6 text-primary-text",
                }}
                content={{
                  label: tOrder("uploadDesignLabel"),
                  button: tOrder("uploadChooseFiles"),
                  allowedContent: tOrder("uploadAllowedContent"),
                }}
              />
            </div>
            {(uploading || (uploadProgress > 0 && uploadProgress < 100)) && (
              <div className="mt-2 flex items-center gap-2 text-xs text-primary-text">
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                Uploading {uploadProgress}%
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-primary-soft">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}
            {errors.designs && (
              <p className="mt-1 text-xs text-destructive-text">{errors.designs}</p>
            )}
          </section>
          <section className="mt-4 rounded-lg border border-border bg-background/60 p-3 dark:border-on-color/10 dark:bg-neutral-950/40">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold">{tOrder("analysisTitle")}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{tOrder("analysisSummary")}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={handleAnalyzeRequirements}
                disabled={analyzing || uploading || saveDesignMutation.isPending || (!draft.service && (entryMode === "fields" || !draft.requirements?.trim()))}
                className="shrink-0 rounded-control"
              >
                {analyzing ? (
                  <LoaderCircle className="me-2 h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="me-2 h-4 w-4" />
                )}
                {tOrder("analyzeRequirements")}
              </Button>
            </div>
            {analysisError && (
              <p role="alert" className="mt-3 text-xs text-destructive-text">
                {analysisErrorMessage || tOrder("analysisFailed")}
              </p>
            )}
            {unreadableDesignCount > 0 && (
              <p className="mt-3 text-xs text-muted-foreground">
                {tOrder("analysisUnsupportedFiles")}
              </p>
            )}
            {analysis && (
              <div aria-live="polite" className="mt-4 space-y-4 border-t border-border-subtle pt-4 dark:border-on-color/10">
                <div className="rounded-md bg-primary-soft px-3 py-2 text-xs font-medium text-primary-text dark:bg-primary/20">
                  {analysis.status === "READY_FOR_NEXT_PHASE"
                    ? tOrder("analysisReady")
                    : analysis.status === "NEEDS_REVIEW"
                      ? tOrder("analysisNeedsReview")
                      : tOrder("analysisNeedsClarification")}
                </div>
                <div className="flex flex-wrap gap-2 text-[11px]">
                  <span className="rounded-full border border-border px-2.5 py-1">
                    {tOrder("analysisRequirementsComplete")}: {analysis.requirementsComplete ? tOrder("yes") : tOrder("no")}
                  </span>
                  <span className="rounded-full border border-border px-2.5 py-1">
                    {tOrder("analysisPricingReady")}: {pricingReady ? tOrder("yes") : tOrder("no")}
                  </span>
                  {adminReviewRequired && (
                    <span className="rounded-full border border-warning/40 bg-warning/10 px-2.5 py-1 text-warning-text">
                      {tOrder("analysisAdminReviewRequired")}
                    </span>
                  )}
                </div>
                {analysis.requirementsComplete && !analysis.pricingReady && (
                  <p className="text-xs text-muted-foreground">{tOrder("analysisPricingPending")}</p>
                )}
                {analysis.status === "READY_FOR_NEXT_PHASE" && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleResearchLocalRates}
                    disabled={researchingRates}
                    className="rounded-control"
                  >
                    {researchingRates && <LoaderCircle className="me-2 h-4 w-4 animate-spin" />}
                    {tOrder("marketResearchButton")}
                  </Button>
                )}
                <p className="text-sm leading-6">{analysis.summary}</p>
                {Object.keys(analysis.normalizedValues).length > 0 && (
                  <div>
                    <h4 className="mb-2 text-xs font-semibold">{tOrder("analysisFields")}</h4>
                    <dl className="grid gap-2 sm:grid-cols-2">
                      {Object.entries(analysis.normalizedValues).map(([key, value]) => {
                        const source = analysis.fieldSources[key];
                        const provenance = analysis.fieldProvenance[key];
                        const provenanceLabel = provenance === "ai_extracted"
                          ? tOrder("analysisAiExtracted")
                          : provenance === "design_detected"
                            ? tOrder("analysisDesignDetected")
                            : provenance === "customer_confirmed"
                              ? tOrder("analysisCustomerConfirmed")
                              : provenance === "researched"
                                ? tOrder("analysisResearched")
                                : provenance === "admin_modified"
                                  ? tOrder("analysisAdminModified")
                                  : provenance === "assumption"
                                    ? tOrder("analysisAssumption")
                                    : tOrder("analysisCustomerEntered");
                        return (
                          <div key={key} className={`rounded-md border px-3 py-2 ${source === "ai" || provenance === "design_detected" ? "border-primary/40 bg-primary-soft/50 dark:bg-primary/10" : "border-border-subtle dark:border-on-color/10"}`}>
                            <dt className="text-[11px] text-muted-foreground">
                              {analysisFieldLabels[key] ?? key.replace(/([A-Z])/g, " $1")}
                              <span className="ms-2 font-medium text-primary-text">
                                {provenanceLabel}
                              </span>
                            </dt>
                            <dd className="mt-1 break-words text-xs font-medium">
                              {Array.isArray(value) ? value.join(", ") : String(value)}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  </div>
                )}
                {analysis.designDetectedFields.length > 0 && (
                  <div className="rounded-md border border-border-subtle p-3 dark:border-on-color/10">
                    <h4 className="text-xs font-semibold">{tOrder("analysisDesignFacts")}</h4>
                    <ul className="mt-2 space-y-2">
                      {analysis.designDetectedFields.map((field) => (
                        <li key={field.fieldKey} className="text-xs">
                          <span className="font-medium">{analysisFieldLabels[field.fieldKey] ?? field.fieldKey}: {Array.isArray(field.value) ? field.value.join(", ") : String(field.value)}</span>
                          <span className="ms-2 text-muted-foreground">{tOrder("analysisComponentConfidence")}: {tOrder(`confidence.${field.confidence}`)}</span>
                          <p className="mt-1 text-muted-foreground">{field.evidence}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {analysis.productionPlan ? (
                  <div className="space-y-3 rounded-md border border-border-subtle p-3 dark:border-on-color/10">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold">{tOrder("analysisProductionPlan")}</h4>
                      <span className={`rounded-full px-2.5 py-1 text-[11px] ${analysis.productionPlan.status === "COMPLETE" ? "bg-primary-soft text-primary-text dark:bg-primary/20" : "border border-warning/40 bg-warning/10 text-warning-text"}`}>
                        {analysis.productionPlan.status === "COMPLETE"
                          ? tOrder("analysisPlanComplete")
                          : tOrder("analysisPlanIncomplete")}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{analysis.productionPlan.summary}</p>
                    {analysis.productionPlan.components.length > 0 && (
                      <div>
                        <h5 className="mb-2 text-[11px] font-semibold">{tOrder("analysisPlanComponents")}</h5>
                        <ul className="space-y-2">
                          {analysis.productionPlan.components.map((component) => (
                            <li key={component.componentKey} className="rounded-md border border-border-subtle px-3 py-2 dark:border-on-color/10">
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="text-xs font-medium">{component.componentLabel}</span>
                                <span className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                                  <span>{tOrder(`analysisRequirementType.${component.requirement}`)}</span>
                                  <span>{tOrder(`analysisPlanOrigin.${component.origin}`)}</span>
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-muted-foreground">{component.description}</p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                <span className="font-medium">{tOrder("analysisPlanQuantity")}: </span>
                                {component.quantity.status === "derived" && component.quantity.value !== null
                                  ? `${component.quantity.value} ${component.quantity.unit}`
                                  : tOrder("analysisPlanQuantityMissing")}
                                <span className="ms-2">{component.quantity.basis}</span>
                              </p>
                              {component.specifications.length > 0 && (
                                <dl className="mt-2 space-y-1">
                                  {component.specifications.map((specification) => (
                                    <div key={`${component.componentKey}-${specification.name}`} className="text-xs">
                                      <dt className="font-medium">{specification.name}</dt>
                                      <dd className="text-muted-foreground">
                                        {specification.value}{specification.unit ? ` ${specification.unit}` : ""}
                                        <span className="ms-2">{specification.evidence}</span>
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                              )}
                              {component.rateRequirement && (
                                <p className="mt-2 text-xs text-muted-foreground">
                                  <span className="font-medium">{tOrder("analysisPlanRate")}: </span>
                                  {tOrder(`analysisPlanRateCategory.${component.rateRequirement.category}`)} · {component.rateRequirement.itemDescription} · {component.rateRequirement.unit}
                                </p>
                              )}
                              {component.rateEvidence && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  <span className="font-medium">{tOrder("analysisPlanRateEvidence")}: </span>
                                  {component.rateEvidence.amount} {component.rateEvidence.currency} / {component.rateEvidence.unit} · {component.rateEvidence.sourceName}
                                  {component.rateEvidence.verificationStatus !== "VERIFIED" && (
                                    <span className="ms-2 text-warning-text">{tOrder("analysisPlanRateUnverified")}</span>
                                  )}
                                </p>
                              )}
                              {component.dependencies.length > 0 && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  <span className="font-medium">{tOrder("analysisPlanDependencies")}: </span>
                                  {component.dependencies.join(", ")}
                                </p>
                              )}
                              <p className="mt-1 border-s-2 border-border ps-2 text-xs text-muted-foreground">
                                <span className="font-medium">{tOrder(`analysisPlanEvidenceSource.${component.evidenceSource}`)}: </span>
                                {component.evidence}
                              </p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {analysis.productionPlan.missingInputs.length > 0 && (
                      <div>
                        <h5 className="mb-1 text-[11px] font-semibold">{tOrder("analysisPlanMissingInputs")}</h5>
                        <ul className="list-inside list-disc space-y-1 text-xs text-muted-foreground">
                          {analysis.productionPlan.missingInputs.map((input) => (
                            <li key={input.key}><span className="font-medium">{input.label}:</span> {input.reason}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {analysis.productionPlan.excludedComponents.length > 0 && (
                      <div>
                        <h5 className="mb-1 text-[11px] font-semibold">{tOrder("analysisPlanExcluded")}</h5>
                        <ul className="list-inside list-disc space-y-1 text-xs text-muted-foreground">
                          {analysis.productionPlan.excludedComponents.map((component) => (
                            <li key={component.componentKey}><span className="font-medium">{component.componentLabel}:</span> {component.reason}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {analysis.productionPlan.assumptions.length > 0 && (
                      <div>
                        <h5 className="mb-1 text-[11px] font-semibold">{tOrder("analysisPlanAssumptions")}</h5>
                        <ul className="list-inside list-disc space-y-1 text-xs text-muted-foreground">
                          {analysis.productionPlan.assumptions.map((assumption, index) => (
                            <li key={`${index}-${assumption}`}>{assumption}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : analysis.productionComponents.length > 0 && (
                  <div>
                    <h4 className="mb-2 text-xs font-semibold">{tOrder("analysisProductionComponents")}</h4>
                    <ul className="space-y-2">
                      {analysis.productionComponents.map((component) => (
                        <li key={component.componentKey} className="rounded-md border border-border-subtle px-3 py-2 dark:border-on-color/10">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="text-xs font-medium">{component.componentLabel}</span>
                            <span className="flex gap-2 text-[11px] text-muted-foreground">
                              {tOrder(`analysisRequirementType.${component.requirement}`)}
                              {tOrder("analysisComponentConfidence")}: {tOrder(`confidence.${component.confidence}`)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">{component.description}</p>
                          <p className="mt-1 text-xs text-muted-foreground">{component.basis}</p>
                          <p className="mt-1 border-s-2 border-border ps-2 text-xs text-muted-foreground">{component.evidence}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {analysis.dynamicRequirements.length > 0 && (
                  <div>
                    <h4 className="mb-2 text-xs font-semibold">{tOrder("analysisDynamicRequirements")}</h4>
                    <ul className="space-y-2">
                      {analysis.dynamicRequirements.map((detail) => (
                        <li key={detail.key} className="rounded-md border border-border-subtle px-3 py-2 dark:border-on-color/10">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="text-xs font-medium">{detail.label}</span>
                            <span className="text-[11px] text-muted-foreground">
                              {tOrder(`analysisRequirementType.${detail.requirement}`)} · {tOrder(`analysisRequirementState.${detail.state}`)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">{detail.basis}</p>
                          {detail.condition && <p className="mt-1 text-xs text-muted-foreground">{detail.condition}</p>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {analysis.assumptions.length > 0 && (
                  <div className="rounded-md border border-border bg-muted/30 p-3">
                    <h4 className="text-xs font-semibold">{tOrder("analysisAssumptions")}</h4>
                    <p className="mt-1 text-xs text-muted-foreground">{tOrder("analysisAssumptionsNotice")}</p>
                    <ul className="mt-2 space-y-2">
                      {analysis.assumptions.map((assumption) => (
                        <li key={assumption.fieldKey} className="text-xs">
                          <span className="font-medium">{analysisFieldLabels[assumption.fieldKey] ?? assumption.fieldKey.replace(/([A-Z])/g, " $1")}: {Array.isArray(assumption.value) ? assumption.value.join(", ") : String(assumption.value)}</span>
                          <span className="ms-2 text-primary-text">{tOrder("analysisAssumptionSource")}</span>
                          <p className="mt-1 text-muted-foreground">{assumption.reason}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {analysis.missingFields.length > 0 && (
                  <div>
                    <h4 className="mb-1 text-xs font-semibold">{tOrder("analysisMissing")}</h4>
                    <p className="text-xs text-muted-foreground">
                      {analysis.missingFields.map((field) => analysisFieldLabels[field] ?? field.replace(/([A-Z])/g, " $1")).join(", ")}
                    </p>
                  </div>
                )}
                {analysis.findings.length > 0 && (
                  <div>
                    <h4 className="mb-1 text-xs font-semibold">{tOrder("analysisFindings")}</h4>
                    <ul className="list-inside list-disc space-y-1 text-xs text-muted-foreground">
                      {analysis.findings.map((finding, index) => <li key={`${finding.fieldKey}-${index}`}><span className="me-1 font-medium">{tOrder(`analysisFindingCategories.${finding.category}`)}:</span>{finding.message}</li>)}
                    </ul>
                  </div>
                )}
                <RequirementClarificationChat
                  analysis={analysis}
                  submitting={clarifying}
                  onSubmit={handleSubmitClarifications}
                />
                {!!(analysis.designFiles?.length ?? (analysis.designFile ? 1 : 0)) && (
                  <p className="text-xs text-muted-foreground">
                    {tOrder("analysisFiles")}: {(analysis.designFiles ?? (analysis.designFile ? [analysis.designFile] : [])).map((file) => file.name).join(", ")}
                  </p>
                )}
              </div>
            )}
          </section>
          <div className="mt-4 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 dark:border-on-color/10 sm:flex-row sm:justify-between">
            <Button
              type="button"
              variant="outline"
              onClick={handleCancel}
              disabled={submitting}
              className="rounded-control sm:min-w-28"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleAddToCart}
              disabled={submitting || uploading}
              className="rounded-control bg-primary sm:min-w-40"
            >
              {submitting ? (
                <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ShoppingCart className="mr-2 h-4 w-4" />
              )}
              Add to Cart <ArrowRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </section>

        <aside className="rounded-lg border border-border bg-card p-4 shadow-sm dark:border-on-color/10 dark:bg-card xl:sticky xl:top-4">
          <h2 className="flex items-center gap-3 text-base font-semibold">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-soft text-primary-text dark:bg-primary/10">
              <Layers className="h-4 w-4" />
            </span>
            {tOrder("summaryTitle")}
          </h2>
          <dl className="mt-3 divide-y divide-border-subtle dark:divide-border">
            {summaryRows.map(([label, value]) => (
              <div
                key={label}
                className="flex justify-between gap-3 py-2 text-xs"
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="max-w-[62%] text-end font-medium text-foreground dark:text-neutral-200">
                  {value}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mt-3 rounded-lg border border-border-subtle p-3 dark:border-on-color/10">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold">{tOrder("summaryEstimate")}</span>
              <span className="text-lg font-bold text-primary-text">
                {pricingLoading ? (
                  <LoaderCircle className="inline h-4 w-4 animate-spin" />
                ) : pricingResult?.status === "NEEDS_REVIEW" && pricingResult.analysisId === analysis?.analysisId && pricingResult.predictedAmount === null ? (
                  tOrder(pricingResult.retryable ? "estimateUnavailableShort" : "estimateNeedsReview")
                ) : (
                  (pricing?.formattedAmount ?? "—")
                )}
              </span>
            </div>
            {pricing && (
              <p className="mt-1 text-end text-[10px] text-neutral-400">
                {pricingResult?.status === "NEEDS_REVIEW" && pricingResult.predictedAmount === null
                  ? tOrder(pricingResult.retryable ? "estimateTemporarilyUnavailable" : "estimateNeedsReview")
                  : tOrder("estimateOnly")}
              </p>
            )}
          </div>
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-primary-soft px-3 py-2.5 text-[10px] leading-4 text-primary-text dark:bg-primary/40 dark:text-primary-soft-foreground">
            <CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{tOrder("summaryReviewNote")}</span>
          </div>
          {analysis?.status === "READY_FOR_NEXT_PHASE" && pricingLoading && (
            <p className="mt-2 text-end text-xs text-muted-foreground" role="status">{tOrder("estimateCalculating")}</p>
          )}
          {analysis?.status === "READY_FOR_NEXT_PHASE" && pricingError && (
            <div className="mt-2 flex items-center justify-between gap-3 text-xs text-destructive-text" role="alert">
              <span>{pricingRetryAfterSeconds === null
                ? tOrder("estimateFailed")
                : tOrder("estimateRateLimited", { seconds: pricingRetryAfterSeconds })}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => void refetchPricingEstimate()}>{tOrder("retryEstimate")}</Button>
            </div>
          )}
          {analysis?.status === "READY_FOR_NEXT_PHASE" && !pricingError && pricingResult?.analysisId === analysis.analysisId && pricingResult.retryable && (
            <div className="mt-2 flex items-center justify-between gap-3 text-xs text-muted-foreground" role="status">
              <span>{tOrder("estimateTemporarilyUnavailable")}</span>
              <Button type="button" size="sm" variant="outline" disabled={pricingLoading} onClick={() => void refetchPricingEstimate()}>{tOrder("retryEstimate")}</Button>
            </div>
          )}
          {analysis?.status === "READY_FOR_NEXT_PHASE" && pricingResult?.analysisId === analysis.analysisId && (
            <details className="mt-3 rounded-lg border border-border bg-card p-3 text-xs dark:bg-surface-2">
              <summary className="cursor-pointer select-none font-semibold text-foreground">
                {tOrder("estimateBreakdown")}
              </summary>
              <div className="mt-3 space-y-3">
                <p className="text-muted-foreground">{tOrder("estimateBasisDescription")}</p>
              {draft.requirements?.trim() && (
                <div className="rounded-md bg-muted/60 p-2.5">
                  <p className="font-medium">{tOrder("descriptionIncluded")}</p>
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{draft.requirements.trim()}</p>
                </div>
              )}
              {pricingResult.components?.length ? pricingResult.components.map((component) => (
                <article key={component.componentKey} className="space-y-2 border-t border-border pt-3 first:border-0 first:pt-0">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h4 className="font-semibold text-foreground">{estimatePlaceholder ? tOrder("estimatePreparing") : component.label}</h4>
                      <p className="mt-0.5 text-muted-foreground">{component.description}</p>
                    </div>
                    <span className="shrink-0 text-end font-semibold">{component.amount === null ? tOrder(pricingResult.retryable ? "estimateUnavailableShort" : "estimateNeedsReview") : formatEstimateCurrency(component.amount, component.currency)}</span>
                  </div>
                  <p><span className="font-medium">{tOrder("estimateBasis")}: </span><span className="text-muted-foreground">{estimatePlaceholder ? tOrder("estimatePreparingBasis") : component.basis}</span></p>
                  {component.quantity !== null && component.quantityUnit && <p><span className="font-medium">{tOrder("estimateQuantity")}: </span><span className="text-muted-foreground">{component.quantity} {component.quantityUnit}</span></p>}
                  {component.lowAmount !== null && component.highAmount !== null && <p><span className="font-medium">{tOrder("estimateComponentRange")}: </span><span className="text-muted-foreground">{formatEstimateCurrency(component.lowAmount, component.currency)} – {formatEstimateCurrency(component.highAmount, component.currency)}</span></p>}
                  {!!component.marketRateSources.length && <div className="space-y-1">
                    <p className="font-medium">{tOrder("rateSources")}</p>
                    {component.marketRateSources.map((source, index) => <p key={`${source.sourceName}-${index}`} className="text-muted-foreground">
                      {source.sourceUrl ? <a className="text-primary underline" href={source.sourceUrl} target="_blank" rel="noreferrer">{source.sourceName}</a> : source.sourceName}
                      {` · ${formatEstimateCurrency(source.amount, source.currency)} / ${source.unit} · ${source.verificationStatus.toLowerCase().replaceAll("_", " ")}`}
                    </p>)}
                  </div>}
                  {!!component.formulaSources.length && <div className="space-y-1"><p className="font-medium">{tOrder("processSources")}</p>{component.formulaSources.map((source, index) => <p key={`${source.url}-${index}`}><a className="text-primary underline" href={source.url} target="_blank" rel="noreferrer">{source.name}</a><span className="text-muted-foreground"> — {source.evidence}</span></p>)}</div>}
                  {!!component.assumptions.length && <p className="text-warning-text"><span className="font-medium">{tOrder("estimateAssumptions")}: </span>{component.assumptions.join(" · ")}</p>}
                  {!!component.uncertainties.length && !estimatePlaceholder && <p className="text-warning-text"><span className="font-medium">{tOrder("estimateUncertainties")}: </span>{component.uncertainties.join(" · ")}</p>}
                </article>
              )) : <p className="text-muted-foreground">{tOrder("estimateBreakdownPending")}</p>}
              {pricingResult.unresolved?.length ? <p className="border-t border-border pt-2 font-medium text-warning-text">{tOrder(pricingResult.retryable ? "estimateTemporarilyUnavailable" : "estimateReviewTotal")}</p> : null}
              {typeof pricingResult.predictedAmount === "number" && typeof pricingResult.lowAmount === "number" && typeof pricingResult.highAmount === "number" && typeof pricingResult.uncertaintyPercent === "number" ? (
                <div className="border-t border-border pt-2 text-muted-foreground">
                  <p>{tOrder("estimateExpectedRange")}: {formatEstimateCurrency(pricingResult.lowAmount, pricingResult.currency ?? null)} – {formatEstimateCurrency(pricingResult.highAmount, pricingResult.currency ?? null)}</p>
                  <p>{tOrder("estimateUncertainty")}: {(pricingResult.uncertaintyPercent * 100).toFixed(1)}% ({tOrder(`estimateUncertaintyLevel.${pricingResult.uncertaintyLevel}`)})</p>
                  {!!pricingResult.uncertaintyDrivers?.length && <p className="mt-1 text-warning-text">{pricingResult.uncertaintyDrivers.join(" · ")}</p>}
                </div>
              ) : null}
              </div>
            </details>
          )}
        </aside>
      </div>
    </main>
  );
}

function Field({
  label,
  error,
  required = false,
  className = "",
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`min-w-0 space-y-1.5 ${className}`}>
      <label className="block text-xs font-medium text-foreground dark:text-neutral-300">
        {label}
        {required && <span className="ms-1 text-destructive-text">*</span>}
      </label>
      {children}
      {error && <p className="text-[11px] text-destructive-text">{error}</p>}
    </div>
  );
}
