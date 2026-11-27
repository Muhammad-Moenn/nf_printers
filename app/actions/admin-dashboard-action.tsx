"use server";

import { cache } from "react";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { invalidateOrderCaches } from "@/lib/cache/invalidate";
import {
  ADMIN_TOP_SERVICES_LIMIT,
  CACHE_TTL,
  adminOrderRangeCountsPrefix,
  adminOrdersActionPrefix,
  adminOrdersFilterHash,
  adminOrdersPagePrefix,
  cacheKeys,
} from "@/lib/cache/keys";
import { cacheGet, getOrSet, getOrSetVersioned } from "@/lib/cache/store";
import { sendOrderEmail } from "@/lib/email-notifications";
import { adminQuoteComponentEditSchema, parsePricingBreakdown } from "@/app/schemas/pricing-breakdown";
import { applyQuoteComponentAmounts, applyQuoteComponentEdits, asPricingFeatures, createSentQuote, diffQuoteComponents, formulaApprovalError, mergeAdminQuoteComponentEdits, quoteRequirementApprovalError, quoteTotalFromComponents, readProductionRequirementReview, readQuoteHistory, readQuoteWorkflow, supersedeCurrentQuote } from "@/lib/pricing/quotation-workflow";
import { GetDBUser } from "./user_action";
import { buildAdminStatsCards } from "@/lib/admin-stats-cards";
import { predictPrice } from "@/lib/pricing/pricing-client";
import {
  getCompletedRevenueSummary,
  getCompletedRevenueTotal,
  getCompletedRevenueByMonth,
  getCompletedRevenueByDayOfMonth,
  getCompletedRevenueByWeekIndex,
  getPaidPaymentTotalsByMonth,
  getPaidPaymentTotalsByDayOfMonth,
  getPaidPaymentTotalsByWeekIndex,
  getOrderStatusCountsByMonth,
  getOrderStatusCountsByYear,
  getOrderCountSummary,
  getCompletedOrderAverageValue,
  getTopServiceCounts,
  getExpenseTotal,
} from "@/lib/db-aggregations";
import {
  adminOrdersOverviewPayloadSchema,
  adminDashboardActivityPayloadSchema,
  adminLatestOrdersPayloadSchema,
  adminOrderStatusSchema,
  adminOrdersPagePayloadSchema,
  adminOrdersPageQuerySchema,
  type AdminOrdersPageQuery,
  adminPopularServicesPayloadSchema,
  revenueManagementPayloadSchema,
  revenuePeriodSchema,
  adminRevenueAnalyticsPayloadSchema,
  adminStatsCardsPayloadSchema,
  adminStatsSchema,
  type AdminDashboardActivityPayload,
  type AdminLatestOrdersPayload,
  type AdminOrderStatus,
  type AdminOrdersOverviewPayload,
  type AdminOrdersPagePayload,
  type AdminPopularServicesPayload,
  type AdminRevenueAnalyticsPayload,
  type RevenuePeriod,
  type AdminStats,
} from "@/app/schemas/admin-dashboard-schema";

function parseAmount(amount: string | null | undefined) {
  const value = Number(String(amount ?? "").replace(/[^\d.]/g, ""));
  return Number.isNaN(value) ? 0 : value;
}

async function quoteFormulaApprovalError(breakdown: ReturnType<typeof parsePricingBreakdown>) {
  const formulaIds = [...new Set((breakdown ?? []).flatMap((item) => item.formulaId ? [item.formulaId] : []))];
  if (formulaIds.length === 0) return null;
  const formulas = await prisma.pricingFormula.findMany({
    where: { id: { in: formulaIds } },
    select: { id: true, status: true, expiresAt: true },
  });
  return formulaApprovalError(breakdown, formulas);
}

function toPricingSource(source: "rule_based" | "ml_model") {
  return source === "ml_model" ? ("ML_MODEL" as const) : ("RULE_BASED" as const);
}

function toPricingConfidence(confidence: "low" | "medium" | "high") {
  return confidence.toUpperCase() as "LOW" | "MEDIUM" | "HIGH";
}

const statusesRequiringFinalPrice: AdminOrderStatus[] = [
  "processing",
  "in_progress",
  "completed",
];

async function validatePriceForStatus(
  orderId: string,
  status: AdminOrderStatus
) {
  if (!statusesRequiringFinalPrice.includes(status)) {
    return null;
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { finalAmount: true, pricingStatus: true, pricingFeatures: true },
  });

  if (!order) {
    return "Order not found.";
  }

  if (order.finalAmount === null || order.pricingStatus === "PENDING_REVIEW") {
    return "Approve or adjust the final price before moving this order into production.";
  }

  const quote = readQuoteWorkflow(order.pricingFeatures);
  if (quote && quote.status !== "ACCEPTED") {
    return "The customer must accept the current quotation before this order moves into production.";
  }

  return null;
}

function emptyMonthlyRevenue() {
  return Array.from({ length: 12 }, (_, index) => ({
    month: new Date(0, index).toLocaleString("en", { month: "short" }),
    revenue: 0,
  }));
}

function emptyMonthlyOrderAnalytics() {
  return Array.from({ length: 12 }, (_, index) => ({
    label: new Date(0, index).toLocaleString("en", { month: "short" }),
    total: 0,
    pending: 0,
    processing: 0,
    inProgress: 0,
    completed: 0,
    cancelled: 0,
  }));
}

function normalizeDesigns(designs: unknown) {
  if (!Array.isArray(designs)) {
    return [];
  }

  return designs
    .filter(
      (design): design is { url: string; key: string } =>
        typeof design === "object" &&
        design !== null &&
        typeof (design as { url?: unknown }).url === "string" &&
        typeof (design as { key?: unknown }).key === "string"
    )
    .map((design) => ({
      url: design.url,
      key: design.key,
    }));
}

async function requireAdminUser() {
  const dbUser = await GetDBUser();
  if (!dbUser || dbUser.role !== "ADMIN") {
    return null;
  }

  return dbUser;
}

const getAdminOrderStatusCounts = cache(async () =>
  prisma.order.groupBy({
    by: ["status"],
    _count: { _all: true },
  })
);

async function loadAdminStatsSnapshot(): Promise<AdminStats> {
  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);

  const startOfWeek = new Date(now);
  startOfWeek.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  startOfWeek.setHours(0, 0, 0, 0);

  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const [userGroups, orderGroups, revenueSummary] = await Promise.all([
    prisma.user.groupBy({
      by: ["role"],
      _count: { _all: true },
    }),
    getAdminOrderStatusCounts(),
    getCompletedRevenueSummary({
      today: startOfToday,
      weekStart: startOfWeek,
      monthStart: startOfMonth,
    }),
  ]);

  const userCounts = new Map(
    userGroups.map((group) => [group.role, group._count._all])
  );
  const orderCounts = new Map(
    orderGroups.map((group) => [group.status, group._count._all])
  );
  const totalUsers = Array.from(userCounts.values()).reduce(
    (sum, count) => sum + count,
    0
  );
  const totalOrders = Array.from(orderCounts.values()).reduce(
    (sum, count) => sum + count,
    0
  );
  const totalCustomers = userCounts.get("CUSTOMER") ?? 0;
  const totalEmployees = userCounts.get("EMPLOYEE") ?? 0;
  const pendingOrders = orderCounts.get("pending") ?? 0;
  const processingOrders = orderCounts.get("processing") ?? 0;
  const inProgressOrders = orderCounts.get("in_progress") ?? 0;
  const completedOrders = orderCounts.get("completed") ?? 0;
  const cancelledOrders = orderCounts.get("cancelled") ?? 0;

  const {
    total: totalRevenue,
    today: todayRevenue,
    week: weekRevenue,
    month: monthRevenue,
  } = revenueSummary;

  return adminStatsSchema.parse({
    totalUsers,
    totalCustomers,
    totalEmployees,
    totalOrders,
    pendingOrders,
    processingOrders,
    inProgressOrders,
    completedOrders,
    cancelledOrders,
    totalRevenue,
    todayRevenue,
    weekRevenue,
    monthRevenue,
  });
}

const getAdminStatsSnapshot = cache(async (): Promise<AdminStats> =>
  getOrSet(cacheKeys.admin.stats, CACHE_TTL.adminStats, loadAdminStatsSnapshot)
);

const getCachedCompletedRevenueByMonth = cache(async (year: number) => {
  const entries = await getOrSet<[number, number][]>(
    cacheKeys.admin.dashboardMonthlyRevenue(year),
    CACHE_TTL.adminAnalytics,
    async () => Array.from((await getCompletedRevenueByMonth(year)).entries())
  );

  return new Map(entries);
});

const getCachedOrderStatusCountsByMonth = cache((year: number) =>
  getOrSet(
    cacheKeys.admin.orderStatusByMonth(year),
    CACHE_TTL.adminAnalytics,
    () => getOrderStatusCountsByMonth(year)
  )
);

