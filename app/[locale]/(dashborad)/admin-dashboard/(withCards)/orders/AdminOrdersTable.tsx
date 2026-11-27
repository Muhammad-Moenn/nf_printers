"use client";

import {
  CheckCircle2,
  Eye,
  ExternalLink,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { toast } from "react-toastify";

import {
  approveEstimatedPrice,
  adjustQuoteComponents,
  getAdminOrderRequirementReview,
  overrideEstimatedPrice,
  reviewOrderProductionRequirements,
  updateAdminOrder,
  updateAdminOrderStatus,
} from "@/lib/data/admin-dashboard";
import type {
  AdminOrderItem,
  AdminOrderStatus,
} from "@/app/schemas/admin-dashboard-schema";
import type { PricingBreakdownItem } from "@/app/schemas/pricing-breakdown";
type AdminRequirementReview = Extract<Awaited<ReturnType<typeof getAdminOrderRequirementReview>>, { success: true }>;
import CustomTable, {
  type Column,
  type ServerTableState,
} from "@/components/custom-table";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const orderStatuses: { value: AdminOrderStatus; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "processing", label: "Processing" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

const statusesRequiringFinalPrice: AdminOrderStatus[] = [
  "processing",
  "in_progress",
  "completed",
];

function formatDate(value: Date | string | null) {
  if (!value) {
    return "-";
  }

  return new Intl.DateTimeFormat("en-PK", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  }).format(new Date(value));
}

function toDateInputValue(value: Date | string | null) {
  if (!value) {
    return "";
  }

  return new Date(value).toISOString().slice(0, 10);
}

function toEditableQuoteComponents(components: PricingBreakdownItem[]) {
  return components.map((component) => {
    const {
      status: _status,
      formulaKey: _formulaKey,
      formulaVersion: _formulaVersion,
      formulaId: _formulaId,
      formulaSnapshot: _formulaSnapshot,
      formulaSources: _formulaSources,
      calculationDetails: _calculationDetails,
      lowAmount: _lowAmount,
      highAmount: _highAmount,
      ...editable
    } = component;
    return editable;
  });
}

function formatAmount(value: string | number | null, currency = "PKR") {
  if (value === null) {
    return "-";
  }

  const amount = Number(String(value).replace(/[^\d.]/g, ""));

  if (Number.isNaN(amount)) {
    return `Rs ${value}`;
  }

  return new Intl.NumberFormat("en-PK", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatCurrencyAmount(value: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-PK", { style: "currency", currency }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString("en-PK")}`;
  }
}

function PricingState({ order }: { order: AdminOrderItem }) {
  const styles = {
    PENDING_REVIEW:
      "border-warning-border bg-warning-soft text-warning-text dark:border-warning/20 dark:bg-warning/10 dark:text-warning-soft-foreground",
    APPROVED:
      "border-success-border bg-success-soft text-success-text dark:border-success/20 dark:bg-success/10 dark:text-success-soft-foreground",
    OVERRIDDEN:
      "border-violet-border bg-violet-soft text-violet-text dark:border-violet/20 dark:bg-violet/10 dark:text-violet-soft-foreground",
  };
  const labels = {
    PENDING_REVIEW: "Needs review",
    APPROVED: "Approved",
    OVERRIDDEN: "Adjusted",
  };
  const estimateSource =
    order.pricingSource === "ML_MODEL" ? "AI estimate" : "Rule estimate";

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex rounded-badge border px-2 py-0.5 text-[10px] font-semibold ${styles[order.pricingStatus]}`}
      >
        {labels[order.pricingStatus]}
      </span>
      <span className="text-[10px] font-medium text-muted-foreground">
        {estimateSource}
      </span>
    </div>
  );
}

function DetailItem({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3 dark:border-[var(--input)] dark:bg-[var(--surface-3)]">
      <p className="text-xs font-medium uppercase text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 break-words text-sm font-semibold text-foreground dark:text-neutral-100">
        {value || "-"}
      </p>
    </div>
  );
}

export default function AdminOrdersTable({
  orders,
  onStatusChanged,
  serverState,
}: {
  orders: AdminOrderItem[];
  onStatusChanged: () => void;
  serverState?: ServerTableState;
}) {
  const [selectedOrder, setSelectedOrder] = useState<AdminOrderItem | null>(
    null
  );
  const [editingOrder, setEditingOrder] = useState<AdminOrderItem | null>(null);
  const [editDraft, setEditDraft] = useState({
    product: "",
    service: "",
    quantity: "",
    deliveryDate: "",
    requirements: "",
  });
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [isReviewingPrice, setIsReviewingPrice] = useState(false);
  const [requirementReview, setRequirementReview] = useState<AdminRequirementReview | null>(null);
  const [isLoadingRequirementReview, setIsLoadingRequirementReview] = useState(false);
  const [overrideAmount, setOverrideAmount] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [componentDrafts, setComponentDrafts] = useState<PricingBreakdownItem[]>([]);
  const [componentSpecificationsJson, setComponentSpecificationsJson] = useState<string[]>([]);
  const [componentRatesJson, setComponentRatesJson] = useState<string[]>([]);
  const [requirementReviewNote, setRequirementReviewNote] = useState("");
  const [isPending, startTransition] = useTransition();
  const quoteBlocked = Boolean(selectedOrder?.requiresProductionReview && selectedOrder.productionRequirementReview?.decision !== "APPROVED");

  const openOrderDetails = (order: AdminOrderItem) => {
    setSelectedOrder(order);
    setRequirementReview(null);
    setIsLoadingRequirementReview(true);
    void getAdminOrderRequirementReview(order.id).then((result) => {
      if (result.success) setRequirementReview(result);
      else toast.error(result.error);
    }).catch(() => toast.error("Could not load the original and clarified requirements.")).finally(() => setIsLoadingRequirementReview(false));
    setOverrideAmount(
      String(order.finalAmount ?? order.estimatedAmount ?? order.amount)
    );
    setOverrideReason(order.adjustmentReason ?? "");
    const components = structuredClone(order.pricingBreakdown ?? []);
    setComponentDrafts(components);
    setComponentSpecificationsJson(components.map((item) => JSON.stringify(item.specifications ?? [], null, 2)));
    setComponentRatesJson(components.map((item) => JSON.stringify(item.marketRateSources ?? [], null, 2)));
    setRequirementReviewNote("");
  };

  const columns = useMemo<Column<AdminOrderItem>[]>(
    () => [
      { key: "designs", label: "Design" },
      {
        key: "id",
        label: "Order ID",
        sortable: true,
        render: (value) => (
          <span className="font-mono text-xs font-semibold">
            #{String(value).slice(-6).toUpperCase()}
          </span>
        ),
      },
      {
        key: "customerName",
        label: "Customer",
        sortable: true,
        render: (_value, row) => (
          <div className="min-w-[120px] max-w-[150px]">
            <p className="truncate font-medium text-foreground dark:text-neutral-100">
              {row.customerName}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {row.customerEmail}
            </p>
          </div>
        ),
      },
      {
        key: "product",
        label: "Order details",
        sortable: true,
        render: (_value, row) => (
          <div className="min-w-[130px] max-w-[170px]">
            <p className="truncate font-semibold text-foreground dark:text-neutral-100">
              {row.product}
            </p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {row.service} | Qty {row.quantity}
            </p>
          </div>
        ),
      },
      {
        key: "paperType",
        label: "Print Specs",
        hideOnMobile: true,
        render: (_value, row) => (
          <div className="min-w-[150px] text-xs">
            <p className="font-medium text-foreground dark:text-neutral-200">
              {row.paperType || "Paper not set"}
              {row.gsm ? ` · ${row.gsm} GSM` : ""}
            </p>
            <p className="mt-1 text-muted-foreground">
              {[row.colorMode, row.sides].filter(Boolean).join(" · ") ||
                "Print settings not set"}
            </p>
          </div>
        ),
      },
      {
        key: "status",
        label: "Status",
        sortable: true,
        render: (value) => <StatusBadge status={value as AdminOrderStatus} />,
      },
      {
        key: "orderDate",
        label: "Schedule",
        sortable: true,
        hideBelow: "2xl",
        render: (_value, row) => (
          <div className="min-w-[120px] text-xs">
            <p className="text-muted-foreground">
              Ordered {formatDate(row.orderDate)}
            </p>
            <p className="mt-1 font-medium text-foreground dark:text-neutral-200">
              Due {formatDate(row.deliveryDate)}
            </p>
          </div>
        ),
      },
      {
        key: "amount",
        label: "Quote",
        sortable: true,
        hideOnMobile: true,
        render: (_value, row) => (
          <div className="min-w-[120px]">
            <p className="font-semibold">
              {formatAmount(
                row.finalAmount ?? row.estimatedAmount ?? row.amount
              )}
            </p>
            <PricingState order={row} />
          </div>
        ),
      },
      { key: "actions", label: "Actions" },
    ],
    []
  );

  const handleStatusChange = (orderId: string, status: AdminOrderStatus) => {
    setUpdatingOrderId(orderId);

    startTransition(async () => {
      const result = await updateAdminOrderStatus({ orderId, status });

      if (!result.success) {
        toast.error(result.error);
        setUpdatingOrderId(null);
        return;
      }

      toast.success("Order status updated");
      onStatusChanged();
      setUpdatingOrderId(null);
    });
  };

  const openEditDialog = (order: AdminOrderItem) => {
    setEditingOrder(order);
    setEditDraft({
      product: order.product,
      service: order.service,
      quantity: order.quantity,
      deliveryDate: toDateInputValue(order.deliveryDate),
      requirements: order.requirements ?? "",
    });
  };

  const handleEditSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!editingOrder) {
      return;
    }

    setIsSavingEdit(true);
      const result = await updateAdminOrder({
      orderId: editingOrder.id,
      ...editDraft,
      deliveryDate: editDraft.deliveryDate || null,
    });

    if (!result.success) {
      toast.error(result.error);
      setIsSavingEdit(false);
      return;
    }

    toast.success("Order updated");
    setEditingOrder(null);
    setIsSavingEdit(false);
    onStatusChanged();
  };

  const openDesignPreview = (order: AdminOrderItem) => {
    const design = order.designs[0];

    if (!design) {
      toast.info("This order has no uploaded design.");
      return;
    }

    window.open(design.url, "_blank", "noopener,noreferrer");
  };

  const handleApproveEstimate = async () => {
    if (!selectedOrder) return;

    setIsReviewingPrice(true);
      const result = await approveEstimatedPrice(selectedOrder.id);
    setIsReviewingPrice(false);

    if (!result.success) {
      toast.error(result.error);
      return;
    }

    toast.success("Quote approved and sent to the customer");
    setSelectedOrder(null);
    onStatusChanged();
  };

  const handleRequirementDecision = async (decision: "APPROVED" | "REJECTED") => {
    if (!selectedOrder) return;
    if (requirementReviewNote.trim().length < 5) {
      toast.error("Enter a review note of at least 5 characters.");
      return;
    }
    let components: PricingBreakdownItem[];
    try {
      components = componentDrafts.map((component, index) => ({
        ...component,
        specifications: JSON.parse(componentSpecificationsJson[index] ?? "[]") as PricingBreakdownItem["specifications"],
        marketRateSources: JSON.parse(componentRatesJson[index] ?? "[]") as PricingBreakdownItem["marketRateSources"],
      }));
    } catch {
      toast.error("Specifications and rate evidence must contain valid JSON arrays.");
      return;
    }
    setIsReviewingPrice(true);
    const result = await reviewOrderProductionRequirements({
      orderId: selectedOrder.id,
      expectedUpdatedAt: selectedOrder.updatedAt,
      decision,
      reason: requirementReviewNote,
      ...(decision === "APPROVED" ? { components: toEditableQuoteComponents(components) } : {}),
    });
    setIsReviewingPrice(false);
    if (!result.success) {
      toast.error(result.error);
      return;
    }
    toast.success(decision === "APPROVED" ? "Production requirements approved" : "Production requirements rejected");
    setSelectedOrder(null);
    onStatusChanged();
  };

  const handleOverrideEstimate = async () => {
    if (!selectedOrder) return;

    const normalizedAmount = overrideAmount.replace(/[\s,]/g, "");
    const parsedAmount = Number(normalizedAmount);

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast.error("Enter a valid final price greater than zero.");
      return;
    }

    if (overrideReason.trim().length < 5) {
      toast.error("Enter an adjustment reason of at least 5 characters.");
      return;
    }

    setIsReviewingPrice(true);
      const result = await overrideEstimatedPrice({
      orderId: selectedOrder.id,
      finalAmount: normalizedAmount,
      reason: overrideReason,
    });
    setIsReviewingPrice(false);

    if (!result.success) {
      toast.error(result.error);
      return;
    }

    toast.success("Adjusted quote saved and sent to the customer");
    setSelectedOrder(null);
    onStatusChanged();
  };

  const handleAdjustComponents = async () => {
    if (!selectedOrder) return;
    if (overrideReason.trim().length < 5) {
      toast.error("Enter an adjustment reason of at least 5 characters.");
      return;
    }
    let components: PricingBreakdownItem[];
    try {
      components = componentDrafts.map((component, index) => ({
        ...component,
        specifications: JSON.parse(componentSpecificationsJson[index] ?? "[]") as PricingBreakdownItem["specifications"],
        marketRateSources: JSON.parse(componentRatesJson[index] ?? "[]") as PricingBreakdownItem["marketRateSources"],
      }));
    } catch {
      toast.error("Specifications and rate evidence must contain valid JSON arrays.");
      return;
    }
    if (components.length === 0 || components.some((component) => component.amount === null || !Number.isFinite(component.amount) || component.amount < 0)) {
      toast.error("Add at least one component and enter a non-negative final amount for each component.");
      return;
    }
    setIsReviewingPrice(true);
    const result = await adjustQuoteComponents({
      orderId: selectedOrder.id,
      expectedUpdatedAt: selectedOrder.updatedAt,
      components: toEditableQuoteComponents(components),
      reason: overrideReason,
    });
    setIsReviewingPrice(false);
    if (!result.success) {
      toast.error(result.error);
      return;
    }
    toast.success("Adjusted components saved and the revised quote was sent");
    setSelectedOrder(null);
    onStatusChanged();
  };

  const updateComponent = (index: number, updates: Partial<PricingBreakdownItem>) => {
    setComponentDrafts((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...updates } : item));
  };

  const addQuoteComponent = () => {
    if (componentDrafts.length >= 20) {
      toast.info("A quote can contain at most 20 components.");
      return;
    }
    const component: PricingBreakdownItem = {
      componentKey: `admin-${crypto.randomUUID()}`,
      label: "Additional production charge",
      description: "Admin-entered production component",
      category: "OTHER_FINISHING",
      origin: "admin_added",
      requirement: "required",
      productionProcess: "",
      quantity: null,
      quantityUnit: null,
      specifications: [],
      dependencies: [],
      status: "NEEDS_REVIEW",
      amount: null,
      currency: selectedOrder?.currency ?? "PKR",
      calculationMethod: "Manual admin quotation",
      marketRateSources: [],
      formulaSources: [],
      assumptions: [],
      uncertainties: [],
      lowAmount: null,
      highAmount: null,
    };
    setComponentDrafts((current) => [...current, component]);
    setComponentSpecificationsJson((current) => [...current, "[]"]);
    setComponentRatesJson((current) => [...current, "[]"]);
  };

  const removeQuoteComponent = (index: number) => {
    setComponentDrafts((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setComponentSpecificationsJson((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setComponentRatesJson((current) => current.filter((_, itemIndex) => itemIndex !== index));
  };

  return (
    <>
      <CustomTable
        data={orders}
        columns={columns}
        defaultPageSize={10}
        pageSizeOptions={[10, 20, 50]}
        searchPlaceholder="Search by order ID, customer, or design..."
        tableClassName="min-w-[780px] 2xl:min-w-[1120px]"
        compactSpacing
        darkPalette="services"
        serverState={serverState}
        renderActions={(order) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-9 w-9 rounded-lg border-border bg-card text-muted-foreground shadow-none hover:bg-surface-2 dark:border-[var(--input)] dark:bg-[var(--surface-4)] dark:text-neutral-300 dark:hover:bg-[var(--surface-4)]"
                aria-label={`Open actions for order ${order.id}`}
              >
                {isPending && updatingOrderId === order.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MoreVertical className="h-4 w-4" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>Order actions</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => openOrderDetails(order)}>
                <Eye className="h-4 w-4" />
                Manage order
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openDesignPreview(order)}>
                <ExternalLink className="h-4 w-4" />
                Open design
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openEditDialog(order)}>
                <Pencil className="h-4 w-4" />
                Edit details
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>Change status</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-48">
                  {orderStatuses.map((status) => {
                    const requiresPriceReview =
                      statusesRequiringFinalPrice.includes(status.value) &&
                      (order.finalAmount === null ||
                        order.pricingStatus === "PENDING_REVIEW");

                    return (
                      <DropdownMenuItem
                        key={status.value}
                        disabled={requiresPriceReview || status.value === order.status}
                        onSelect={() => handleStatusChange(order.id, status.value)}
                      >
                        {status.label}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      />

      <Dialog
        open={Boolean(selectedOrder)}
        onOpenChange={(open) => !open && setSelectedOrder(null)}
      >
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-3xl dark:border-[var(--border)] dark:bg-[var(--surface-3)] dark:text-neutral-100">
          <DialogHeader>
            <DialogTitle>Manage Order</DialogTitle>
            <DialogDescription>
              {selectedOrder
                ? `#${selectedOrder.id.slice(-6).toUpperCase()} for ${
                    selectedOrder.customerName
                  }`
                : "Review order information."}
            </DialogDescription>
          </DialogHeader>

          {selectedOrder && (
            <div className="grid gap-3 sm:grid-cols-2">
              <DetailItem label="Customer" value={selectedOrder.customerName} />
              <DetailItem label="Email" value={selectedOrder.customerEmail} />
              <DetailItem label="Product" value={selectedOrder.product} />
              <DetailItem label="Service" value={selectedOrder.service} />
              <DetailItem label="Quantity" value={selectedOrder.quantity} />
              <DetailItem label="Status" value={selectedOrder.status.replaceAll("_", " ")} />
              <DetailItem
                label="Order Date"
                value={formatDate(selectedOrder.orderDate)}
              />
              <DetailItem
                label="Delivery Date"
                value={formatDate(selectedOrder.deliveryDate)}
              />
              <DetailItem label="Paper Type" value={selectedOrder.paperType} />
              <DetailItem label="Paper Brand" value={selectedOrder.paperBrand} />
              <DetailItem label="Size" value={selectedOrder.size} />
              {selectedOrder.size === "Custom" && (
                <DetailItem
                  label="Custom Dimensions"
                  value={
                    selectedOrder.customWidth && selectedOrder.customHeight
                      ? `${selectedOrder.customWidth} × ${selectedOrder.customHeight} ${selectedOrder.sizeUnit ?? ""}`
                      : null
                  }
                />
              )}
              <DetailItem label="GSM" value={selectedOrder.gsm} />
              <DetailItem label="Color Mode" value={selectedOrder.colorMode} />
              <DetailItem
                label="Number of Colors"
                value={selectedOrder.colorCount?.toString()}
              />
              <DetailItem
                label="Pages"
                value={selectedOrder.pageCount?.toString()}
              />
              <DetailItem
                label="Quantity Unit"
                value={selectedOrder.quantityUnit}
              />
              <DetailItem
                label="Country / City"
                value={[selectedOrder.country, selectedOrder.city]
                  .filter(Boolean)
                  .join(" / ")}
              />
              <DetailItem label="Sides" value={selectedOrder.sides} />
              <DetailItem
                label="Finishing"
                value={selectedOrder.finishingOptions.join(", ")}
              />
              <div className="sm:col-span-2">
                <DetailItem
                  label="Requirements"
                  value={selectedOrder.requirements}
                />
              </div>

              <section className="space-y-3 rounded-lg border border-border bg-card p-4 dark:bg-[var(--surface-2)] sm:col-span-2">
                <div><h3 className="font-semibold">Original and clarified requirements</h3><p className="mt-1 text-xs text-muted-foreground">Review the customer's saved form, changes, AI analysis, and clarification history alongside the order files.</p></div>
                {isLoadingRequirementReview ? <p className="text-sm text-muted-foreground">Loading requirement history…</p> : requirementReview ? <div className="grid gap-3 lg:grid-cols-2">
                  <div><p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Original saved form</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify(requirementReview.originalDraft, null, 2)}</pre></div>
                  <div><p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Latest saved form</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify(requirementReview.currentDraft, null, 2)}</pre></div>
                  <div><p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Field change history</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify(requirementReview.fieldChangeHistory, null, 2)}</pre></div>
                  <div className="lg:col-span-2"><p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Latest AI analysis and clarification history</p><pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify(requirementReview.analysis, null, 2)}</pre></div>
                  {requirementReview.analysis && <div><p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Market research runs and rate observations</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify({ runs: requirementReview.analysis.marketResearchRuns, rates: requirementReview.analysis.marketRates }, null, 2)}</pre></div>}
                  {requirementReview.analysis && <div><p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Formula versions and review status</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify(requirementReview.analysis.formulas, null, 2)}</pre></div>}
                  <div><p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Order calculation audit trail</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify(requirementReview.calculationAudits, null, 2)}</pre></div>
                  {!!selectedOrder.designs.length && <div className="lg:col-span-2"><p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Attached design files</p><div className="flex flex-wrap gap-2">{selectedOrder.designs.map((design, index) => <a key={`${design.key}-${index}`} href={design.url} target="_blank" rel="noreferrer" className="text-xs text-primary underline">{design.key.split("/").pop() || `Design ${index + 1}`}</a>)}</div></div>}
                </div> : <p className="text-sm text-muted-foreground">No saved requirement analysis is linked to this order. The order form details remain available above.</p>}
              </section>

              {selectedOrder.requiresProductionReview && (
                <section className="space-y-3 rounded-lg border border-warning-border bg-warning-soft/60 p-4 dark:border-warning/30 dark:bg-warning/10 sm:col-span-2">
                  <div>
                    <h3 className="font-semibold">Production Requirements Decision</h3>
                    <p className="mt-1 text-xs text-muted-foreground">Confirm or reject the analyzed production requirements before issuing the first quotation. This decision is saved with the reviewer, timestamp, reason, and a snapshot of the reviewed order.</p>
                  </div>
                  <p className="text-sm">Current decision: <span className="font-semibold">{selectedOrder.productionRequirementReview?.decision ?? "Not reviewed"}</span></p>
                  {selectedOrder.productionRequirementReview && <p className="text-xs text-muted-foreground">{selectedOrder.productionRequirementReview.reason} · {formatDate(selectedOrder.productionRequirementReview.reviewedAt)}</p>}
                  <Textarea value={requirementReviewNote} onChange={(event) => setRequirementReviewNote(event.target.value)} maxLength={500} minLength={5} placeholder="Record what you verified or what needs correction" aria-label="Production requirement review note" />
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" disabled={isReviewingPrice} onClick={() => void handleRequirementDecision("APPROVED")}>
                      {isReviewingPrice ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="me-2 h-4 w-4" />}
                      Approve Production Requirements
                    </Button>
                    <Button type="button" variant="outline" disabled={isReviewingPrice} onClick={() => void handleRequirementDecision("REJECTED")}>
                      Reject Requirements
                    </Button>
                  </div>
                  {requirementReview && "productionRequirementReviewHistory" in requirementReview && Array.isArray(requirementReview.productionRequirementReviewHistory) && requirementReview.productionRequirementReviewHistory.length > 0 && (
                    <details className="text-xs"><summary className="cursor-pointer font-medium">Review history ({requirementReview.productionRequirementReviewHistory.length})</summary><pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2">{JSON.stringify(requirementReview.productionRequirementReviewHistory, null, 2)}</pre></details>
                  )}
                </section>
              )}

              <section className="grid gap-4 rounded-lg border border-primary-border bg-primary-soft/70 p-4 dark:border-primary/60 dark:bg-primary/20 sm:col-span-2">
                <div>
                  <h3 className="font-semibold text-foreground dark:text-neutral-100">
                    Price Review
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Gemini identifies relevant cost items from the specifications and customer notes. The backend calculates amounts from validated formulas and eligible rates; review the sources and uncertainties before sending the quote.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <DetailItem
                    label="System Estimate"
                    value={formatAmount(selectedOrder.estimatedAmount)}
                  />
                  <DetailItem
                    label="Final Price"
                    value={formatAmount(selectedOrder.finalAmount)}
                  />
                  <DetailItem
                    label="Review Status"
                    value={selectedOrder.pricingStatus.replaceAll("_", " ")}
                  />
                  <DetailItem
                    label="Pricing Source"
                    value={selectedOrder.pricingSource?.replaceAll("_", " ")}
                  />
                  <DetailItem
                    label="Confidence"
                    value={selectedOrder.pricingConfidence ?? "-"}
                  />
                  <DetailItem
                    label="Reviewed"
                    value={formatDate(selectedOrder.priceReviewedAt)}
                  />
                </div>

                {(componentDrafts.length > 0 || selectedOrder.requiresProductionReview) && (
                    <div className="rounded-lg border border-primary-border bg-card p-3 dark:border-[var(--input)] dark:bg-[var(--surface-2)]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div><p className="text-xs font-medium uppercase text-muted-foreground">Estimate and quote components</p><p className="mt-1 text-[11px] text-muted-foreground">Edit this order's production details and quote-specific rate snapshots. These edits are retained in quotation history.</p></div>
                        <Button type="button" size="sm" variant="outline" disabled={componentDrafts.length >= 20} onClick={addQuoteComponent}><Plus className="me-1 h-4 w-4" />Add component</Button>
                      </div>
                      <div className="mt-2 grid gap-2">
                        {componentDrafts.map((item, index) => (
                          <div
                            key={`${item.componentKey ?? item.label}-${index}`}
                            className="space-y-2 border-b border-border-subtle py-3 last:border-0"
                          >
                            <div className="flex items-start gap-2">
                              <Input aria-label={`Component ${index + 1} name`} value={item.label} onChange={(event) => updateComponent(index, { label: event.target.value })} maxLength={180} />
                              <Button type="button" variant="outline" size="icon" aria-label={`Remove ${item.label}`} onClick={() => removeQuoteComponent(index)}><Trash2 className="h-4 w-4" /></Button>
                            </div>
                            <Textarea aria-label={`Component ${index + 1} description`} value={item.description ?? ""} onChange={(event) => updateComponent(index, { description: event.target.value })} maxLength={500} placeholder="Production component description" />
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                              <label className="grid gap-1 text-xs">Quantity<Input type="number" min="0.000001" step="any" value={item.quantity ?? ""} onChange={(event) => updateComponent(index, { quantity: event.target.value === "" ? null : Number(event.target.value) })} /></label>
                              <label className="grid gap-1 text-xs">Quantity unit<Input value={item.quantityUnit ?? ""} onChange={(event) => updateComponent(index, { quantityUnit: event.target.value || null })} maxLength={40} placeholder="copy, sheet, job" /></label>
                              <label className="grid gap-1 text-xs">Component amount ({selectedOrder.currency ?? "PKR"})<Input type="number" min="0" step="any" value={item.amount ?? ""} onChange={(event) => updateComponent(index, { amount: event.target.value === "" ? null : Number(event.target.value), currency: selectedOrder.currency ?? "PKR" })} /></label>
                              <label className="grid gap-1 text-xs">Category<Input value={item.category ?? "OTHER_FINISHING"} onChange={(event) => updateComponent(index, { category: event.target.value })} maxLength={40} /></label>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2">
                              <label className="grid gap-1 text-xs">Production process<Input value={item.productionProcess ?? ""} onChange={(event) => updateComponent(index, { productionProcess: event.target.value })} maxLength={180} /></label>
                              <label className="grid gap-1 text-xs">Calculation method reference<Input value={item.calculationMethod ?? ""} onChange={(event) => updateComponent(index, { calculationMethod: event.target.value })} maxLength={80} placeholder="Admin-verified method or manual charge" /></label>
                            </div>
                            <label className="grid gap-1 text-xs">Material specifications (JSON array)<Textarea className="font-mono text-xs" rows={3} value={componentSpecificationsJson[index] ?? "[]"} onChange={(event) => setComponentSpecificationsJson((current) => current.map((value, valueIndex) => valueIndex === index ? event.target.value : value))} aria-label={`Component ${index + 1} specifications`} /></label>
                            <label className="grid gap-1 text-xs">Quote-specific rate evidence (JSON array)<Textarea className="font-mono text-xs" rows={4} value={componentRatesJson[index] ?? "[]"} onChange={(event) => setComponentRatesJson((current) => current.map((value, valueIndex) => valueIndex === index ? event.target.value : value))} aria-label={`Component ${index + 1} rate evidence`} /></label>
                            <p className="text-[11px] text-muted-foreground">Rate edits here apply to this quotation snapshot. Use Market Rates to update the reusable rate registry.</p>
                            {item.basis && <p className="text-xs"><span className="font-medium">Original estimate basis: </span><span className="text-muted-foreground">{item.basis}</span></p>}
                            {item.productionProcess && <p className="text-xs"><span className="font-medium">Process: </span><span className="text-muted-foreground">{item.productionProcess}</span></p>}
                            {item.lowAmount != null && item.highAmount != null && <p className="text-xs"><span className="font-medium">Component range: </span><span className="text-muted-foreground">{formatAmount(item.lowAmount, selectedOrder.currency ?? "PKR")} – {formatAmount(item.highAmount, selectedOrder.currency ?? "PKR")}</span></p>}
                            {!!item.specifications?.length && <p className="text-xs"><span className="font-medium">Specifications: </span><span className="text-muted-foreground">{item.specifications.map((spec) => spec.name + ": " + spec.value).join(" · ")}</span></p>}
                            {item.basis && <p className="text-xs"><span className="font-medium">Basis: </span><span className="text-muted-foreground">{item.basis}</span></p>}
                            {!!item.marketRateSources?.length && <div className="space-y-1 text-xs">
                              <p className="font-medium">Rate sources</p>
                              {item.marketRateSources.map((source, sourceIndex) => <p key={`${source.sourceName}-${sourceIndex}`} className="text-muted-foreground">
                                {source.sourceUrl ? <a href={source.sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline">{source.sourceName}</a> : source.sourceName}
                                {` · ${formatCurrencyAmount(source.amount, source.currency)} / ${source.unit} · ${source.verificationStatus.replaceAll("_", " ")} · ${source.locationMatch.toLowerCase()}${source.researchedAt ? ` · researched ${formatDate(source.researchedAt)}` : ""}${source.confidence ? ` · ${source.confidence.toLowerCase()} confidence` : ""}`}
                              </p>)}
                            </div>}
                            {!!item.formulaSources?.length && <div className="space-y-1 text-xs">
                              <p className="font-medium">Process references</p>
                              {item.formulaSources.map((source, sourceIndex) => <p key={`${source.url}-${sourceIndex}`}><a href={source.url} target="_blank" rel="noreferrer" className="text-primary underline">{source.name}</a><span className="text-muted-foreground"> — {source.evidence}</span></p>)}
                            </div>}
                            {!!item.assumptions?.length && <p className="text-xs text-warning-text">Assumptions: {item.assumptions.join(" · ")}</p>}
                            {!!item.uncertainties?.length && <p className="text-xs text-warning-text">Needs review: {item.uncertainties.join(" · ")}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                {!!selectedOrder.quoteHistory.length && <div className="rounded-lg border border-border bg-card p-3 dark:bg-[var(--surface-2)]">
                  <p className="text-xs font-medium uppercase text-muted-foreground">Quote history</p>
                  <div className="mt-2 space-y-2">
                    {selectedOrder.quoteHistory.slice().reverse().map((item, index) => <div key={`${item.reviewedAt}-${index}`} className="flex flex-wrap justify-between gap-2 border-t border-border-subtle pt-2 text-xs first:border-0 first:pt-0">
                      <div><p className="font-medium">{item.decision.replaceAll("_", " ")} · {formatAmount(item.amount)}</p>{item.previousAmount !== null && <p className="text-muted-foreground">Previous: {formatAmount(item.previousAmount)}</p>}{item.reason && <p className="text-muted-foreground">{item.reason}</p>}</div>
                      <span className="text-muted-foreground">{formatDate(item.reviewedAt)}</span>
                    </div>)}
                  </div>
                </div>}

                {selectedOrder.quoteWorkflow?.status === "REVISION_REQUESTED" && <div className="rounded-lg border border-warning-border bg-warning-soft p-3 text-sm text-warning-text dark:border-warning/30 dark:bg-warning/10">Customer requested a revision for quotation v{selectedOrder.quoteWorkflow.version}: {selectedOrder.quoteWorkflow.responseNote || "No note provided."}</div>}
                {selectedOrder.quoteWorkflow?.status === "ACCEPTED" && <div className="rounded-lg border border-success-border bg-success-soft p-3 text-sm text-success-text dark:border-success/30 dark:bg-success/10">Customer accepted quotation v{selectedOrder.quoteWorkflow.version}. Continue with the existing order status and payment workflow.</div>}
                {selectedOrder.quoteWorkflow?.status === "REJECTED" && <div className="rounded-lg border border-warning-border bg-warning-soft p-3 text-sm text-warning-text dark:border-warning/30 dark:bg-warning/10">Customer rejected quotation v{selectedOrder.quoteWorkflow.version}: {selectedOrder.quoteWorkflow.responseNote || "No note provided."}</div>}

                {selectedOrder.adjustmentReason && (
                  <div className="rounded-lg border border-warning-border bg-warning-soft p-3 text-sm dark:border-warning/50 dark:bg-warning/20">
                    <span className="font-medium">Adjustment reason: </span>
                    {selectedOrder.adjustmentReason}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <label className="text-sm font-medium">
                      Final price ({selectedOrder.currency ?? "PKR"}) <span className="text-destructive-text">*</span>
                    </label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={overrideAmount}
                      onChange={(event) => setOverrideAmount(event.target.value)}
                      placeholder="For example: 25,000"
                    />
                    <p className="text-xs text-muted-foreground">
                      Commas are accepted.
                    </p>
                  </div>
                  <div className="grid gap-2">
                    <label className="text-sm font-medium">
                      Adjustment reason <span className="text-destructive-text">*</span>
                    </label>
                    <Textarea
                      value={overrideReason}
                      onChange={(event) => setOverrideReason(event.target.value)}
                      placeholder="For example: additional finishing or material cost"
                      className="min-h-20"
                    />
                    <p className="text-xs text-muted-foreground">
                      Required for the price-change record (at least 5 characters).
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isReviewingPrice || quoteBlocked || componentDrafts.length === 0}
                    onClick={handleAdjustComponents}
                  >
                    {isReviewingPrice && <Loader2 className="h-4 w-4 animate-spin" />}
                    Adjust Components and Send Quote
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      isReviewingPrice || quoteBlocked || selectedOrder.estimatedAmount === null
                    }
                    onClick={handleApproveEstimate}
                  >
                    {isReviewingPrice ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                      Approve and Send Quote
                  </Button>
                  <Button
                    type="button"
                    disabled={isReviewingPrice || quoteBlocked}
                    onClick={handleOverrideEstimate}
                  >
                    {isReviewingPrice && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Save and Send Adjusted Quote
                  </Button>
                </div>
                {quoteBlocked && <p className="text-right text-xs text-warning-text">Approve the production requirements above before sending the quotation.</p>}
              </section>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editingOrder)}
        onOpenChange={(open) => !open && setEditingOrder(null)}
      >
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl dark:border-[var(--border)] dark:bg-[var(--surface-3)] dark:text-neutral-100">
          <DialogHeader>
            <DialogTitle>Edit Order</DialogTitle>
            <DialogDescription>
              {editingOrder
                ? `Update #${editingOrder.id.slice(-6).toUpperCase()} for ${
                    editingOrder.customerName
                  }.`
                : "Update order details."}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-primary-border bg-primary-soft px-4 py-3 text-sm text-primary-text dark:border-primary/20 dark:bg-primary/10 dark:text-primary-soft-foreground">
            Changing product, service, quantity, or requirements creates a new
            system estimate and sends the price back for review. Change the
            final amount from Manage Order so the adjustment reason is recorded.
          </div>

          <form onSubmit={handleEditSubmit} className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <label className="text-sm font-medium text-foreground dark:text-neutral-200">
                  Product
                </label>
                <Input
                  value={editDraft.product}
                  onChange={(event) =>
                    setEditDraft((draft) => ({
                      ...draft,
                      product: event.target.value,
                    }))
                  }
                />
              </div>

              <div className="grid gap-2">
                <label className="text-sm font-medium text-foreground dark:text-neutral-200">
                  Service
                </label>
                <Input
                  value={editDraft.service}
                  onChange={(event) =>
                    setEditDraft((draft) => ({
                      ...draft,
                      service: event.target.value,
                    }))
                  }
                />
              </div>

              <div className="grid gap-2">
                <label className="text-sm font-medium text-foreground dark:text-neutral-200">
                  Quantity
                </label>
                <Input
                  value={editDraft.quantity}
                  onChange={(event) =>
                    setEditDraft((draft) => ({
                      ...draft,
                      quantity: event.target.value,
                    }))
                  }
                />
              </div>

              <div className="grid gap-2">
                <label className="text-sm font-medium text-foreground dark:text-neutral-200">
                  Delivery Date
                </label>
                <Input
                  type="date"
                  value={editDraft.deliveryDate}
                  onChange={(event) =>
                    setEditDraft((draft) => ({
                      ...draft,
                      deliveryDate: event.target.value,
                    }))
                  }
                />
              </div>
            </div>

            <div className="grid gap-2">
              <label className="text-sm font-medium text-foreground dark:text-neutral-200">
                Requirements
              </label>
              <Textarea
                value={editDraft.requirements}
                onChange={(event) =>
                  setEditDraft((draft) => ({
                    ...draft,
                    requirements: event.target.value,
                  }))
                }
                className="min-h-28"
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingOrder(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSavingEdit}>
                {isSavingEdit && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
