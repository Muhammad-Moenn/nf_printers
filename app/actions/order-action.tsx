"use server";

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { invalidateAdminMessageCaches, invalidateOrderCaches } from "@/lib/cache/invalidate";
import { CACHE_TTL, cacheKeys } from "@/lib/cache/keys";
import { getOrSet } from "@/lib/cache/store";
import type { Order, OrderDetail } from "@/types/order";
import {
  orderDetailSelect,
  reorderOrderSelect,
  toOrderDetail,
  toReorderOrder,
} from "@/lib/order-mappers";
import { GetDBUser } from "./user_action";
import {
  newOrderPrintingDetailsSchema,
  orderPrintingDetailsSchema,
} from "@/app/schemas/order-printing-details";
import { calculateRequirementPrice, type RequirementPricingResult } from "@/lib/pricing/pricing-engine";
import { sendOrderEmail } from "@/lib/email-notifications";
import { getOrderStatusCountsByMonth } from "@/lib/db-aggregations";
import { recordCustomerQuoteDecision, readQuoteWorkflow } from "@/lib/pricing/quotation-workflow";

function toPricingConfidence(confidence: "low" | "medium" | "high") {
  return confidence.toUpperCase() as "LOW" | "MEDIUM" | "HIGH";
}

export async function SaveOrder(order: Order | Order[]) {
  try {
    const dbUser = await GetDBUser();
    if (!dbUser) {
      return { success: false, error: "User not found in database" };
    }

    const orders = Array.isArray(order) ? order : [order];

    const pricedOrders = await Promise.all(
      orders.map(async (item) => {
        const details = newOrderPrintingDetailsSchema.parse({
          size: item.size ?? "",
          paperBrand: item.paperBrand,
          pageCount: item.pageCount,
          colorCount: item.colorCount,
          quantityUnit: item.quantityUnit,
          country: item.country,
          city: item.city,
          customWidth: item.customWidth,
          customHeight: item.customHeight,
          sizeUnit: item.sizeUnit,
        });
        if (!item.requirementAnalysisId) {
          throw new Error("Analyze and complete the order requirements before submitting this order.");
        }
        const dynamicPricing = await calculateRequirementPrice({ analysisId: item.requirementAnalysisId, userId: dbUser.id });
        if (dynamicPricing.amount === null || dynamicPricing.currency === null) {
          throw new Error("The estimate is temporarily unavailable. Retry the estimate before submitting this order.");
        }
        const amount = dynamicPricing.amount;
        const pricingFeatures = {};

        return {
        userId: dbUser.id,
        orderDraftId: item.orderDraftId ?? null,
        product: item.product,
        service: item.service,
        quantity: String(item.quantity),
        amount: String(amount),
        currency: dynamicPricing.currency,
        quantityValue: Number(item.quantity),
        estimatedAmount: amount,
        finalAmount: amount,
        pricingSource: "RULE_BASED" as const,
        pricingConfidence: toPricingConfidence(dynamicPricing.confidence),
        pricingStatus: "APPROVED" as const,
        pricingBreakdown: JSON.parse(JSON.stringify(dynamicPricing.components)) as Prisma.InputJsonValue,
        pricingFeatures: JSON.parse(JSON.stringify({
          ...pricingFeatures,
          ...(dynamicPricing ? { dynamicPricing: { status: dynamicPricing.status, confidence: dynamicPricing.confidence, analysisId: dynamicPricing.analysisId, requirementsComplete: dynamicPricing.requirementsComplete, pricingReady: dynamicPricing.pricingReady, adminReviewRequired: dynamicPricing.adminReviewRequired, amount: dynamicPricing.amount, lowAmount: dynamicPricing.lowAmount, highAmount: dynamicPricing.highAmount, uncertaintyPercent: dynamicPricing.uncertaintyPercent, uncertaintyDrivers: dynamicPricing.uncertaintyDrivers, unresolved: dynamicPricing.unresolved, components: dynamicPricing.components } } : {}),
        })) as Prisma.InputJsonValue,
        pricingModelVersion: dynamicPricing.formulaVersion,
        adminAdjusted: false,
        adjustmentReason: null,
        priceReviewedById: null,
        priceEstimatedAt: new Date(),
        priceReviewedAt: new Date(),
        status: item.status || "pending",
        orderDate: item.orderDate ? new Date(item.orderDate) : new Date(),
        deliveryDate: item.deliveryDate ? new Date(item.deliveryDate) : null,
        paperType: item.paperType,
        paperBrand: details.paperBrand,
        size: item.size,
        customWidth: details.customWidth,
        customHeight: details.customHeight,
        sizeUnit: details.sizeUnit,
        gsm: item.gsm,
        colorMode: item.colorMode,
        colorCount: details.colorCount,
        sides: item.sides,
        pageCount: details.pageCount,
        quantityUnit: details.quantityUnit,
        country: details.country,
        city: details.city,
        finishingOptions: item.finishingOptions || [],
        designs: item.designs || [],
        requirements: item.requirements,
        isReorder: item.isReorder || false,
        };
      })
    );

    const draftIds = pricedOrders
      .map((item) => item.orderDraftId)
      .filter((id): id is string => Boolean(id));
    if (new Set(draftIds).size !== draftIds.length) {
      throw new Error("Order drafts must be unique.");
    }
    await prisma.$transaction(async (tx) => {
      if (draftIds.length) {
        const drafts = await tx.orderDraft.findMany({
          where: {
            id: { in: draftIds },
            userId: dbUser.id,
            status: { in: ["ACTIVE", "SUBMITTED"] },
            order: { is: null },
          },
          select: { id: true },
        });
        if (drafts.length !== draftIds.length) {
          throw new Error("One or more order drafts are unavailable.");
        }
      }
      await tx.order.createMany({ data: pricedOrders });
      if (draftIds.length) {
        const submitted = await tx.orderDraft.updateMany({
          where: {
            id: { in: draftIds },
            userId: dbUser.id,
            status: { in: ["ACTIVE", "SUBMITTED"] },
          },
          data: { status: "SUBMITTED" },
        });
        if (submitted.count !== draftIds.length) {
          throw new Error("Order drafts changed before submission.");
        }
      }
    });
    await invalidateOrderCaches(dbUser.id);
    const uploadKeys = pricedOrders.flatMap(({ designs }) =>
      Array.isArray(designs)
        ? designs.flatMap((design) =>
            design && typeof design === "object" && "key" in design && typeof design.key === "string"
              ? [design.key]
              : []
          )
        : []
    );
    if (uploadKeys.length) {
      await prisma.uploadedFile.deleteMany({ where: { key: { in: uploadKeys }, userId: dbUser.id } }).catch((error) => {
        console.error("Temporary upload record cleanup failed:", error);
      });
    }
    await sendOrderEmail({
      enabled: dbUser.emailNotifications,
      to: dbUser.email,
      subject: "We received your NF Printers order",
      message: `We received ${pricedOrders.length} order${pricedOrders.length === 1 ? "" : "s"}. Our team will review the details and follow up with updates.`,
    });
    return {
      success: true,
    };
  } catch (error) {
    throw new Error("Failed to save order. Please try again.");
  }
}

