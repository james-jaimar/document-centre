import { isDocumentCentreTenant, renderDocumentCentreEmail, emailEscape } from "../_shared/document-centre-email.ts";
// Renders a branded transactional email for an order and enqueues it into
// email_outbox (which the email-dispatcher then sends via the tenant's SMTP).
// Idempotent on (order_id, event_key) — won't double-send.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { enqueueEmail, EmailNotConfiguredError } from "../_shared/email-queue.ts";
import { kickEmailWorker } from "../_shared/email-kick.ts";
import { INVOICE_RENDERER_VERSION } from "../_shared/invoice-renderer.ts";
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';

const RequestSchema = z.object({
  order_id: z.string().uuid(),
  event_key: z.string().min(1).max(80),
  force: z.boolean().optional(),
  invoice_id: z.string().uuid().optional(),
  tracking_number: z.string().max(255).optional(),
  tracking_carrier: z.string().max(255).optional(),
  refund_amount: z.number().nonnegative().optional(),
  reason: z.string().max(10000).optional(),
  refund_pending: z.boolean().optional(),
  message_excerpt: z.string().max(10000).optional(),
});

const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });

type EventKey =
  | "order_received"
  | "payment_received"
  | "proof_ready"
  | "in_production"
  | "ready_for_collection"
  | "dispatched"
  | "completed"
  | "refunded"
  | "order_cancelled"
  | "invoice_sent"
  | "payment_request"
  | "new_message";


const SUBJECTS: Record<EventKey, (n: string, extra?: any) => string> = {
  order_received: (n) => `Order ${n} received — thank you!`,
  payment_received: (n) => `Payment received for order ${n}`,
  proof_ready: (n) => `Proof ready for order ${n}`,
  in_production: (n) => `Order ${n} is now in production`,
  ready_for_collection: (n) => `Order ${n} is ready for collection`,
  dispatched: (n) => `Order ${n} has been dispatched`,
  completed: (n) => `Order ${n} is complete`,
  refunded: (n) => `Refund processed for order ${n}`,
  order_cancelled: (n) => `Order ${n} has been cancelled`,
  invoice_sent: (n, e) => `${e?.invoiceLabel || "Invoice"} for order ${n}`,
  payment_request: (n) => `Payment request for order ${n}`,
  new_message: (n) => `New message on order ${n}`,
};


const HEADLINES: Record<EventKey, string> = {
  order_received: "Thanks for your order!",
  payment_received: "Payment received",
  proof_ready: "Your proof is ready to review",
  in_production: "Your order is now in production",
  ready_for_collection: "Your order is ready",
  dispatched: "Your order has been dispatched",
  completed: "Your order is complete",
  refunded: "A refund has been processed",
  order_cancelled: "Your order has been cancelled",
  invoice_sent: "Your invoice is attached",
  payment_request: "Payment required",
  new_message: "You have a new message",
};


const KIND_LABEL: Record<string, string> = {
  proforma: "Proforma Invoice",
  invoice: "Tax Invoice",
  credit_note: "Credit Note",
  receipt: "Receipt",
};

