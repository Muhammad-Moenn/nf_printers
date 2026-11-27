import {
  SaveOrder as SaveOrderAction,
  UpdateOrder as UpdateOrderAction,
  getOrderById as getOrderByIdAction,
  getOrderForReorder as getOrderForReorderAction,
  getUserOrdersForReorder as getUserOrdersForReorderAction,
  acceptOrderQuotationAction as acceptOrderQuotationActionImport,
  requestOrderQuotationRevisionAction as requestOrderQuotationRevisionActionImport,
  rejectOrderQuotationAction as rejectOrderQuotationActionImport,
} from "@/app/actions/order-action";

export async function SaveOrder(
  ...args: Parameters<typeof SaveOrderAction>
) {
  return SaveOrderAction(...args);
}

export async function UpdateOrder(
  ...args: Parameters<typeof UpdateOrderAction>
) {
  return UpdateOrderAction(...args);
}

export async function getOrderById(orderId: string) {
  return getOrderByIdAction(orderId);
}

export async function getOrderForReorder(orderId: string) {
  return getOrderForReorderAction(orderId);
}

export async function acceptOrderQuotation(orderId: string) {
  return acceptOrderQuotationActionImport({ orderId });
}

export async function requestOrderQuotationRevision(orderId: string, note: string) {
  return requestOrderQuotationRevisionActionImport({ orderId, note });
}

export async function rejectOrderQuotation(orderId: string, note: string) {
  return rejectOrderQuotationActionImport({ orderId, note });
}

export async function getUserOrdersForReorder() {
  return getUserOrdersForReorderAction();
}
