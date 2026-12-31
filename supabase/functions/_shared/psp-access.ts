/** Official PSPs use the existing Production membership, not a new global role. */
export function isProductionOnly(role: string | null | undefined, platformAdmin = false): boolean {
  return !platformAdmin && role === "production";
}

/** Payment and pricing notes stay with the shop; PSPs see production and messages. */
export function isCommercialTimelineEvent(eventType: string | null | undefined): boolean {
  return /payment|refund|pric|invoice|adjust|quantit|fulfil/i.test(eventType ?? "");
}

export const PSP_ORDER_PATHS = ["/admin/orders", "/admin/production"];
export function pspPathAllowed(path: string): boolean {
  return path === "/admin" || PSP_ORDER_PATHS.some(p => path === p || (p === "/admin/orders" && path.startsWith(p + "/")));
}

/** Invoice/payment/pricing and customer impersonation are never PSP actions. */
export const COMMERCIAL_ACTIONS = new Set([
  "recordPaymentEvent", "raiseRefund", "refundPayment", "generateInvoice",
  "updateOrderPricing", "updateJobNetPrice", "addOrderAdjustment", "removeOrderAdjustment",
  "markRefundCompleted", "adminChangeQuantities", "adminChangeFulfillment", "cancelOrder",
]);
export function pspActionAllowed(action: string, payload: { admin_status?: string; job_status?: string } = {}): boolean {
  return !COMMERCIAL_ACTIONS.has(action)
    && !(action === "updateOrderStatus" && payload.admin_status === "cancelled")
    && !(action === "updateJobStatus" && payload.job_status === "cancelled");
}