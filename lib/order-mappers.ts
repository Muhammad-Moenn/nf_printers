import "server-only";

import type { Prisma } from "@prisma/client";

import type {
  DashboardOrder,
  OrderDetail,
  OrderDesign,
} from "@/types/order";

export const dashboardOrderSelect = {
  id: true,
  userId: true,
  product: true,
  service: true,
  quantity: true,
  amount: true,
  status: true,
  orderDate: true,
  deliveryDate: true,
  paperType: true,
  size: true,
  gsm: true,
  colorMode: true,
  sides: true,
  finishingOptions: true,
  requirements: true,
  isReorder: true,
  designs: true,
  createdAt: true,
  updatedAt: true,
  currency: true,
  estimatedAmount: true,
  finalAmount: true,
  priceReviewedById: true,
  pricingStatus: true,
} as const satisfies Prisma.OrderSelect;

/**
 * Adds the pricing JSON needed to derive the estimate range. Only use this for
 * bounded queries (recent orders, paginated lists, single-order details); the
 * reorder list is unbounded and must stay on `dashboardOrderSelect`.
 */
export const dashboardOrderWithPricingSelect = {
  ...dashboardOrderSelect,
  pricingFeatures: true,
} as const satisfies Prisma.OrderSelect;

export const orderDetailSelect = {
  ...dashboardOrderWithPricingSelect,
  payment: { select: { status: true, amount: true } },
} as const satisfies Prisma.OrderSelect;

export const reorderOrderSelect = {
  ...dashboardOrderSelect,
  payment: { select: { status: true, amount: true } },
} as const satisfies Prisma.OrderSelect;

export type DashboardOrderSource = Prisma.OrderGetPayload<{
  select: typeof dashboardOrderSelect;
}>;

export type DashboardOrderWithPricingSource = Prisma.OrderGetPayload<{
  select: typeof dashboardOrderWithPricingSelect;
}>;

export type OrderDetailSource = Prisma.OrderGetPayload<{
  select: typeof orderDetailSelect;
}>;

export type ReorderOrderSource = Prisma.OrderGetPayload<{
  select: typeof reorderOrderSelect;
}>;

function normalizeDesigns(value: Prisma.JsonValue): OrderDesign[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      typeof (item as Record<string, unknown>).url === "string" &&
      typeof (item as Record<string, unknown>).key === "string"
    ) {
      const design = item as { url: string; key: string };
      return [{ url: design.url, key: design.key }];
    }

    return [];
  });
}

export function readEstimateRange(features: Prisma.JsonValue): {
  low: number | null;
  high: number | null;
} {
  if (!features || typeof features !== "object" || Array.isArray(features)) {
    return { low: null, high: null };
  }
  const dynamic = (features as Record<string, unknown>).dynamicPricing;
  if (!dynamic || typeof dynamic !== "object" || Array.isArray(dynamic)) {
    return { low: null, high: null };
  }
  const { lowAmount, highAmount } = dynamic as Record<string, unknown>;
  return {
    low: typeof lowAmount === "number" ? lowAmount : null,
    high: typeof highAmount === "number" ? highAmount : null,
  };
}

export function toDashboardOrder(
  order: DashboardOrderSource | DashboardOrderWithPricingSource,
): DashboardOrder {
  const estimateRange =
    "pricingFeatures" in order
      ? readEstimateRange(order.pricingFeatures)
      : { low: null, high: null };
  return {
    id: order.id,
    userId: order.userId,
    product: order.product,
    service: order.service,
    quantity: order.quantity,
    amount: order.amount,
    status: order.status,
    orderDate: order.orderDate ?? undefined,
    deliveryDate: order.deliveryDate ?? undefined,
    paperType: order.paperType ?? undefined,
    size: order.size ?? undefined,
    gsm: order.gsm ?? undefined,
    colorMode: order.colorMode ?? undefined,
    sides: order.sides ?? undefined,
    finishingOptions: order.finishingOptions,
    requirements: order.requirements ?? undefined,
    isReorder: order.isReorder ?? undefined,
    designs: normalizeDesigns(order.designs),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    estimatedAmount:
      order.estimatedAmount == null ? null : Number(order.estimatedAmount),
    finalAmount: order.finalAmount == null ? null : Number(order.finalAmount),
    estimatedLowAmount: estimateRange.low,
    estimatedHighAmount: estimateRange.high,
    priceConfirmedByAdmin: order.priceReviewedById !== null,
    currency: order.currency,
    pricingStatus: order.pricingStatus,
  };
}

function toOrderDetailWithPayment(
  order: OrderDetailSource | ReorderOrderSource,
): OrderDetail {
  return {
    ...toDashboardOrder(order),
    pricingStatus: order.pricingStatus,
    payment: order.payment
      ? {
          status: order.payment.status,
          amount:
            order.payment.amount == null ? null : Number(order.payment.amount),
        }
      : null,
  };
}

export function toOrderDetail(order: OrderDetailSource): OrderDetail {
  return toOrderDetailWithPayment(order);
}

export function toReorderOrder(order: ReorderOrderSource): OrderDetail {
  return toOrderDetailWithPayment(order);
}