const getCachedOrderStatusCountsByYear = cache(() =>
  getOrSet(
    cacheKeys.admin.orderStatusByYear,
    CACHE_TTL.adminAnalytics,
    () => getOrderStatusCountsByYear()
  )
);

const getCachedTopServiceCounts = cache(() =>
  getOrSet(
    cacheKeys.admin.topServices(ADMIN_TOP_SERVICES_LIMIT),
    CACHE_TTL.adminAnalytics,
    () => getTopServiceCounts(ADMIN_TOP_SERVICES_LIMIT)
  )
);

const getCachedAverageCompletedOrderValue = cache(() =>
  getOrSet(
    cacheKeys.admin.averageCompletedOrderValue,
    CACHE_TTL.adminAnalytics,
    () => getCompletedOrderAverageValue()
  )
);

async function loadAdminRevenueAnalyticsSnapshot(): Promise<AdminRevenueAnalyticsPayload> {
  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);

  const startOfWeek = new Date(now);
  startOfWeek.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  startOfWeek.setHours(0, 0, 0, 0);

  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const [revenueSummary, monthlyRevenueMap] = await Promise.all([
    getCompletedRevenueSummary({
      today: startOfToday,
      weekStart: startOfWeek,
      monthStart: startOfMonth,
    }),
    getCachedCompletedRevenueByMonth(now.getFullYear()),
  ]);

  const monthlyRevenue = emptyMonthlyRevenue().map((month, index) => ({
    ...month,
    revenue: monthlyRevenueMap.get(index + 1) ?? 0,
  }));

  return adminRevenueAnalyticsPayloadSchema.parse({
    monthlyRevenue,
    totalRevenue: revenueSummary.total,
    todayRevenue: revenueSummary.today,
    weekRevenue: revenueSummary.week,
    monthRevenue: revenueSummary.month,
  });
}

const getAdminRevenueAnalyticsSnapshot = cache(
  async (): Promise<AdminRevenueAnalyticsPayload> =>
    getOrSet(
      cacheKeys.admin.revenueAnalytics,
      CACHE_TTL.adminRevenue,
      loadAdminRevenueAnalyticsSnapshot
    )
);

export async function getAdminStatsCardsAction() {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return null;
  }

  const stats = await getAdminStatsSnapshot();
  return adminStatsCardsPayloadSchema.parse({
    stats,
    cards: buildAdminStatsCards(stats),
  });
}

export async function getAdminRevenueAnalyticsAction() {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return null;
  }

  return getAdminRevenueAnalyticsSnapshot();
}

function revenuePeriodRange(period: RevenuePeriod, now = new Date()) {
  const currentStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const currentEnd = new Date(now);

  if (period === "last-month") {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    const previousStart = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    const previousEnd = new Date(start.getTime() - 1);
    return { start, end, previousStart, previousEnd };
  }

  if (period === "this-year") {
    return {
      start: new Date(now.getFullYear(), 0, 1),
      end: currentEnd,
      previousStart: new Date(now.getFullYear() - 1, 0, 1),
      previousEnd: new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999),
    };
  }

  if (period === "all-time") {
    return { start: new Date(1970, 0, 1), end: currentEnd, previousStart: null, previousEnd: null };
  }

  return {
    start: currentStart,
    end: currentEnd,
    previousStart: new Date(now.getFullYear(), now.getMonth() - 1, 1),
    previousEnd: new Date(currentStart.getTime() - 1),
  };
}

export async function getAdminRevenueManagementData(periodInput: unknown) {
  const dbUser = await requireAdminUser();
  if (!dbUser) return null;

  const parsedPeriod = revenuePeriodSchema.safeParse(periodInput);
  if (!parsedPeriod.success) return null;

  return getOrSet(
    cacheKeys.admin.revenue(parsedPeriod.data),
    CACHE_TTL.adminRevenue,
    () => loadAdminRevenueManagementData(parsedPeriod.data)
  );
}