const BODIES: Record<EventKey, (ctx: any) => string> = {
  order_received: (c) =>
    `We've received your order <strong>${c.orderNo}</strong> for ${c.totalFmt}. ${
      c.unpaid ? `Please pay via EFT using the banking details below — use <strong>${c.orderNo}</strong> as your reference.` : "Your payment has been recorded."
    }${c.hasProforma ? `<br><br>Your proforma invoice (<strong>${c.invoiceNumber}</strong>) is attached for your records.` : ""}`,
  payment_received: (c) =>
    `We've received your payment of ${c.totalFmt} for order <strong>${c.orderNo}</strong>. We'll get started right away.` +
    (c.hasAttachment ? `<br><br>Your ${c.invoiceLabel.toLowerCase()} (<strong>${c.invoiceNumber}</strong>) is attached for your records.` : ""),

  proof_ready: (c) => `A proof for order <strong>${c.orderNo}</strong> is ready for your review. Please log in to approve it.`,
  in_production: (c) => `Order <strong>${c.orderNo}</strong> has moved into production. We'll let you know when it's ready.`,
  ready_for_collection: (c) => `Order <strong>${c.orderNo}</strong> is ready for collection from our store.`,
  dispatched: (c) => `Order <strong>${c.orderNo}</strong> is on its way. ${c.deliveryLine ?? ""}`,
  completed: (c) => `Order <strong>${c.orderNo}</strong> is complete. Thank you for your business!`,
  refunded: (c) => `A refund of ${c.refundFmt ?? c.totalFmt} has been processed for order <strong>${c.orderNo}</strong>.`,
  order_cancelled: (c) =>
    `Order <strong>${c.orderNo}</strong> has been cancelled.${c.reason ? ` Reason: ${c.reason}.` : ""}${
      c.refundPending ? " Any payment received will be refunded separately." : ""
    } If you have any questions, please get in touch.`,
  invoice_sent: (c) =>
    `Please find your <strong>${c.invoiceLabel}</strong> (<strong>${c.invoiceNumber}</strong>) for order <strong>${c.orderNo}</strong> attached.` +
    `<br><br>Total: <strong>${c.totalFmt}</strong>` +
    (c.unpaid ? `<br>Amount due: <strong>${c.amountDueFmt}</strong>` : "") +
    (c.unpaid ? `<br><br>Please pay via EFT using <strong>${c.orderNo}</strong> as your reference.` : ""),
  payment_request: (c) =>
    `A payment of <strong>${c.amountDueFmt}</strong> is due for order <strong>${c.orderNo}</strong>.` +
    (c.hasAttachment ? `<br><br>Your proforma invoice (<strong>${c.invoiceNumber}</strong>) is attached.` : "") +
    `<br><br>Please pay via EFT using <strong>${c.orderNo}</strong> as your reference.`,
  new_message: (c) =>
    `You have a new message on order <strong>${c.orderNo}</strong>.` +
    (c.messageExcerpt ? `<br><br><em>"${c.messageExcerpt}"</em>` : "") +
    `<br><br>Open your order to reply.`,
};


const DEFAULT_ORIGIN = "https://document-centre.com";

function resolveTenantOrigin(tenant: any): string {
  const raw = (tenant?.custom_domain as string | undefined)?.trim();
  if (!raw) return DEFAULT_ORIGIN;
  const stripped = raw.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!stripped) return DEFAULT_ORIGIN;
  return `https://${stripped}`;
}

function absolutiseUrl(url: string | undefined | null, origin: string = DEFAULT_ORIGIN): string | undefined {
  if (!url) return undefined;
  const trimmed = String(url).trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("data:")) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("/")) return `${origin}${trimmed}`;
  return `${origin}/${trimmed}`;
}

// Many email clients (Gmail in particular) strip or fail to render SVG
// <img> tags. Pick an email-safe raster logo URL: prefer an explicit
// `email_logo_url` branding setting (PNG/JPG/WebP); otherwise use the main
// logo only if it's already a raster format. SVG-only logos fall back to
// the portal name as text rather than a broken/proxied image.
function pickEmailLogo(branding: any, origin: string): string | undefined {
  const isRaster = (u: string) => /\.(png|jpe?g|webp|gif)(\?|$)/i.test(u);
  const emailLogo = absolutiseUrl(branding.email_logo_url as string | undefined, origin);
  if (emailLogo && isRaster(emailLogo)) return emailLogo;
  const main = absolutiseUrl(branding.logo_url as string | undefined, origin);
  if (main && isRaster(main)) return main;
  return undefined;
}

/**
 * Parse a Supabase Storage public URL into {bucket, path} so the dispatcher
 * can fetch and inline it as a CID attachment — avoids exposing the raw
 * supabase.co host in the email's <img src>.
 */
