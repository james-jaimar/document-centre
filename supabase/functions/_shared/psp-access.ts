/** Official PSPs use the existing Production membership, not a new global role. */
export function isProductionOnly(role: string | null | undefined, platformAdmin = false): boolean {
  return !platformAdmin && role === "production";
}

export interface ResolvedMessageAudience {
  senderType: string;
  isInternal: boolean;
  recipientType: string;
  senderRole: string | null;
}

/** Resolve the only message shape a print partner may create. */
export function resolveMessageAudience(
  isPSP: boolean,
  input: { senderType: string; isInternal?: boolean; recipientType?: string },
): ResolvedMessageAudience | null {
  if (isPSP) {
    // Never let a crafted request turn a PSP note into a customer message.
    if (input.senderType !== "admin") return null;
    return { senderType: "admin", isInternal: true, recipientType: "admin", senderRole: "production" };
  }
  return {
    senderType: input.senderType,
    isInternal: input.isInternal ?? false,
    recipientType: input.recipientType || "thread",
    senderRole: null,
  };
}

/** PSPs can read internal staff notes, never customer conversations. */
export function pspCanReadMessage(message: {
  is_internal?: boolean | null;
  sender_type?: string | null;
}): boolean {
  return message.is_internal === true && message.sender_type !== "customer";
}

/** Customer-message timeline entries are hidden; internal-note entries remain. */
export function pspCanReadTimelineEvent(event: {
  event_type?: string | null;
  visibility?: string | null;
}): boolean {
  return !/^message_/.test(event.event_type ?? "") || event.visibility === "admin";
}

/** A persisted role keeps the sender label correct for owners as well as PSPs. */
export function isPrintPartnerMessage(message: { sender_role?: string | null }): boolean {
  return message.sender_role === "production";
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