async function loadAdminRevenueManagementData(period: RevenuePeriod) {
  const now = new Date();
  const { start, end, previousStart, previousEnd } = revenuePeriodRange(period, now);
  const currentYearStart = new Date(now.getFullYear(), 0, 1);
  const currentYearEnd = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);

  const dailyStart =
    period === "last-month"
      ? start
      : new Date(now.getFullYear(), now.getMonth(), 1);
  const dailyEnd =
    period === "last-month"
      ? end
      : new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  const daysInRange = Math.max(
    1,
    Math.floor((dailyEnd.getTime() - dailyStart.getTime()) / 86_400_000) + 1
  );

  const [
    revenue,
    previousRevenue,
    currentPaymentGroups,
    previousPaymentGroups,
    expenses,
    previousExpensesTotal,
    monthlyRevenueMap,
    monthlyPaymentsMap,
    dailyRevenueMap,
    dailyPaymentsMap,
    weeklyRevenueMap,
    weeklyPaymentsMap,
    recentPayments,
    unpaidOrders,
  ] = await Promise.all([
    getCompletedRevenueTotal({ from: start, to: end }),
    previousStart && previousEnd
      ? getCompletedRevenueTotal({ from: previousStart, to: previousEnd })
      : Promise.resolve(0),
    prisma.payment.groupBy({
      by: ["status"],
      where: { createdAt: { gte: start, lte: end } },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    previousStart && previousEnd
      ? prisma.payment.groupBy({
          by: ["status"],
          where: { createdAt: { gte: previousStart, lte: previousEnd } },
          _sum: { amount: true },
        })
      : Promise.resolve([]),
    getExpenseTotal(start, end),
    previousStart && previousEnd
      ? getExpenseTotal(previousStart, previousEnd)
      : Promise.resolve(0),
    getCachedCompletedRevenueByMonth(now.getFullYear()),
    getPaidPaymentTotalsByMonth(now.getFullYear()),
    getCompletedRevenueByDayOfMonth(dailyStart, dailyEnd),
    getPaidPaymentTotalsByDayOfMonth(dailyStart, dailyEnd),
    getCompletedRevenueByWeekIndex(currentYearStart, currentYearEnd),
    getPaidPaymentTotalsByWeekIndex(currentYearStart, currentYearEnd),
    prisma.payment.findMany({
      where: { createdAt: { gte: start, lte: end } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        amount: true,
        method: true,
        status: true,
        createdAt: true,
        order: {
          select: {
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    }),
    prisma.order.findMany({
      where: { payment: { is: { status: "unpaid" } } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        amount: true,
        finalAmount: true,
        deliveryDate: true,
        payment: { select: { amount: true, status: true } },
        user: { select: { firstName: true, lastName: true, email: true } },
      },
    }),
  ]);

  const groupFor = (groups: { status: string; _count?: { _all: number }; _sum: { amount: number | null } }[], status: string) =>
    groups.find((group) => group.status === status);
  const currentPaid = groupFor(currentPaymentGroups, "paid");
  const currentUnpaid = groupFor(currentPaymentGroups, "unpaid");
  const previousPaid = groupFor(previousPaymentGroups, "paid");
  const previousUnpaid = groupFor(previousPaymentGroups, "unpaid");

  const refundedAmount = groupFor(currentPaymentGroups, "refunded")?._sum.amount ?? 0;
  const previousRefundedAmount =
    groupFor(previousPaymentGroups, "refunded")?._sum.amount ?? 0;
  const netProfit = revenue - refundedAmount - expenses;
  const previousNetProfit =
    previousRevenue - previousRefundedAmount - previousExpensesTotal;

  const monthlyAnalytics = emptyMonthlyRevenue().map((month, index) => ({
    month: month.month,
    revenue: monthlyRevenueMap.get(index + 1) ?? 0,
    paymentsReceived: monthlyPaymentsMap.get(index + 1) ?? 0,
  }));
  const dailyAnalytics = Array.from({ length: daysInRange }, (_, index) => {
    const date = new Date(dailyStart);
    date.setDate(dailyStart.getDate() + index);
    const day = date.getDate();
    return {
      label: String(day).padStart(2, "0"),
      revenue: dailyRevenueMap.get(day) ?? 0,
      paymentsReceived: dailyPaymentsMap.get(day) ?? 0,
    };
  });
  const weeklyAnalytics = Array.from({ length: 52 }, (_, index) => ({
    label: `W${index + 1}`,
    revenue: weeklyRevenueMap.get(index) ?? 0,
    paymentsReceived: weeklyPaymentsMap.get(index) ?? 0,
  }));

  const paymentStatusNames: Record<string, { name: string; color: string }> = {
    paid: { name: "Paid", color: "var(--success)" },
    unpaid: { name: "Unpaid", color: "var(--primary)" },
    refunded: { name: "Refunded", color: "var(--destructive)" },
  };

  return revenueManagementPayloadSchema.parse({
    period,
    totals: {
      revenue,
      paymentsReceived: currentPaid?._sum.amount ?? 0,
      outstandingBalance: currentUnpaid?._sum.amount ?? 0,
      pendingPaymentCount: currentUnpaid?._count?._all ?? 0,
      pendingPaymentAmount: currentUnpaid?._sum.amount ?? 0,
      refundedAmount,
      expenses,
      netProfit,
      previousRevenue,
      previousPaymentsReceived: previousPaid?._sum.amount ?? 0,
      previousOutstandingBalance: previousUnpaid?._sum.amount ?? 0,
      previousPendingPaymentAmount: previousUnpaid?._sum.amount ?? 0,
      previousExpenses: previousExpensesTotal,
      previousNetProfit,
    },
    dailyAnalytics,
    weeklyAnalytics,
    monthlyAnalytics,
    paymentStatuses: currentPaymentGroups.map((group) => ({
      name: paymentStatusNames[group.status]?.name ?? group.status,
      count: group._count._all,
      amount: group._sum.amount ?? 0,
      color: paymentStatusNames[group.status]?.color ?? "var(--neutral-500)",
    })),
    outstandingPayments: unpaidOrders.map((order) => {
      const customer = [order.user.firstName, order.user.lastName].filter(Boolean).join(" ") || order.user.email;
      const orderAmount = order.finalAmount?.toNumber() ?? parseAmount(order.amount);
      const amountPaid = 0;
      return {
        id: order.id,
        customer,
        orderAmount,
        amountPaid,
        outstanding: order.payment?.amount ?? Math.max(orderAmount - amountPaid, 0),
        dueDate: order.deliveryDate?.toISOString() ?? null,
        status: order.payment?.status ?? "unpaid",
      };
    }),
    recentTransactions: recentPayments.map((payment) => ({
      id: payment.id,
      customer:
        [payment.order.user.firstName, payment.order.user.lastName].filter(Boolean).join(" ") ||
        payment.order.user.email,
      amount: payment.amount,
      method: payment.method || "Not specified",
      status: payment.status,
      date: payment.createdAt.toISOString(),
    })),
  });
}

async function loadAdminOrdersOverviewSnapshot(): Promise<AdminOrdersOverviewPayload> {
  const statusGroups = await getAdminOrderStatusCounts();

  const counts = new Map(
    statusGroups.map((group) => [group.status, group._count._all])
  );

  const data = [
    {
      name: "Completed",
      value: counts.get("completed") ?? 0,
      color: "var(--success)",
    },
    {
      name: "In Progress",
      value: counts.get("in_progress") ?? 0,
      color: "var(--info)",
    },
    {
      name: "Processing",
      value: counts.get("processing") ?? 0,
      color: "var(--violet)",
    },
    {
      name: "Pending",
      value: counts.get("pending") ?? 0,
      color: "var(--warning)",
    },
    {
      name: "Cancelled",
      value: counts.get("cancelled") ?? 0,
      color: "var(--destructive)",
    },
  ];

  return adminOrdersOverviewPayloadSchema.parse({
    data,
    totalOrders: data.reduce((sum, item) => sum + item.value, 0),
  });
}

const getAdminOrdersOverviewSnapshot = cache(
  async (): Promise<AdminOrdersOverviewPayload> =>
    getOrSet(
      cacheKeys.admin.ordersOverview,
      CACHE_TTL.adminStats,
      loadAdminOrdersOverviewSnapshot
    )
);

export async function getAdminOrdersOverviewAction() {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return null;
  }

  return getAdminOrdersOverviewSnapshot();
}

/**
 * `admin.activity` already embeds both values, so it is the single cached
 * resource. Wrapping the loaders in their own `getOrSet` calls added several
 * sequential Redis round trips on a miss without any reader that needs the
 * intermediate keys.
 */
async function loadAdminDashboardActivitySnapshot(): Promise<AdminDashboardActivityPayload> {
  const [popularServices, latestOrdersPayload] = await Promise.all([
    getTopServiceCounts(ADMIN_TOP_SERVICES_LIMIT),
    loadAdminLatestOrdersSnapshot(),
  ]);

  return adminDashboardActivityPayloadSchema.parse({
    popularServices,
    latestOrders: latestOrdersPayload.latestOrders,
  });
}

const getAdminDashboardActivitySnapshot = cache(
  async (): Promise<AdminDashboardActivityPayload> =>
    getOrSet(
      cacheKeys.admin.activity,
      CACHE_TTL.adminActivity,
      loadAdminDashboardActivitySnapshot
    )
);

async function getAdminPopularServicesSnapshot(): Promise<AdminPopularServicesPayload> {
  const popularServices = await getCachedTopServiceCounts();

  return adminPopularServicesPayloadSchema.parse({
    popularServices,
  });
}

async function loadAdminLatestOrdersSnapshot(): Promise<AdminLatestOrdersPayload> {
  const latestOrders = await prisma.order.findMany({
    orderBy: { createdAt: "desc" },
    take: 5,
    include: {
      user: {
        select: {
          email: true,
          firstName: true,
          lastName: true,
        },
      },
    },
  });

  return adminLatestOrdersPayloadSchema.parse({
    latestOrders: latestOrders.map((order) => ({
      ...order,
      designs: normalizeDesigns(order.designs),
      estimatedAmount:
        order.estimatedAmount === null ? null : Number(order.estimatedAmount),
      finalAmount:
        order.finalAmount === null ? null : Number(order.finalAmount),
      customerName:
        [order.user.firstName, order.user.lastName].filter(Boolean).join(" ") ||
        order.user.email,
      customerEmail: order.user.email,
    })),
  });
}

const getAdminLatestOrdersSnapshot = cache(
  async (): Promise<AdminLatestOrdersPayload> =>
    getOrSet(
      cacheKeys.admin.latestOrders,
      CACHE_TTL.adminActivity,
      loadAdminLatestOrdersSnapshot
    )
);

export async function getAdminDashboardActivityAction() {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return null;
  }

  return getAdminDashboardActivitySnapshot();
}

export async function getAdminPopularServicesAction() {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return null;
  }

  return getAdminPopularServicesSnapshot();
}

export async function getAdminLatestOrdersAction() {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return null;
  }

  return getAdminLatestOrdersSnapshot();
}

const adminOrderUserInclude = {
  user: {
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
    },
  },
} satisfies Prisma.OrderInclude;

type AdminOrderWithUser = Prisma.OrderGetPayload<{
  include: typeof adminOrderUserInclude;
}>;

function adminOrderActionPriority(order: {
  status: AdminOrderStatus;
  deliveryDate: string | Date | null;
}) {
  if (order.status === "pending") {
    return 0;
  }

  if (
    order.deliveryDate &&
    order.status !== "completed" &&
    order.status !== "cancelled" &&
    new Date(order.deliveryDate).getTime() < Date.now()
  ) {
    return 1;
  }

  if (order.status === "processing") {
    return 2;
  }

  return 3;
}

