import { describe, expect, it } from "vitest";
import {
  isCommercialTimelineEvent,
  isPrintPartnerMessage,
  isProductionOnly,
  pspActionAllowed,
  pspCanReadMessage,
  pspCanReadTimelineEvent,
  pspPathAllowed,
  resolveMessageAudience,
} from "../../supabase/functions/_shared/psp-access";
import { resolveTenantLanding } from "@/lib/auth/landingRoute";
import { ADMIN_STATUS_CONFIG, JOB_STATUS_CONFIG } from "@/lib/orders/status-maps";
import { JOB_STATUS_ORDER, FLOOR_SETTABLE_STATUSES } from "../../supabase/functions/_shared/printfloor-rules";
import { canReviseArtwork } from "../../supabase/functions/order-engine/artwork-revision-rules";

describe("official PSP access", () => {
  it("treats the Production login as the print partner, never the owner", () => {
    expect(isProductionOnly("production")).toBe(true);
    expect(isProductionOnly("owner")).toBe(false);
    expect(isProductionOnly("production", true)).toBe(false);
  });
  it("opens orders and production, not commercial or settings pages", () => {
    expect(resolveTenantLanding({ tenant_id: "t1", role: "production" }, null)).toContain("/admin/orders");
    expect(pspPathAllowed("/admin/orders/o1")).toBe(true);
    expect(pspPathAllowed("/admin/production")).toBe(true);
    for (const path of ["/admin/quotes", "/admin/pricing", "/admin/customers", "/admin/settings", "/admin/programmes"]) expect(pspPathAllowed(path)).toBe(false);
  });
  it("lets them run production and dispatch but not invoices, payments or cancelling", () => {
    expect(pspActionAllowed("updateOrderStatus", { admin_status: "repro" })).toBe(true);
    expect(pspActionAllowed("updateOrderStatus", { admin_status: "on_hold" })).toBe(true);
    expect(pspActionAllowed("updateOrderStatus", { admin_status: "dispatched" })).toBe(true);
    expect(pspActionAllowed("updateOrderStatus", { admin_status: "cancelled" })).toBe(false);
    for (const action of ["cancelOrder", "generateInvoice", "recordPaymentEvent", "refundPayment", "updateOrderPricing", "adminChangeQuantities"]) expect(pspActionAllowed(action)).toBe(false);
  });
  it("keeps payment notes out of their order timeline", () => {
    expect(isCommercialTimelineEvent("payment_recorded")).toBe(true);
    expect(isCommercialTimelineEvent("order_status_changed")).toBe(false);
    expect(isCommercialTimelineEvent("message_sent")).toBe(false);
  });
  it("forces print-partner messages to internal Document Centre notes", () => {
    expect(resolveMessageAudience(true, {
      senderType: "admin",
      isInternal: false,
      recipientType: "customer",
    })).toEqual({
      senderType: "admin",
      isInternal: true,
      recipientType: "admin",
      senderRole: "production",
    });
    expect(resolveMessageAudience(true, { senderType: "customer" })).toBeNull();
    expect(resolveMessageAudience(false, { senderType: "admin" })).toEqual({
      senderType: "admin",
      isInternal: false,
      recipientType: "thread",
      senderRole: null,
    });
  });
  it("hides customer conversations and clearly identifies print-partner notes", () => {
    expect(pspCanReadMessage({ sender_type: "customer", is_internal: false })).toBe(false);
    expect(pspCanReadMessage({ sender_type: "admin", is_internal: false })).toBe(false);
    expect(pspCanReadMessage({ sender_type: "admin", is_internal: true })).toBe(true);
    expect(pspCanReadTimelineEvent({ event_type: "message_sent", visibility: "both" })).toBe(false);
    expect(pspCanReadTimelineEvent({ event_type: "message_sent", visibility: "admin" })).toBe(true);
    expect(isPrintPartnerMessage({ sender_role: "production" })).toBe(true);
    expect(isPrintPartnerMessage({ sender_role: null })).toBe(false);
  });
});

describe("Repro and Finishing stages", () => {
  it("are real order and job stages in the agreed order", () => {
    expect(ADMIN_STATUS_CONFIG.repro.label).toBe("Repro");
    expect(ADMIN_STATUS_CONFIG.finishing.label).toBe("Finishing");
    expect(JOB_STATUS_CONFIG.repro.label).toBe("Repro");
    const at = (s: string) => JOB_STATUS_ORDER.indexOf(s);
    expect(at("approved_for_production")).toBeLessThan(at("repro"));
    expect(at("repro")).toBeLessThan(at("in_production"));
    expect(at("sent_to_print")).toBeLessThan(at("finishing"));
    expect(at("finishing")).toBeLessThan(at("qa"));
    expect(FLOOR_SETTABLE_STATUSES).toEqual(expect.arrayContaining(["repro", "finishing"]));
  });
  it("still allows staff artwork fixes in Repro but not in Finishing", () => {
    expect(canReviseArtwork({ admin_status: "repro" }, { job_status: "repro" }, true)).toBe(true);
    expect(canReviseArtwork({ admin_status: "finishing" }, { job_status: "finishing" }, true)).toBe(false);
  });
});