function parseStorageRef(url: string | undefined): { bucket: string; path: string } | null {
  if (!url) return null;
  const m = url.match(/\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+?)(?:\?.*)?$/i);
  if (!m) return null;
  return { bucket: m[1], path: decodeURIComponent(m[2]) };
}

function inferContentType(url: string): string {
  const u = url.toLowerCase().split("?")[0];
  if (u.endsWith(".png")) return "image/png";
  if (u.endsWith(".jpg") || u.endsWith(".jpeg")) return "image/jpeg";
  if (u.endsWith(".webp")) return "image/webp";
  if (u.endsWith(".gif")) return "image/gif";
  return "application/octet-stream";
}

function renderHtml(opts: {
  branding: any;
  tenant: any;
  branch: any;
  bank: any;
  event: EventKey;
  ctx: any;
  ctaUrl?: string;
  /** When true, render the logo as <img src="cid:tenant-logo"> instead of an https URL */
  inlineLogoCid?: string;
}) {
  const primary = (opts.branding.primary_color as string) || "#1a1a2e";
  const portalName = (opts.branding.portal_name as string) || opts.tenant.trading_name || opts.tenant.name;
  const origin = resolveTenantOrigin(opts.tenant);
  const logoUrl = pickEmailLogo(opts.branding, origin);
  const logoSrc = opts.inlineLogoCid ? `cid:${opts.inlineLogoCid}` : logoUrl;
  const headline = HEADLINES[opts.event];
  const body = BODIES[opts.event](opts.ctx);
  const showBank =
    ((opts.event === "order_received" && opts.ctx.unpaid) ||
      opts.event === "payment_request" ||
      (opts.event === "invoice_sent" && opts.ctx.unpaid)) &&
    (opts.bank.bank_name || opts.bank.account_number);
  const bankBlock = showBank
    ? `<table style="margin-top:18px;border:1px solid #e5e7eb;border-radius:8px;border-collapse:separate;width:100%">
        <tr><td style="padding:12px 14px"><strong style="display:block;margin-bottom:6px;font-size:13px">Banking details (EFT)</strong>
          <div style="font-size:13px;line-height:1.6;color:#374151">
            ${opts.bank.bank_name ? `Bank: ${opts.bank.bank_name}<br>` : ""}
            ${opts.bank.account_name ? `Account name: ${opts.bank.account_name}<br>` : ""}
            ${opts.bank.account_number ? `Account no: ${opts.bank.account_number}<br>` : ""}
            ${opts.bank.branch_code ? `Branch code: ${opts.bank.branch_code}<br>` : ""}
            <strong>Reference: ${opts.ctx.orderNo}</strong>
          </div>
        </td></tr>
       </table>`
    : "";
  const cta = opts.ctaUrl
    ? `<p style="margin:22px 0"><a href="${opts.ctaUrl}" style="background:${primary};color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-size:14px;display:inline-block">View order</a></p>`
    : "";

  const footerName = opts.branch?.name || opts.tenant.legal_name || opts.tenant.name;
  const footerEmail =
    opts.branch?.email ||
    opts.branch?.billing_email ||
    opts.branch?.accounts_email ||
    opts.tenant.support_email;
  const footerPhone = opts.branch?.phone || opts.tenant.support_phone;

  if (isDocumentCentreTenant(opts.tenant.id)) {
    return renderDocumentCentreEmail({
      heading: headline, preheader: `${headline} — ${opts.ctx.orderNo}`,
      bodyHtml: `<p>${body}</p>${bankBlock}`,
      ctaLabel: opts.event === "proof_ready" ? "Review your proof" : opts.event === "new_message" ? "Read your message" : "View your order",
      ctaUrl: opts.ctaUrl, logoUrl: logoSrc,
      footerHtml: `${emailEscape(footerName || "Document Centre")}${footerEmail ? ` · <a href="mailto:${emailEscape(footerEmail)}">${emailEscape(footerEmail)}</a>` : ""}${footerPhone ? ` · ${emailEscape(footerPhone)}` : ""}`,
    });
  }

  return `<!doctype html><html><body style="margin:0;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f7f9;padding:24px 0">
      <tr><td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.05)">
          <tr><td style="background:#ffffff;padding:18px 24px;border-bottom:1px solid #f0f1f4">
            ${logoSrc ? `<img src="${logoSrc}" alt="${portalName}" width="140" style="width:140px;max-width:140px;height:auto;display:block;border:0;outline:none;text-decoration:none">` : `<div style="color:${primary};font-size:18px;font-weight:600">${portalName}</div>`}
          </td></tr>
          <tr><td style="padding:28px 28px 8px">
            <h1 style="margin:0 0 12px;font-size:20px;color:#111827">${headline}</h1>
            <p style="margin:0;font-size:14px;line-height:1.6;color:#374151">${body}</p>
            ${cta}
            ${bankBlock}
          </td></tr>
          <tr><td style="padding:18px 28px 28px;font-size:12px;color:#6b7280;border-top:1px solid #f0f1f4;margin-top:18px">
            <p style="margin:0">${footerName}${footerEmail ? ` &middot; <a href="mailto:${footerEmail}" style="color:${primary}">${footerEmail}</a>` : ""}${footerPhone ? ` &middot; ${footerPhone}` : ""}</p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !serviceKey || !anonKey) return json({ error: "Email service not configured" }, 500);
    const admin = createClient(url, serviceKey);

    const parsed = RequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    const body = parsed.data;
    const { order_id, event_key, force = false, invoice_id } = body || {};
    if (!order_id || !event_key) return json({ error: "order_id and event_key required" }, 400);

    const eventKey = event_key as EventKey;
    if (!SUBJECTS[eventKey]) return json({ error: `Unknown event_key: ${event_key}` }, 400);

    // Idempotency
    if (!force) {
      const { data: existing } = await admin
        .from("email_outbox")
        .select("id")
        .eq("related_type", "order")
        .eq("related_id", order_id)
        .eq("status", "sent")
        .contains("metadata", { event_key: eventKey })
        .maybeSingle();
      if (existing) return json({ success: true, skipped: true, reason: "already_sent" });
    }

    const { data: order, error: oErr } = await admin
      .from("orders")
      .select("*")
      .eq("id", order_id)
      .single();
    if (oErr || !order) return json({ error: "Order not found" }, 404);

    // Auth guard: caller must be either service-role (internal pg_net path)
    // OR an authenticated staff member with branch-scoped access to this order.
    {
      const authHeader = req.headers.get("Authorization") ?? "";
      const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      const isServiceRole = bearer && bearer === serviceKey;
      if (!isServiceRole) {
        if (!authHeader) return json({ error: "Unauthorized" }, 401);
        const userClient = createClient(url, anonKey, {
          global: { headers: { Authorization: authHeader } },
        });
        const { data: u } = await userClient.auth.getUser();
        const userId = u?.user?.id;
        if (!userId) return json({ error: "Unauthorized" }, 401);

        // A print partner may leave internal notes, but must never trigger
        // the customer-facing new-message email directly.
        const { data: productionOnly, error: productionError } = await userClient.rpc(
          "user_is_production_only",
          { p_tenant_id: (order as any).tenant_id },
        );
        if (productionError) return json({ error: "Could not verify order permissions" }, 403);
        if (productionOnly === true && eventKey === "new_message") {
          return json({ error: "Print partners cannot send customer messages" }, 403);
        }

        const { data: roles } = await admin
          .from("user_roles").select("role").eq("user_id", userId);
        const isPlatformAdmin = (roles ?? []).some((r: any) => r.role === "platform_admin");
        if (!isPlatformAdmin) {
          const { data: memberships } = await admin
            .from("tenant_memberships")
            .select("role, branch_id")
            .eq("profile_id", userId)
            .eq("tenant_id", (order as any).tenant_id)
            .eq("is_active", true);
          const allowed = (memberships ?? []).some((m: any) => {
            if (!["owner","admin","sales","production","accounts","branch_manager","store_operator"].includes(m.role)) return false;
            if (m.branch_id == null) return true;
            return (order as any).branch_id != null && m.branch_id === (order as any).branch_id;
          });
          if (!allowed) return json({ error: "Forbidden" }, 403);
        }
      }
    }

    if (!order.customer_email) return json({ success: true, skipped: true, reason: "no_email" });
    // Skip only synthetic demo recipients (the seeded throwaway addresses). Real
    // customer addresses on demo tenants should still receive their order emails.
    if (/@demo\.document-centre\.com$/i.test(order.customer_email)) {
      return json({ success: true, skipped: true, reason: "synthetic_demo_recipient" });
    }

    // Resolve invoice to attach for events that should include a PDF.
    // Events that carry an attachment:
    //   - invoice_sent: explicit invoice_id passed in
    //   - order_received: proforma (passed in by order-engine)
    //   - payment_received: latest paid invoice/receipt
    //   - payment_request: latest proforma (auto-generate if none exists)
    let invoice: any = null;
    const ATTACH_EVENTS = new Set<EventKey>([
      "invoice_sent",
      "order_received",
      "payment_received",
      "payment_request",
    ]);

    if (ATTACH_EVENTS.has(eventKey)) {
      if (invoice_id) {
        const { data: inv } = await admin.from("order_invoices").select("*").eq("id", invoice_id)
          .eq("order_id", order_id).eq("tenant_id", order.tenant_id).single();
        if (!inv) return json({ error: "Invoice not found for this order" }, 404);
        invoice = inv;
      } else {
        // Auto-resolve the most appropriate invoice for this order/event.
        let preferredKinds: string[] = [];
        if (eventKey === "payment_received") preferredKinds = ["receipt", "invoice"];
        else if (eventKey === "payment_request") preferredKinds = ["proforma"];
        else if (eventKey === "order_received") preferredKinds = ["proforma"];

        if (preferredKinds.length) {
          const { data: invRow } = await admin
            .from("order_invoices")
            .select("*")
            .eq("order_id", order_id)
            .in("kind", preferredKinds)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          invoice = invRow;

          // No proforma yet for a payment_request → generate one now.
          if (!invoice && eventKey === "payment_request") {
            try {
              const genRes = await fetch(
                `${url}/functions/v1/generate-invoice-pdf`,
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: req.headers.get("Authorization") || `Bearer ${serviceKey}`,
                  },
                  body: JSON.stringify({ order_id, kind: "proforma" }),
                },
              );
              if (genRes.ok) {
                const genData = await genRes.json().catch(() => null);
                const newId = (genData as any)?.invoice_id;
                if (newId) {
                  const { data: inv } = await admin
                    .from("order_invoices")
                    .select("*")
                    .eq("id", newId)
                    .single();
                  invoice = inv;
                }
              }
            } catch (e) {
              console.error("auto-generate proforma failed:", e);
            }
          }
        }
      }

      // The attached PDF may have been rendered by an older layout (before a
      // wording/VAT change). Re-render in place so the customer never receives
      // a stale document. Best-effort — a failure keeps the existing file.
      if (
        invoice &&
        ["invoice", "proforma"].includes(String((invoice as any).kind)) &&
        Number((invoice as any).renderer_version ?? 0) < INVOICE_RENDERER_VERSION
      ) {
        try {
          const refreshRes = await fetch(
            `${url}/functions/v1/generate-invoice-pdf`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${serviceKey}`,
              },
              body: JSON.stringify({ invoice_id: (invoice as any).id }),
            },
          );
          if (refreshRes.ok) {
            const { data: fresh } = await admin
              .from("order_invoices")
              .select("*")
              .eq("id", (invoice as any).id)
              .single();
            if (fresh) invoice = fresh;
          } else {
            console.error(
              "[send-order-email] invoice refresh failed:",
              refreshRes.status,
              await refreshRes.text().catch(() => ""),
            );
          }
        } catch (e) {
          console.error("[send-order-email] invoice refresh threw:", e);
        }
      }
    }




    const [{ data: tenant }, { data: settings }, { data: addresses }, { data: branchRow }, { data: branchPrivate }] = await Promise.all([
      admin.from("tenants").select("*").eq("id", order.tenant_id).single(),
      admin.from("tenant_settings").select("*").eq("tenant_id", order.tenant_id),
      admin.from("order_addresses").select("*").eq("order_id", order_id),
      order.branch_id
        ? admin.from("branches").select("name, email, phone").eq("id", order.branch_id).maybeSingle()
        : Promise.resolve({ data: null }),
      order.branch_id
        ? admin.from("branch_private" as any).select("billing_email, accounts_email").eq("branch_id", order.branch_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const branch = branchRow ? { ...branchRow, ...((branchPrivate as any) ?? {}) } : null;

    const branding: any = {}, notif: any = {}, bank: any = {};
    (settings || []).forEach((s: any) => {
      if (s.category === "branding") branding[s.setting_key] = s.setting_value;
      if (s.category === "notifications") notif[s.setting_key] = s.setting_value;
      if (s.category === "payments") bank[s.setting_key] = s.setting_value;
    });

    // For standard events, check notification enable/disable settings
    const enabledMap: Record<string, string> = {
      order_received: "order_confirmation",
      payment_received: "payment_received",
      proof_ready: "proof_ready",
      in_production: "in_production",
      ready_for_collection: "ready_for_collection",
      dispatched: "order_dispatched",
      completed: "order_completed",
      refunded: "refunded",
      order_cancelled: "order_cancelled",
    };
    const settingKey = enabledMap[eventKey];
    if (settingKey && notif[settingKey] === false) {
      return json({ success: true, skipped: true, reason: "tenant_disabled" });
    }

    const fmtMoney = (n: number) =>
      new Intl.NumberFormat("en-ZA", { style: "currency", currency: order.currency || "ZAR" }).format(Number(n) || 0);

    const delivery = (addresses || []).find((a: any) => a.address_type === "delivery");
    const shipLine = delivery?.line1
      ? `Shipping to ${[delivery.line1, delivery.suburb, delivery.city].filter(Boolean).join(", ")}.`
      : "";
    // For dispatched emails, prefer tracking info (from request body or order columns)
    const trackingNumber = body.tracking_number || (order as any).tracking_number || "";
    const trackingCarrier = body.tracking_carrier || (order as any).tracking_carrier || "";
    const trackingLine = trackingNumber
      ? `${trackingCarrier ? trackingCarrier + " " : ""}Tracking number: <strong>${trackingNumber}</strong>.`
      : "";
    const deliveryLine = eventKey === "dispatched"
      ? [shipLine, trackingLine].filter(Boolean).join(" ")
      : shipLine;

    const invoiceLabel = invoice ? (KIND_LABEL[invoice.kind] || invoice.kind) : "Invoice";

    const ctx = {
      orderNo: order.order_number || order.id.slice(0, 8),
      totalFmt: fmtMoney(order.total_amount),
      unpaid: order.payment_status === "unpaid",
      amountDueFmt: fmtMoney(order.amount_due),
      deliveryLine,
      refundFmt: body.refund_amount != null ? fmtMoney(body.refund_amount) : undefined,
      reason: body.reason || undefined,
      refundPending: body.refund_pending === true,
      invoiceLabel,
      invoiceNumber: invoice?.invoice_number || "",
      hasProforma: eventKey === "order_received" && !!invoice?.storage_path,
      hasAttachment: !!invoice?.storage_path,
      messageExcerpt: typeof body.message_excerpt === "string" ? body.message_excerpt : "",


    };

    const subject = SUBJECTS[eventKey](ctx.orderNo, ctx);
    const tenantOrigin = resolveTenantOrigin(tenant);
    const hasCustomDomain = tenantOrigin !== DEFAULT_ORIGIN;
    const ctaUrl =
      eventKey === "invoice_sent"
        ? undefined
        : hasCustomDomain
        ? `${tenantOrigin}/orders/${order_id}`
        : tenant?.slug
        ? `${DEFAULT_ORIGIN}/t/${tenant.slug}/orders/${order_id}`
        : undefined;
    // Inline the logo as a CID attachment when we can resolve it from Supabase
    // Storage — avoids exposing the raw supabase.co URL in the email body.
    const logoUrlRaw = pickEmailLogo(branding, tenantOrigin);
    const logoRef = parseStorageRef(logoUrlRaw);
    const LOGO_CID = "tenant-logo";
    const inlineLogoCid = logoRef ? LOGO_CID : undefined;

    const html = renderHtml({ branding, tenant, branch, bank, event: eventKey, ctx, ctaUrl, inlineLogoCid });

    // Sender name: explicit notification override wins; otherwise leave null so
    // the dispatcher falls back to the selected email account's `from_name`
    // (e.g. branch admin's "Orders mailbox" / "PostNet Test Store"). Only fall
    // back to branch/tenant trading names if no email account name is available.
    const senderName = (notif.sender_name as string) || null;
    const senderEmail = (notif.sender_email as string) || null;

    const attachments: Array<any> = [];
    if (eventKey === "invoice_sent" && (!invoice?.storage_bucket || !invoice?.storage_path)) {
      return json({ error: "Invoice PDF is not available to send" }, 400);
    }
    if (ATTACH_EVENTS.has(eventKey) && invoice?.storage_bucket && invoice?.storage_path) {
      attachments.push({
        filename: `${invoice.invoice_number || "invoice"}.pdf`,
        storage_bucket: invoice.storage_bucket,
        storage_path: invoice.storage_path,
        content_type: "application/pdf",
      });
    }
    if (logoRef) {
      attachments.push({
        filename: logoRef.path.split("/").pop() || "logo",
        storage_bucket: logoRef.bucket,
        storage_path: logoRef.path,
        content_type: inferContentType(logoUrlRaw || ""),
        content_id: LOGO_CID,
        inline: true,
      });
    }


    const queuedEmail = await enqueueEmail(admin, {
      tenant_id: order.tenant_id,
      branch_id: order.branch_id ?? null,
      app_id: order.app_id,
      to: order.customer_email,
      subject,
      html,
      from_name: senderName,
      from_email: senderEmail ?? undefined,
      reply_to: tenant?.support_email ?? null,
      category: "order",
      related_type: "order",
      related_id: order_id,
      metadata: { event_key: eventKey, order_number: ctx.orderNo, ...(invoice?.id ? { invoice_id: invoice.id } : {}) },
      attachments: attachments.length ? attachments : undefined,
    });

    // Kick the Cloud Run email worker so the email goes out within ~1s.
    kickEmailWorker();


    return json({ success: true, queued: true, email_outbox_id: queuedEmail.id });
  } catch (e) {
    if (e instanceof EmailNotConfiguredError) {
      console.warn("send-order-email skipped: sender not configured", { scope: e.scope, tenant_id: e.tenant_id, branch_id: e.branch_id });
      return json({
        error: "EMAIL_NOT_CONFIGURED",
        scope: e.scope,
        tenant_id: e.tenant_id,
        branch_id: e.branch_id,
        message: e.message,
      }, 200);
    }
    console.error("send-order-email error:", e);
    return json({ error: (e as Error).message }, 500);
  }
});