function formatAdminOrder(order: AdminOrderWithUser) {
  const customerName =
    [order.user.firstName, order.user.lastName].filter(Boolean).join(" ") ||
    order.user.email;
  const quoteWorkflow = readQuoteWorkflow(order.pricingFeatures);

  return {
    id: order.id,
    userId: order.userId,
    customer: {
      id: order.user.id,
      name: customerName,
      email: order.user.email,
    },
    customerName,
    customerEmail: order.user.email,
    product: order.product,
    service: order.service,
    quantity: order.quantity,
    amount: order.amount,
    currency: order.currency,
    quantityValue: order.quantityValue,
    estimatedAmount:
      order.estimatedAmount === null ? null : Number(order.estimatedAmount),
    finalAmount:
      order.finalAmount === null ? null : Number(order.finalAmount),
    pricingSource: order.pricingSource,
    pricingConfidence: order.pricingConfidence,
    pricingStatus: order.pricingStatus,
    pricingBreakdown: parsePricingBreakdown(
      quoteWorkflow && quoteWorkflow.status !== "SUPERSEDED"
        ? quoteWorkflow.breakdown
        : order.pricingBreakdown,
    ),
    quoteHistory: readQuoteHistory(order.pricingFeatures),
    quoteWorkflow,
    productionRequirementReview: readProductionRequirementReview(order.pricingFeatures),
    requiresProductionReview: Boolean(
      order.pricingFeatures && typeof order.pricingFeatures === "object" && !Array.isArray(order.pricingFeatures) &&
      (order.pricingFeatures as Record<string, unknown>).dynamicPricing &&
      typeof (order.pricingFeatures as Record<string, unknown>).dynamicPricing === "object",
    ),
    adminAdjusted: order.adminAdjusted,
    adjustmentReason: order.adjustmentReason,
    priceEstimatedAt: order.priceEstimatedAt?.toISOString() ?? null,
    priceReviewedAt: order.priceReviewedAt?.toISOString() ?? null,
    status: order.status,
    orderDate: order.orderDate?.toISOString() ?? null,
    deliveryDate: order.deliveryDate?.toISOString() ?? null,
    paperType: order.paperType,
    paperBrand: order.paperBrand,
    size: order.size,
    customWidth: order.customWidth,
    customHeight: order.customHeight,
    sizeUnit: order.sizeUnit,
    gsm: order.gsm,
    colorMode: order.colorMode,
    colorCount: order.colorCount,
    sides: order.sides,
    pageCount: order.pageCount,
    quantityUnit: order.quantityUnit,
    country: order.country,
    city: order.city,
    finishingOptions: order.finishingOptions,
    requirements: order.requirements,
    isReorder: order.isReorder ?? false,
    designs: normalizeDesigns(order.designs),
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

type OrderRangeCountParams = {
  now: Date;
  today: Date;
  weekStart: Date;
  monthStart: Date;
};

// The action list does not depend on the active filters or page, so cache the
// formatted response under the same version counter as the paginated entries.
const getCachedOrdersNeedingAction = cache(() =>
  getOrSetVersioned(
    cacheKeys.admin.ordersVersion,
    adminOrdersActionPrefix,
    "top-6",
    CACHE_TTL.adminOrdersPage,
    async () => {
      const rows = await prisma.order.findMany({
        where: { status: { in: ["pending", "processing", "in_progress"] } },
        orderBy: [{ status: "asc" }, { deliveryDate: "asc" }],
        take: 12,
        include: adminOrderUserInclude,
      });

      return rows
        .map(formatAdminOrder)
        .sort(
          (left, right) =>
            adminOrderActionPriority(left) - adminOrderActionPriority(right)
        )
        .slice(0, 6);
    }
  )
);

// Filter-independent counts share a short-lived versioned entry. The boundary
// signature keeps day/week/month rollovers from reusing yesterday's numbers.
const getCachedOrderCountsInRanges = ({
  now,
  today,
  weekStart,
  monthStart,
}: OrderRangeCountParams) =>
  getOrSetVersioned(
    cacheKeys.admin.ordersVersion,
    adminOrderRangeCountsPrefix,
    `${today.toISOString()}|${weekStart.toISOString()}|${monthStart.toISOString()}`,
    CACHE_TTL.adminOrdersPage,
    () => getOrderCountSummary({ now, today, weekStart, monthStart })
  );

function adminOrderSort(
  sortKey: string,
  direction: "asc" | "desc"
): Prisma.OrderOrderByWithRelationInput {
  switch (sortKey) {
    case "id":
      return { id: direction };
    case "orderDate":
      return { orderDate: { sort: direction, nulls: "last" } };
    case "product":
      return { product: direction };
    case "status":
      return { status: direction };
    case "customerName":
      return { user: { firstName: direction } };
    case "amount":
      return { amount: direction };
    default:
      return { createdAt: direction };
  }
}

export async function getAdminOrdersPageData(
  input?: unknown
): Promise<AdminOrdersPagePayload | null> {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return null;
  }

  const parsedQuery = adminOrdersPageSchemaParse(input);
  const query = parsedQuery;

  // Order writes bump this counter, retiring every cached page plus the
  // filter-independent action list and date-range counts at once. The counter
  // and the entry are read in one round trip on a hit.
  return getOrSetVersioned(
    cacheKeys.admin.ordersVersion,
    adminOrdersPagePrefix,
    adminOrdersFilterHash(query),
    CACHE_TTL.adminOrdersPage,
    () => loadAdminOrdersPage(query)
  );
}

export async function getAdminOrderRequirementReviewAction(orderId: string) {
  const dbUser = await requireAdminUser();
  if (!dbUser) return { success: false as const, error: "Unauthorized admin request." };
  const parsedId = z.string().trim().min(1).max(120).safeParse(orderId);
  if (!parsedId.success) return { success: false as const, error: "Invalid order id." };

  try {
    const order = await prisma.order.findUnique({
      where: { id: parsedId.data },
      select: {
        pricingFeatures: true,
        pricingCalculationAudits: {
          orderBy: { createdAt: "desc" },
          take: 50,
          select: {
            id: true, analysisId: true, formulaId: true, formulaKey: true,
            formulaVersion: true, componentKey: true, status: true, amount: true,
            currency: true, inputs: true, rates: true, unresolved: true, createdAt: true,
            formula: {
              select: {
                formulaKey: true, componentKey: true, componentLabel: true,
                version: true, status: true, calculationMethod: true, formula: true,
                inputSchema: true, rateRequirements: true, assumptions: true,
                applicability: true, sources: true,
              },
            },
          },
        },
        orderDraft: {
          select: {
            initialSnapshot: true,
            currentSnapshot: true,
            fieldChangeHistory: true,
            analyses: {
              orderBy: { updatedAt: "desc" },
              take: 1,
              select: {
                originalSubmission: true,
                currentSubmission: true,
                analysisResult: true,
                clarificationRound: true,
                status: true,
                updatedAt: true,
                marketRates: {
                  orderBy: { researchedAt: "desc" },
                  take: 100,
                  select: {
                    id: true, sourceName: true, sourceUrl: true, category: true,
                    item: true, country: true, city: true, amount: true, currency: true,
                    sourceUnit: true, normalizedAmount: true, normalizedUnit: true,
                    verificationStatus: true, confidence: true, researchedAt: true,
                    expiresAt: true,
                  },
                },
                marketResearchRuns: {
                  orderBy: { searchedAt: "desc" },
                  take: 10,
                  select: {
                    id: true, country: true, city: true, searchedCategories: true,
                    missingCategories: true, foundRateCount: true, searchedAt: true,
                  },
                },
                pricingFormulas: {
                  orderBy: { createdAt: "desc" },
                  take: 50,
                  select: {
                    id: true, formulaKey: true, componentKey: true, componentLabel: true,
                    version: true, status: true, calculationMethod: true, inputSchema: true,
                    rateRequirements: true, assumptions: true, applicability: true,
                    sources: true, createdAt: true, validatedAt: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!order) return { success: false as const, error: "Order not found." };
    const analysis = order.orderDraft?.analyses[0] ?? null;
    return {
      success: true as const,
      originalDraft: order.orderDraft?.initialSnapshot ?? null,
      currentDraft: order.orderDraft?.currentSnapshot ?? null,
      fieldChangeHistory: order.orderDraft?.fieldChangeHistory ?? null,
      productionRequirementReview: readProductionRequirementReview(order.pricingFeatures),
      productionRequirementReviewHistory: (() => {
        const features = asPricingFeatures(order.pricingFeatures);
        return Array.isArray(features.productionRequirementReviewHistory)
          ? features.productionRequirementReviewHistory
          : [];
      })(),
      calculationAudits: order.pricingCalculationAudits.map((audit) => ({
        ...audit,
        amount: audit.amount === null ? null : Number(audit.amount),
        createdAt: audit.createdAt.toISOString(),
      })),
      analysis: analysis ? {
        originalSubmission: analysis.originalSubmission,
        currentSubmission: analysis.currentSubmission,
        result: analysis.analysisResult,
        clarificationRound: analysis.clarificationRound,
        status: analysis.status,
        updatedAt: analysis.updatedAt.toISOString(),
        marketRates: analysis.marketRates.map((rate) => ({
          ...rate,
          amount: Number(rate.amount),
          normalizedAmount: rate.normalizedAmount === null ? null : Number(rate.normalizedAmount),
          researchedAt: rate.researchedAt.toISOString(),
          expiresAt: rate.expiresAt?.toISOString() ?? null,
        })),
        marketResearchRuns: analysis.marketResearchRuns.map((run) => ({
          ...run,
          searchedAt: run.searchedAt.toISOString(),
        })),
        formulas: analysis.pricingFormulas.map((formula) => ({
          ...formula,
          createdAt: formula.createdAt.toISOString(),
          validatedAt: formula.validatedAt?.toISOString() ?? null,
        })),
      } : null,
    };
  } catch (error) {
    console.error("Failed to load order requirement history.", {
      userId: dbUser.id,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return { success: false as const, error: "Unable to load requirement history." };
  }
}

function adminOrdersPageSchemaParse(input: unknown): AdminOrdersPageQuery {
  const parsedQuery = adminOrdersPageQuerySchema.safeParse(input ?? {});
  return parsedQuery.success
    ? parsedQuery.data
    : adminOrdersPageQuerySchema.parse({});
}

async function loadAdminOrdersPage(
  query: AdminOrdersPageQuery
): Promise<AdminOrdersPagePayload> {
  const { pageSize, status, search, sortKey, sortDirection } = query;

  const where: Prisma.OrderWhereInput = {
    ...(status === "all" ? {} : { status }),
    ...(search
      ? {
          OR: [
            { id: { contains: search, mode: "insensitive" } },
            { product: { contains: search, mode: "insensitive" } },
            { service: { contains: search, mode: "insensitive" } },
            {
              user: {
                is: {
                  OR: [
                    { firstName: { contains: search, mode: "insensitive" } },
                    { lastName: { contains: search, mode: "insensitive" } },
                    { email: { contains: search, mode: "insensitive" } },
                  ],
                },
              },
            },
          ],
        }
      : {}),
  };

  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);

  const startOfWeek = new Date(now);
  startOfWeek.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  startOfWeek.setHours(0, 0, 0, 0);

  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const currentYear = now.getFullYear();

  const [
    total,
    stats,
    ordersNeedingAction,
    monthlyCountRows,
    yearlyCountRows,
    topServices,
    averageCompletedOrderValue,
    orderCounts,
    requestedPageOrders,
  ] = await Promise.all([
    prisma.order.count({ where }),
    getAdminStatsSnapshot(),
    getCachedOrdersNeedingAction(),
    getCachedOrderStatusCountsByMonth(currentYear),
    getCachedOrderStatusCountsByYear(),
    getCachedTopServiceCounts(),
    getCachedAverageCompletedOrderValue(),
    getCachedOrderCountsInRanges({
      now,
      today: startOfToday,
      weekStart: startOfWeek,
      monthStart: startOfMonth,
    }),
    // The row query only needs the requested page, so run it alongside the
    // count instead of after it (a second DB round trip on every load).
    prisma.order.findMany({
      where,
      orderBy: adminOrderSort(sortKey, sortDirection),
      skip: (query.page - 1) * pageSize,
      take: pageSize,
      include: adminOrderUserInclude,
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(query.page, totalPages);
  // Re-query only when the requested page is past the end of a shrunken
  // result set; the common path returns the rows fetched above.
  const orders =
    page === query.page
      ? requestedPageOrders
      : await prisma.order.findMany({
          where,
          orderBy: adminOrderSort(sortKey, sortDirection),
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: adminOrderUserInclude,
        });

  const formattedOrders = orders.map(formatAdminOrder);

  const monthlyCountMap = new Map(
    monthlyCountRows.map((row) => [row.month, row])
  );
  const monthlyOrders = emptyMonthlyOrderAnalytics().map((month, index) => {
    const row = monthlyCountMap.get(index + 1);
    if (!row) {
      return month;
    }

    return {
      ...month,
      total: row.total,
      pending: row.pending,
      processing: row.processing,
      inProgress: row.inProgress,
      completed: row.completed,
      cancelled: row.cancelled,
    };
  });

  const yearlyOrders = yearlyCountRows.map((row) => ({
    year: String(row.year),
    total: row.total,
    pending: row.pending,
    active: row.active,
    completed: row.completed,
    cancelled: row.cancelled,
    revenue: row.revenue,
  }));

  return adminOrdersPagePayloadSchema.parse({
    orders: formattedOrders,
    ordersNeedingAction,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
    },
    stats,
    analytics: {
      monthlyOrders,
      yearlyOrders,
      topServices,
      averageCompletedOrderValue,
      ordersToday: orderCounts.today,
      ordersThisWeek: orderCounts.week,
      ordersThisMonth: orderCounts.month,
    },
  });
}

export async function updateAdminOrderStatusAction({
  orderId,
  status,
}: {
  orderId: string;
  status: AdminOrderStatus;
}) {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return {
      success: false,
      error: "Unauthorized admin request.",
    };
  }

  const parsedOrderId = z.string().trim().min(1).safeParse(orderId);
  if (!parsedOrderId.success) {
    return {
      success: false,
      error: "Invalid order id.",
    };
  }

  const parsedStatus = adminOrderStatusSchema.safeParse(status);
  if (!parsedStatus.success) {
    return {
      success: false,
      error: "Invalid order status.",
    };
  }

  const targetOrderId = parsedOrderId.data;

  const pricingError = await validatePriceForStatus(
    targetOrderId,
    parsedStatus.data
  );
  if (pricingError) {
    return { success: false, error: pricingError };
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: targetOrderId },
      select: {
        status: true,
        userId: true,
        user: { select: { email: true, emailNotifications: true } },
      },
    });
    if (!order) return { success: false, error: "Order not found." };

    await prisma.order.update({
      where: { id: targetOrderId },
      data: { status: parsedStatus.data },
    });
    await invalidateOrderCaches(order.userId, {
      // Revenue only moves when the order enters or leaves "completed".
      revenue:
        order.status === "completed" ||
        parsedStatus.data === "completed",
      // Per-service order counts are independent of status.
      services: false,
    });

    if (order.status !== parsedStatus.data) {
      await sendOrderEmail({
        enabled: order.user.emailNotifications,
        to: order.user.email,
        subject: "Your NF Printers order was updated",
        message: `The status of your order has changed to ${parsedStatus.data.replaceAll("_", " ")}. Sign in to your account to view your order details.`,
      });
    }

    return { success: true };
  } catch (error) {
    console.error("updateAdminOrderStatusAction error:", error);
    return {
      success: false,
      error: "Failed to update order status.",
    };
  }
}

const pricingOverrideSchema = z.object({
  orderId: z.string().min(1),
  finalAmount: z.preprocess(
    (value) =>
      typeof value === "string"
        ? Number(value.replace(/[\s,]/g, ""))
        : value,
    z.number().positive().finite()
  ),
  reason: z.string().trim().min(5).max(500),
});

function appendQuoteHistory(
  current: Prisma.JsonValue | null,
  event: {
    decision: "APPROVED" | "OVERRIDDEN" | "ESTIMATE_UPDATED";
    amount: number;
    previousAmount: number | null;
    reason: string | null;
    reviewedAt: Date;
    reviewerId: string | null;
  },
  replacement?: unknown,
): Prisma.InputJsonValue {
  const features = asPricingFeatures(current);
  const nextFeatures = replacement && typeof replacement === "object" && !Array.isArray(replacement)
    ? { ...features, ...replacement as Record<string, unknown> }
    : features;
  const merged = event.decision === "ESTIMATE_UPDATED"
    ? supersedeCurrentQuote(nextFeatures)
    : nextFeatures;
  const existing = readQuoteHistory(features);
  return JSON.parse(JSON.stringify({
    ...merged,
    quoteHistory: [...existing, { ...event, reviewedAt: event.reviewedAt.toISOString() }],
  })) as Prisma.InputJsonValue;
}

function sentQuoteFeatures(input: {
  current: Prisma.JsonValue | null;
  decision: "APPROVED" | "OVERRIDDEN" | "COMPONENT_ADJUSTED";
  amount: number;
  previousAmount: number | null;
  reason: string | null;
  reviewerId: string;
  reviewedAt: Date;
  breakdown: ReturnType<typeof parsePricingBreakdown>;
  originalEstimate: number | null;
  originalBreakdown: ReturnType<typeof parsePricingBreakdown>;
  componentAdjustments?: Array<{
    componentKey: string | null;
    componentLabel: string;
    previousAmount: number | null;
    amount: number;
    reason: string;
  }>;
  componentEdits?: import("@/lib/pricing/quotation-workflow").QuoteHistoryEntry["componentEdits"];
}): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(createSentQuote({
    currentFeatures: input.current,
    decision: input.decision,
    amount: input.amount,
    previousAmount: input.previousAmount,
    reason: input.reason,
    reviewerId: input.reviewerId,
    reviewedAt: input.reviewedAt,
    breakdown: input.breakdown,
    originalEstimate: input.originalEstimate,
    originalBreakdown: input.originalBreakdown,
    componentAdjustments: input.componentAdjustments,
    componentEdits: input.componentEdits,
  }))) as Prisma.InputJsonValue;
}

const productionRequirementReviewActionSchema = z.object({
  orderId: z.string().trim().min(1).max(120),
  expectedUpdatedAt: z.string().datetime(),
  decision: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().trim().min(5).max(500),
  components: z.array(adminQuoteComponentEditSchema).max(20).optional(),
}).strict();

export async function reviewOrderProductionRequirementsAction(input: unknown) {
  const dbUser = await requireAdminUser();
  if (!dbUser) return { success: false as const, error: "Unauthorized admin request." };
  const parsed = productionRequirementReviewActionSchema.safeParse(input);
  if (!parsed.success) return { success: false as const, error: "Choose a decision and enter a review note of at least 5 characters." };
  try {
    const order = await prisma.order.findUnique({
      where: { id: parsed.data.orderId },
      select: {
        id: true, userId: true, updatedAt: true, currency: true, pricingFeatures: true, pricingBreakdown: true,
        product: true, service: true, quantity: true, paperType: true, paperBrand: true, size: true,
        customWidth: true, customHeight: true, sizeUnit: true, gsm: true, colorMode: true,
        colorCount: true, sides: true, pageCount: true, quantityUnit: true, country: true, city: true,
        finishingOptions: true, requirements: true,
        user: { select: { email: true, emailNotifications: true } },
      },
    });
    if (!order) return { success: false as const, error: "Order not found." };
    if (order.updatedAt.toISOString() !== parsed.data.expectedUpdatedAt) return { success: false as const, error: "This order changed while you were reviewing it. Reload and try again." };
    const existingFeatures = asPricingFeatures(order.pricingFeatures);
    const currentQuote = readQuoteWorkflow(order.pricingFeatures);
    if (parsed.data.decision === "REJECTED" && currentQuote?.status === "ACCEPTED") {
      return { success: false as const, error: "An accepted quotation cannot have its requirements rejected. Request a revision first." };
    }
    const originalComponents = parsePricingBreakdown(order.pricingBreakdown) ?? [];
    const proposedReviewedComponents = parsed.data.components === undefined
      ? originalComponents
      : mergeAdminQuoteComponentEdits(originalComponents, parsed.data.components);
    if (parsed.data.components !== undefined && !proposedReviewedComponents) {
      return { success: false as const, error: "Corrected production components are invalid." };
    }
    if (order.currency && proposedReviewedComponents?.some((component) => component.currency && component.currency !== order.currency)) {
      return { success: false as const, error: "Production component currencies must match the order currency." };
    }
    const componentSnapshot = proposedReviewedComponents?.map((component) => ({
      ...component,
      currency: component.currency ?? order.currency ?? "PKR",
    })) ?? null;
    const reviewedAt = new Date();
    const review = {
      decision: parsed.data.decision,
      reviewerId: dbUser.id,
      reviewedAt: reviewedAt.toISOString(),
      reason: parsed.data.reason,
      componentEdits: diffQuoteComponents(originalComponents, componentSnapshot ?? []),
      requirementsSnapshot: {
        product: order.product, service: order.service, quantity: order.quantity,
        paperType: order.paperType, paperBrand: order.paperBrand, size: order.size,
        customWidth: order.customWidth, customHeight: order.customHeight, sizeUnit: order.sizeUnit,
        gsm: order.gsm, colorMode: order.colorMode, colorCount: order.colorCount, sides: order.sides,
        pageCount: order.pageCount, quantityUnit: order.quantityUnit, country: order.country, city: order.city,
        finishingOptions: order.finishingOptions, requirements: order.requirements,
        pricingBreakdown: parsed.data.decision === "APPROVED" ? componentSnapshot : order.pricingBreakdown,
      },
    };
    const priorReviews = Array.isArray(existingFeatures.productionRequirementReviewHistory)
      ? existingFeatures.productionRequirementReviewHistory
      : [];
    const features = JSON.parse(JSON.stringify({
      ...existingFeatures,
      productionRequirementReview: review,
      productionRequirementReviewHistory: [...priorReviews, review],
      ...(parsed.data.decision === "REJECTED" ? supersedeCurrentQuote(existingFeatures) : {}),
    })) as Prisma.InputJsonValue;
    const changed = await prisma.order.updateMany({
      where: { id: order.id, updatedAt: order.updatedAt },
      data: {
        pricingFeatures: features,
        ...(parsed.data.decision === "APPROVED" && parsed.data.components !== undefined
          ? { pricingBreakdown: componentSnapshot as unknown as Prisma.InputJsonValue }
          : {}),
        ...(parsed.data.decision === "REJECTED" ? { finalAmount: null, pricingStatus: "PENDING_REVIEW" as const } : {}),
      },
    });
    if (changed.count !== 1) return { success: false as const, error: "This order changed while you were saving. Reload and try again." };
    await invalidateOrderCaches(order.userId, { revenue: false, services: false });
    if (parsed.data.decision === "REJECTED") {
      try {
        await sendOrderEmail({
          enabled: order.user.emailNotifications,
          to: order.user.email,
          subject: "We need to confirm details for your NF Printers order",
          message: `Our production team reviewed the requirements for order #${order.id.slice(-6).toUpperCase()} and needs an update before preparing a quotation. ${parsed.data.reason} Sign in to your customer dashboard or reply through order messages to discuss the changes.`,
        });
      } catch (emailError) {
        console.error("Production review rejection email failed:", emailError instanceof Error ? emailError.name : "UnknownError");
      }
    }
    return { success: true as const, review };
  } catch (error) {
    console.error("reviewOrderProductionRequirementsAction failed:", error instanceof Error ? error.name : "UnknownError");
    return { success: false as const, error: "Could not save the production requirement review." };
  }
}

function quoteReadyEmail(orderId: string, amount: number, reason?: string | null, currency = "PKR") {
  let formattedAmount = `${currency} ${amount.toLocaleString("en-PK")}`;
  try { formattedAmount = new Intl.NumberFormat("en", { style: "currency", currency }).format(amount); } catch { /* retain the explicit currency code */ }
  return `The final quotation for order #${orderId.slice(-6).toUpperCase()} is ${formattedAmount}.${reason ? ` Note from our team: ${reason}` : ""} Sign in to your customer dashboard to review the quote and itemized details.`;
}

function validateDynamicQuoteBreakdown(featuresValue: unknown, breakdownValue: unknown, finalAmount: number, expectedCurrency?: string | null) {
  const features = asPricingFeatures(featuresValue);
  const dynamicPricing = features.dynamicPricing;
  if (!dynamicPricing || typeof dynamicPricing !== "object" || Array.isArray(dynamicPricing)) return null;
  const breakdown = parsePricingBreakdown(breakdownValue);
  if (!breakdown?.length || breakdown.some((item) => item.amount === null)) {
    return "Complete every itemized component before sending this AI-based quotation.";
  }
  if (expectedCurrency && breakdown.some((item) => item.currency && item.currency !== expectedCurrency)) {
    return "Quote components must use the order's currency. Correct the component currencies before sending.";
  }
  if (breakdown.some((item) => item.currency && item.marketRateSources?.some((rate) => rate.currency !== item.currency))) {
    return "Each rate source must use the same currency as its quoted component. Correct the rate snapshots before sending.";
  }
  const total = quoteTotalFromComponents(breakdown.map((item) => item.amount as number));
  if (total === null || Math.abs(total - finalAmount) > 0.01) {
    return "The final quotation must equal the sum of its itemized components. Adjust the components and send the quote again.";
  }
  return null;
}

export async function approveEstimatedPriceAction(orderId: string) {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return { success: false, error: "Unauthorized admin request." };
  }

  const parsedOrderId = z.string().trim().min(1).safeParse(orderId);
  if (!parsedOrderId.success) {
    return { success: false, error: "Invalid order id." };
  }

  const order = await prisma.order.findUnique({
    where: { id: parsedOrderId.data },
    select: {
      estimatedAmount: true,
      finalAmount: true,
      currency: true,
      pricingFeatures: true,
      pricingBreakdown: true,
      user: { select: { email: true, emailNotifications: true } },
    },
  });

  if (!order?.estimatedAmount) {
    return { success: false, error: "This order has no estimate to approve." };
  }
  const requirementApprovalError = quoteRequirementApprovalError(order.pricingFeatures);
  if (requirementApprovalError) return { success: false, error: requirementApprovalError };
  const breakdownError = validateDynamicQuoteBreakdown(order.pricingFeatures, order.pricingBreakdown, Number(order.estimatedAmount), order.currency);
  if (breakdownError) return { success: false, error: breakdownError };

  try {
    const formulaError = await quoteFormulaApprovalError(parsePricingBreakdown(order.pricingBreakdown));
    if (formulaError) return { success: false, error: formulaError };
    const reviewedAt = new Date();
    const amount = Number(order.estimatedAmount);
    const updated = await prisma.order.update({
      where: { id: parsedOrderId.data },
      data: {
        amount: order.estimatedAmount.toString(),
        finalAmount: order.estimatedAmount,
        ...(readQuoteWorkflow(order.pricingFeatures)?.status === "ACCEPTED" ? { status: "pending" as const } : {}),
        pricingStatus: "APPROVED",
        adminAdjusted: false,
        adjustmentReason: null,
        priceReviewedById: dbUser.id,
        priceReviewedAt: reviewedAt,
        pricingFeatures: sentQuoteFeatures({
          current: order.pricingFeatures,
          decision: "APPROVED",
          amount,
          previousAmount: order.finalAmount === null ? null : Number(order.finalAmount),
          reason: null,
          reviewedAt,
          reviewerId: dbUser.id,
          breakdown: parsePricingBreakdown(order.pricingBreakdown),
          originalEstimate: order.estimatedAmount === null ? null : Number(order.estimatedAmount),
          originalBreakdown: parsePricingBreakdown(order.pricingBreakdown),
        }),
      },
    });
    await invalidateOrderCaches(updated.userId, {
      services: false,
    });
    await sendOrderEmail({
      enabled: order.user.emailNotifications,
      to: order.user.email,
      subject: "Your NF Printers quotation is ready",
      message: quoteReadyEmail(updated.id, amount, null, order.currency ?? "PKR"),
    });

    return { success: true };
  } catch (error) {
    console.error("approveEstimatedPriceAction error:", error);
    return { success: false, error: "Failed to approve the estimate." };
  }
}

export async function overrideEstimatedPriceAction(input: {
  orderId: string;
  finalAmount: string | number;
  reason: string;
}) {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return { success: false, error: "Unauthorized admin request." };
  }

  const parsed = pricingOverrideSchema.safeParse(input);
  if (!parsed.success) {
    const hasInvalidAmount = parsed.error.issues.some(
      (issue) => issue.path[0] === "finalAmount"
    );
    const hasInvalidReason = parsed.error.issues.some(
      (issue) => issue.path[0] === "reason"
    );

    return {
      success: false,
      error:
        hasInvalidAmount && hasInvalidReason
          ? "Enter a price greater than zero and an adjustment reason of at least 5 characters."
          : hasInvalidAmount
            ? "Enter a valid price greater than zero."
            : "Enter an adjustment reason of at least 5 characters.",
    };
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: parsed.data.orderId },
      select: {
        finalAmount: true,
        estimatedAmount: true,
        currency: true,
        pricingFeatures: true,
        pricingBreakdown: true,
        user: { select: { email: true, emailNotifications: true } },
      },
    });
    if (!order) return { success: false, error: "Order not found." };
    const requirementApprovalError = quoteRequirementApprovalError(order.pricingFeatures);
    if (requirementApprovalError) return { success: false, error: requirementApprovalError };
    const breakdownError = validateDynamicQuoteBreakdown(order.pricingFeatures, order.pricingBreakdown, parsed.data.finalAmount, order.currency);
    if (breakdownError) return { success: false, error: breakdownError };
    const formulaError = await quoteFormulaApprovalError(parsePricingBreakdown(order.pricingBreakdown));
    if (formulaError) return { success: false, error: formulaError };
    const reviewedAt = new Date();
    const updated = await prisma.order.update({
      where: { id: parsed.data.orderId },
      data: {
        amount: String(parsed.data.finalAmount),
        finalAmount: parsed.data.finalAmount,
        ...(readQuoteWorkflow(order.pricingFeatures)?.status === "ACCEPTED" ? { status: "pending" as const } : {}),
        pricingStatus: "OVERRIDDEN",
        adminAdjusted: true,
        adjustmentReason: parsed.data.reason,
        priceReviewedById: dbUser.id,
        priceReviewedAt: reviewedAt,
        pricingFeatures: sentQuoteFeatures({
          current: order.pricingFeatures,
          decision: "OVERRIDDEN",
          amount: parsed.data.finalAmount,
          previousAmount: order.finalAmount === null
            ? order.estimatedAmount === null ? null : Number(order.estimatedAmount)
            : Number(order.finalAmount),
          reason: parsed.data.reason,
          reviewedAt,
          reviewerId: dbUser.id,
          breakdown: parsePricingBreakdown(order.pricingBreakdown),
          originalEstimate: order.estimatedAmount === null ? null : Number(order.estimatedAmount),
          originalBreakdown: parsePricingBreakdown(order.pricingBreakdown),
        }),
      },
    });
    await invalidateOrderCaches(updated.userId, {
      services: false,
    });
    await sendOrderEmail({
      enabled: order.user.emailNotifications,
      to: order.user.email,
      subject: "Your NF Printers quotation is ready",
      message: quoteReadyEmail(updated.id, parsed.data.finalAmount, parsed.data.reason, order.currency ?? "PKR"),
    });

    return { success: true };
  } catch (error) {
    console.error("overrideEstimatedPriceAction error:", error);
    return { success: false, error: "Failed to save the adjusted price." };
  }
}

const componentQuoteAdjustmentSchema = z.object({
  orderId: z.string().trim().min(1).max(120),
  expectedUpdatedAt: z.string().datetime(),
  amounts: z.array(z.number().finite().nonnegative()).min(1).max(20).optional(),
  components: z.array(adminQuoteComponentEditSchema).max(20).optional(),
  reason: z.string().trim().min(5).max(500),
}).strict().refine((value) => value.amounts !== undefined || value.components !== undefined, {
  message: "Component details are required.",
});

export async function adjustQuoteComponentsAction(input: unknown) {
  const dbUser = await requireAdminUser();
  if (!dbUser) return { success: false as const, error: "Unauthorized admin request." };
  const parsed = componentQuoteAdjustmentSchema.safeParse(input);
  if (!parsed.success) return { success: false as const, error: "Enter a valid non-negative amount for every quote component and include an adjustment reason." };

  try {
    const order = await prisma.order.findUnique({
      where: { id: parsed.data.orderId },
      select: {
        id: true, userId: true, updatedAt: true, amount: true, estimatedAmount: true, currency: true,
        finalAmount: true, pricingFeatures: true, pricingBreakdown: true,
        user: { select: { email: true, emailNotifications: true } },
      },
    });
    if (!order) return { success: false as const, error: "Order not found." };
    const requirementApprovalError = quoteRequirementApprovalError(order.pricingFeatures);
    if (requirementApprovalError) return { success: false as const, error: requirementApprovalError };
    if (order.updatedAt.toISOString() !== parsed.data.expectedUpdatedAt) {
      return { success: false as const, error: "This order changed while you were editing it. Reload the order and try again." };
    }
    const currentQuote = readQuoteWorkflow(order.pricingFeatures);
    const originalBreakdown = parsePricingBreakdown(
      currentQuote && currentQuote.status !== "SUPERSEDED"
        ? currentQuote.breakdown
        : order.pricingBreakdown,
    );
    if (!originalBreakdown?.length) {
      return { success: false as const, error: "The estimate components changed. Reload the order before adjusting them." };
    }
    const reviewedAt = new Date();
    let adjusted: ReturnType<typeof applyQuoteComponentAmounts> | ReturnType<typeof applyQuoteComponentEdits> = null;
    if (parsed.data.components !== undefined) {
      const mergedComponents = mergeAdminQuoteComponentEdits(originalBreakdown, parsed.data.components);
      if (!mergedComponents) return { success: false as const, error: "One or more component details are invalid." };
      if (order.currency && mergedComponents.some((component) => component.currency && component.currency !== order.currency)) return { success: false as const, error: "Quote component currencies must match the order currency." };
      const parsedComponents = mergedComponents.map((component) => ({ ...component, currency: component.currency ?? order.currency ?? "PKR" }));
      adjusted = applyQuoteComponentEdits(originalBreakdown, parsedComponents);
    } else if (parsed.data.amounts && parsed.data.amounts.length === originalBreakdown.length) {
      adjusted = applyQuoteComponentAmounts(originalBreakdown, parsed.data.amounts, parsed.data.reason);
    }
    if (!adjusted) return { success: false as const, error: "The component amounts must match the estimate and produce a total greater than zero." };
    const formulaError = await quoteFormulaApprovalError(adjusted.breakdown);
    if (formulaError) return { success: false as const, error: formulaError };
    const componentAdjustments = "componentAdjustments" in adjusted ? adjusted.componentAdjustments : undefined;
    const componentEdits = "componentEdits" in adjusted ? adjusted.componentEdits : undefined;
    const features = sentQuoteFeatures({
      current: order.pricingFeatures,
      decision: "COMPONENT_ADJUSTED",
      amount: adjusted.total,
      previousAmount: order.finalAmount === null
        ? order.estimatedAmount === null ? null : Number(order.estimatedAmount)
        : Number(order.finalAmount),
      reason: parsed.data.reason,
      reviewedAt,
      reviewerId: dbUser.id,
      breakdown: adjusted.breakdown,
      originalEstimate: order.estimatedAmount === null ? null : Number(order.estimatedAmount),
      originalBreakdown,
      componentAdjustments,
      componentEdits,
    });
    const updated = await prisma.order.updateMany({
      where: { id: order.id, updatedAt: order.updatedAt },
      data: {
        amount: String(adjusted.total),
        finalAmount: adjusted.total,
        pricingBreakdown: adjusted.breakdown as unknown as Prisma.InputJsonValue,
        ...(currentQuote?.status === "ACCEPTED" ? { status: "pending" as const } : {}),
        pricingStatus: "OVERRIDDEN",
        adminAdjusted: true,
        adjustmentReason: parsed.data.reason,
        priceReviewedById: dbUser.id,
        priceReviewedAt: reviewedAt,
        pricingFeatures: features,
      },
    });
    if (updated.count !== 1) return { success: false as const, error: "This order changed while you were saving. Reload it and try again." };
    await invalidateOrderCaches(order.userId, { revenue: false, services: false });
    await sendOrderEmail({
      enabled: order.user.emailNotifications,
      to: order.user.email,
      subject: "Your revised NF Printers quotation is ready",
      message: quoteReadyEmail(order.id, adjusted.total, parsed.data.reason, order.currency ?? "PKR"),
    });
    return { success: true as const };
  } catch (error) {
    console.error("adjustQuoteComponentsAction error:", error);
    return { success: false as const, error: "Failed to save the adjusted quotation." };
  }
}

export async function updateAdminOrderAction({
  orderId,
  product,
  service,
  quantity,
  deliveryDate,
  requirements,
}: {
  orderId: string;
  product: string;
  service: string;
  quantity: string;
  deliveryDate?: string | null;
  requirements?: string | null;
}) {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return {
      success: false,
      error: "Unauthorized admin request.",
    };
  }

  const parsedOrderId = z.string().trim().min(1).safeParse(orderId);
  if (!parsedOrderId.success) {
    return { success: false, error: "Invalid order id." };
  }

  const parsedDeliveryDate = deliveryDate ? new Date(deliveryDate) : null;
  if (parsedDeliveryDate && Number.isNaN(parsedDeliveryDate.getTime())) {
    return { success: false, error: "Invalid delivery date." };
  }

  const cleanProduct = product.trim();
  const cleanService = service.trim();
  const cleanQuantity = quantity.trim();

  const numericQuantity = Number(cleanQuantity);

  if (
    !cleanProduct ||
    !cleanService ||
    !cleanQuantity ||
    !Number.isInteger(numericQuantity) ||
    numericQuantity <= 0
  ) {
    return {
      success: false,
      error: "Product, service, and a positive whole-number quantity are required.",
    };
  }

  try {
    const existingOrder = await prisma.order.findUnique({
      where: { id: parsedOrderId.data },
      select: {
        product: true,
        service: true,
        quantity: true,
        paperType: true,
        size: true,
        gsm: true,
        colorMode: true,
        sides: true,
        finishingOptions: true,
        requirements: true,
        isReorder: true,
        estimatedAmount: true,
        finalAmount: true,
        pricingFeatures: true,
        user: { select: { email: true, emailNotifications: true } },
      },
    });

    if (!existingOrder) {
      return { success: false, error: "Order not found." };
    }

    const cleanRequirements = requirements?.trim() || null;
    const pricingInputsChanged =
      cleanProduct !== existingOrder.product ||
      cleanService !== existingOrder.service ||
      cleanQuantity !== existingOrder.quantity ||
      cleanRequirements !== existingOrder.requirements;

    const existingFeatures = asPricingFeatures(existingOrder.pricingFeatures);
    const existingDynamicPricing = existingFeatures.dynamicPricing && typeof existingFeatures.dynamicPricing === "object" && !Array.isArray(existingFeatures.dynamicPricing)
      ? existingFeatures.dynamicPricing as Record<string, unknown>
      : null;
    const aiPricingNeedsReanalysis = pricingInputsChanged && existingDynamicPricing !== null;

    const pricing = pricingInputsChanged && !aiPricingNeedsReanalysis
      ? await predictPrice({
          product: cleanProduct,
          service: cleanService,
          quantity: numericQuantity,
          paperType: existingOrder.paperType ?? "",
          size: existingOrder.size ?? "",
          gsm: existingOrder.gsm ?? "",
          colorMode: existingOrder.colorMode ?? "",
          sides: existingOrder.sides ?? "",
          finishingOptions: existingOrder.finishingOptions,
          requirements: cleanRequirements ?? "",
          isReorder: existingOrder.isReorder ?? false,
        })
      : null;

    const now = new Date();
    const reviewInvalidation = aiPricingNeedsReanalysis ? {
      decision: "REJECTED" as const,
      reviewerId: dbUser.id,
      reviewedAt: now.toISOString(),
      reason: "Order requirements changed. Re-analyze the updated job and review its production requirements before sending another quotation.",
      requirementsSnapshot: { product: cleanProduct, service: cleanService, quantity: cleanQuantity, requirements: cleanRequirements },
    } : null;
    const featuresAfterAdminEdit = aiPricingNeedsReanalysis
      ? JSON.parse(JSON.stringify({
          ...supersedeCurrentQuote(existingFeatures),
          dynamicPricing: {
            ...existingDynamicPricing,
            status: "NEEDS_REVIEW",
            pricingReady: false,
            adminReviewRequired: true,
            amount: null,
            lowAmount: null,
            highAmount: null,
            currency: null,
            estimateId: null,
            estimateVersion: null,
            invalidatedAt: now.toISOString(),
            invalidationReason: reviewInvalidation?.reason,
            unresolved: [{ componentKey: "requirements", reason: reviewInvalidation?.reason }],
            components: [],
          },
          productionRequirementReview: reviewInvalidation,
          productionRequirementReviewHistory: [
            ...(Array.isArray(existingFeatures.productionRequirementReviewHistory) ? existingFeatures.productionRequirementReviewHistory : []),
            reviewInvalidation,
          ],
        })) as Prisma.InputJsonValue
      : undefined;

    const updated = await prisma.order.update({
      where: { id: parsedOrderId.data },
      data: {
        quantityValue: numericQuantity,
        product: cleanProduct,
        service: cleanService,
        quantity: cleanQuantity,
        deliveryDate: parsedDeliveryDate,
        requirements: cleanRequirements,
        ...(pricing
          ? {
              status: "pending" as const,
              amount: String(pricing.predictedAmount),
              estimatedAmount: pricing.predictedAmount,
              finalAmount: null,
              pricingSource: toPricingSource(pricing.pricingSource),
              pricingConfidence: toPricingConfidence(pricing.confidence),
              pricingStatus: "PENDING_REVIEW" as const,
              pricingBreakdown: pricing.breakdown,
              pricingFeatures: appendQuoteHistory(existingOrder.pricingFeatures, {
                decision: "ESTIMATE_UPDATED",
                amount: pricing.predictedAmount,
                previousAmount: existingOrder.finalAmount === null
                  ? existingOrder.estimatedAmount === null ? null : Number(existingOrder.estimatedAmount)
                  : Number(existingOrder.finalAmount),
                reason: "Order details changed; estimate recalculated and returned for review.",
                reviewedAt: new Date(),
                reviewerId: dbUser.id,
              }, pricing.features),
              pricingModelVersion:
                pricing.pricingSource === "ml_model"
                  ? "external-model"
                  : "rule-based-v1",
              adminAdjusted: false,
              adjustmentReason: null,
              priceReviewedById: null,
              priceEstimatedAt: new Date(),
              priceReviewedAt: null,
            }
          : {}),
        ...(aiPricingNeedsReanalysis ? {
          estimatedAmount: null,
          finalAmount: null,
          pricingStatus: "PENDING_REVIEW" as const,
          pricingBreakdown: [] as Prisma.InputJsonValue,
          pricingFeatures: featuresAfterAdminEdit,
          adminAdjusted: false,
          adjustmentReason: null,
          priceReviewedById: null,
          priceReviewedAt: null,
        } : {}),
      },
    });
    await invalidateOrderCaches(updated.userId, {
      revenue: Boolean(pricing),
      services: cleanService !== existingOrder.service,
    });
    if (pricing) {
      await sendOrderEmail({
        enabled: existingOrder.user.emailNotifications,
        to: existingOrder.user.email,
        subject: "Your NF Printers estimate was updated",
        message: `The estimate for order #${updated.id.slice(-6).toUpperCase()} is now PKR ${pricing.predictedAmount.toLocaleString("en-PK")} after the order details changed. It is pending staff review; sign in to your customer dashboard to see the updated breakdown.`,
      });
    }

    return { success: true };
  } catch (error) {
    console.error("updateAdminOrderAction error:", error);
    return {
      success: false,
      error: "Failed to update order.",
    };
  }
}

export async function getAdminDashboardData() {
  const dbUser = await requireAdminUser();
  if (!dbUser) {
    return null;
  }

  const now = new Date();

  const [stats, monthlyRevenueMap, activity] = await Promise.all([
    getAdminStatsSnapshot(),
    getCachedCompletedRevenueByMonth(now.getFullYear()),
    getAdminDashboardActivitySnapshot(),
  ]);

  const monthlyRevenue = emptyMonthlyRevenue().map((month, index) => ({
    ...month,
    revenue: monthlyRevenueMap.get(index + 1) ?? 0,
  }));

  const dashboardData = {
    stats,
    statsCards: buildAdminStatsCards(stats),
    monthlyRevenue,
    popularServices: activity.popularServices,
    latestOrders: activity.latestOrders,
  };

  return dashboardData;
}