/** Load an order owned by the signed-in user as a source for a new cart draft. */
export async function getOrderForReorder(orderId: string) {
  const dbUser = await GetDBUser();
  if (!dbUser) throw new Error("User not found in database");
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: dbUser.id },
    select: orderDetailSelect,
  });
  if (!order) throw new Error("Order not found");
  if (order.status !== "completed") throw new Error("Only completed orders can be reordered");
  return toOrderDetail(order);
}

export async function getUserOrdersForReorder(): Promise<OrderDetail[]> {
  const dbUser = await GetDBUser();
  if (!dbUser) return [];

  return getOrSet(
    cacheKeys.user.reorder(dbUser.id),
    CACHE_TTL.userReorder,
    async () => {
      const orders = await prisma.order.findMany({
        where: { userId: dbUser.id },
        orderBy: { orderDate: "desc" },
        select: reorderOrderSelect,
      });
      return orders.map(toReorderOrder);
    }
  );
}

/** Load a single order owned by the signed-in user for detail dialogs. */
export async function getOrderById(
  orderId: string
): Promise<OrderDetail | null> {
  const dbUser = await GetDBUser();
  if (!dbUser) return null;

  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: dbUser.id },
    select: orderDetailSelect,
  });

  if (!order) return null;

  return toOrderDetail(order);
}

const customerQuoteDecisionSchema = z.object({
  orderId: z.string().trim().min(1).max(120),
  note: z.string().trim().max(500).optional(),
}).strict();

async function submitCustomerQuoteDecision(
  input: unknown,
  decision: "CUSTOMER_ACCEPTED" | "CUSTOMER_REJECTED" | "REVISION_REQUESTED",
) {
  const dbUser = await GetDBUser();
  if (!dbUser) return { success: false as const, error: "Sign in to respond to this quotation." };
  const parsed = customerQuoteDecisionSchema.safeParse(input);
  if (!parsed.success) return { success: false as const, error: "The quotation response is invalid." };
  if (decision !== "CUSTOMER_ACCEPTED" && (parsed.data.note?.length ?? 0) < 5) {
    return { success: false as const, error: "Please explain your quotation response in at least 5 characters." };
  }

  const order = await prisma.order.findFirst({
    where: { id: parsed.data.orderId, userId: dbUser.id },
    select: { id: true, userId: true, updatedAt: true, pricingStatus: true, finalAmount: true, pricingFeatures: true },
  });
  if (!order) return { success: false as const, error: "Order not found." };
  const quote = readQuoteWorkflow(order.pricingFeatures);
  if (quote && ((decision === "CUSTOMER_ACCEPTED" && quote.status === "ACCEPTED") || (decision === "CUSTOMER_REJECTED" && quote.status === "REJECTED") || (decision === "REVISION_REQUESTED" && quote.status === "REVISION_REQUESTED"))) {
    return { success: true as const, alreadyRecorded: true as const };
  }
  if (!quote || quote.status !== "SENT" || order.finalAmount === null || Number(order.finalAmount) !== quote.amount || order.pricingStatus === "PENDING_REVIEW") {
    return { success: false as const, error: "There is no current quotation available to respond to." };
  }

  const recorded = recordCustomerQuoteDecision({
    currentFeatures: order.pricingFeatures,
    decision,
    note: parsed.data.note?.trim() || null,
    customerId: dbUser.id,
    now: new Date(),
  });
  if (!recorded.success) return recorded;

  let adminMessageCreated = false;
  try {
    await prisma.$transaction(async (tx) => {
      const changed = await tx.order.updateMany({
        where: {
          id: order.id,
          userId: dbUser.id,
          updatedAt: order.updatedAt,
          pricingStatus: order.pricingStatus,
          finalAmount: order.finalAmount,
        },
        data: { pricingFeatures: JSON.parse(JSON.stringify(recorded.features)) as Prisma.InputJsonValue },
      });
      if (changed.count !== 1) throw new Error("QUOTE_CHANGED");

      const admin = process.env.ADMIN_ID
        ? await tx.user.findFirst({ where: { id: process.env.ADMIN_ID, role: "ADMIN" }, select: { id: true } })
        : await tx.user.findFirst({ where: { role: "ADMIN" }, orderBy: { createdAt: "asc" }, select: { id: true } });
      if (!admin) return;
      const conversation = await tx.conversation.upsert({
        where: { userId: dbUser.id },
        update: { isActive: true, adminId: admin.id },
        create: { userId: dbUser.id, adminId: admin.id },
        select: { id: true },
      });
      const responseLabel = decision === "CUSTOMER_ACCEPTED"
        ? "accepted"
        : decision === "CUSTOMER_REJECTED"
          ? "rejected"
          : "requested a revision for";
      await tx.message.create({
        data: {
          conversationId: conversation.id,
          senderId: dbUser.id,
          receiverId: admin.id,
          text: `Customer ${responseLabel} quotation v${quote.version} for order #${order.id.slice(-6).toUpperCase()}.${parsed.data.note?.trim() ? ` Note: ${parsed.data.note.trim()}` : ""}`,
        },
      });
      adminMessageCreated = true;
    });
  } catch (error) {
    console.error("Customer quotation response failed:", error instanceof Error ? error.message : "unknown error");
    return { success: false as const, error: error instanceof Error && error.message === "QUOTE_CHANGED" ? "The quotation changed. Reload the order before responding." : "Unable to save your quotation response." };
  }

  await invalidateOrderCaches(dbUser.id, { revenue: false, services: false });
  if (adminMessageCreated) await invalidateAdminMessageCaches();
  return { success: true as const, alreadyRecorded: false as const };
}

export async function acceptOrderQuotationAction(input: unknown) {
  return submitCustomerQuoteDecision(input, "CUSTOMER_ACCEPTED");
}

export async function requestOrderQuotationRevisionAction(input: unknown) {
  return submitCustomerQuoteDecision(input, "REVISION_REQUESTED");
}

export async function rejectOrderQuotationAction(input: unknown) {
  return submitCustomerQuoteDecision(input, "CUSTOMER_REJECTED");
}

//  update the order
type OrderUpdatePayload = {
  id: string;
} & Partial<Order>;

export async function UpdateOrder(
  orderDraft: OrderUpdatePayload | OrderUpdatePayload[]
) {
  try {
    const dbUser = await GetDBUser();
    if (!dbUser) {
      throw new Error("User not found in database");
    }

    const drafts = Array.isArray(orderDraft) ? orderDraft : [orderDraft];

    const orderIds = drafts.map((draft) => draft.id);
    const orderLinks = await prisma.order.findMany({
      where: { id: { in: orderIds }, userId: dbUser.id },
      select: { id: true, orderDraftId: true },
    });
    if (orderLinks.length !== orderIds.length) {
      throw new Error("One or more orders were not found or are unauthorized");
    }
    const orderLinkById = new Map(orderLinks.map((order) => [order.id, order]));

    const pricingById = new Map<string, RequirementPricingResult>();
    for (const draft of drafts) {
      const orderLink = orderLinkById.get(draft.id);
      if (!orderLink?.orderDraftId) {
        throw new Error("Run the requirement analysis again before changing this order.");
      }
      const analysis = await prisma.printingRequirementAnalysis.findFirst({
        where: { orderDraftId: orderLink.orderDraftId, userId: dbUser.id },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (!analysis) {
        throw new Error("Run the requirement analysis again before changing this order.");
      }
      pricingById.set(
        draft.id,
        await calculateRequirementPrice({ analysisId: analysis.id, userId: dbUser.id })
      );
    }

    const updatedOrders = await prisma.$transaction(async (prismaTx) => {
      const results = [];

      for (const draft of drafts) {
        // 🔒 Ownership check inside transaction
        const existingOrder = await prismaTx.order.findFirst({
          where: {
            id: draft.id,
            userId: dbUser.id,
          },
        });

        if (!existingOrder) {
          throw new Error(`Order ${draft.id} not found or unauthorized`);
        }

        const nextSize = draft.size ?? existingOrder.size ?? "";
        const switchingAwayFromCustomSize =
          draft.size !== undefined &&
          draft.size !== existingOrder.size &&
          nextSize !== "Custom";
        const details = orderPrintingDetailsSchema.parse({
          size: nextSize,
          paperBrand:
            draft.paperBrand !== undefined
              ? draft.paperBrand
              : existingOrder.paperBrand,
          pageCount:
            draft.pageCount !== undefined
              ? draft.pageCount
              : existingOrder.pageCount,
          colorCount:
            draft.colorCount !== undefined
              ? draft.colorCount
              : existingOrder.colorCount,
          quantityUnit:
            draft.quantityUnit !== undefined
              ? draft.quantityUnit
              : existingOrder.quantityUnit,
          country:
            draft.country !== undefined ? draft.country : existingOrder.country,
          city: draft.city !== undefined ? draft.city : existingOrder.city,
          customWidth:
            switchingAwayFromCustomSize
              ? null
              : draft.customWidth !== undefined
              ? draft.customWidth
              : existingOrder.customWidth,
          customHeight:
            switchingAwayFromCustomSize
              ? null
              : draft.customHeight !== undefined
              ? draft.customHeight
              : existingOrder.customHeight,
          sizeUnit:
            switchingAwayFromCustomSize
              ? null
              : draft.sizeUnit !== undefined
                ? draft.sizeUnit
                : existingOrder.sizeUnit,
        });

        const pricing = pricingById.get(draft.id);
        if (!pricing || pricing.amount === null || pricing.currency === null) {
          throw new Error(
            "The estimate is temporarily unavailable. Retry the estimate before updating this order."
          );
        }

        const updated = await prismaTx.order.update({
          where: { id: draft.id },
          data: {
            product: draft.product ?? existingOrder.product,
            service: draft.service ?? existingOrder.service,

            quantity:
              draft.quantity !== undefined
                ? draft.quantity
                : existingOrder.quantity,

            amount: String(pricing.amount),
            currency: pricing.currency,
            quantityValue: Number(draft.quantity ?? existingOrder.quantity),
            estimatedAmount: pricing.amount,
            finalAmount: pricing.amount,
            pricingSource: "RULE_BASED" as const,
            pricingConfidence: toPricingConfidence(pricing.confidence),
            pricingStatus: "APPROVED" as const,
            pricingBreakdown: JSON.parse(
              JSON.stringify(pricing.components)
            ) as Prisma.InputJsonValue,
            pricingFeatures: JSON.parse(
              JSON.stringify({
                dynamicPricing: {
                  status: pricing.status,
                  confidence: pricing.confidence,
                  analysisId: pricing.analysisId,
                  requirementsComplete: pricing.requirementsComplete,
                  pricingReady: pricing.pricingReady,
                  adminReviewRequired: pricing.adminReviewRequired,
                  amount: pricing.amount,
                  lowAmount: pricing.lowAmount,
                  highAmount: pricing.highAmount,
                  uncertaintyPercent: pricing.uncertaintyPercent,
                  uncertaintyDrivers: pricing.uncertaintyDrivers,
                  unresolved: pricing.unresolved,
                  components: pricing.components,
                },
              })
            ) as Prisma.InputJsonValue,
            pricingModelVersion: pricing.formulaVersion,
            adminAdjusted: false,
            adjustmentReason: null,
            priceReviewedById: null,
            priceEstimatedAt: new Date(),
            priceReviewedAt: new Date(),
            status: "pending",

            orderDate: new Date(),
            deliveryDate: draft.deliveryDate
              ? new Date(draft.deliveryDate)
              : existingOrder.deliveryDate,

            paperType: draft.paperType ?? existingOrder.paperType,
            paperBrand: details.paperBrand,
            size: draft.size ?? existingOrder.size,
            customWidth: details.customWidth,
            customHeight: details.customHeight,
            sizeUnit: details.sizeUnit,
            gsm: draft.gsm ?? existingOrder.gsm,
            colorMode: draft.colorMode ?? existingOrder.colorMode,
            colorCount: details.colorCount,
            sides: draft.sides ?? existingOrder.sides,
            pageCount: details.pageCount,
            quantityUnit: details.quantityUnit,
            country: details.country,
            city: details.city,

            finishingOptions:
              draft.finishingOptions ?? existingOrder.finishingOptions,

            designs:
              draft.designs !== undefined
                ? draft.designs
                : existingOrder.designs ?? [],

            requirements: draft.requirements ?? existingOrder.requirements,

            isReorder: true,
          },
        });

        results.push(updated);
      }

      return results;
    });

    await invalidateOrderCaches(dbUser.id);

    return {
      success: true,
    };
  } catch (error) {
    console.error("UpdateOrder error:", error);
    return {
      success: false,
      error: "Failed to update order. Please try again.",
    };
  }
}

// get Monthly orders for the current year

type MonthlyOrdersProps = {
  label: string;
  pending: number;
  completed: number;
  cancelled: number;
  inprogress: number;
  total: number;
};

export async function getMonthlyOrdersAction() {
  const dbuser = await GetDBUser();
  if (!dbuser) {
    // Return empty data instead of throwing to prevent infinite loops
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return months.map((label) => ({
      label,
      pending: 0,
      completed: 0,
      cancelled: 0,
      inprogress: 0,
      total: 0,
    }));
  }

  const currentYear = new Date().getFullYear();

  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  const rows = await getOrderStatusCountsByMonth(currentYear, dbuser.id);
  const countsByMonth = new Map(rows.map((row) => [row.month, row]));

  const monthlyData: MonthlyOrdersProps[] = months.map((month, index) => {
    const row = countsByMonth.get(index + 1);

    return {
      label: month,
      pending: row?.pending ?? 0,
      completed: row?.completed ?? 0,
      cancelled: row?.cancelled ?? 0,
      inprogress: row?.inProgress ?? 0,
      total: row?.total ?? 0,
    };
  });

  return monthlyData;
}
