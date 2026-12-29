import { companyMemberships } from "../_shared/company-library-access.ts";
import { shelfAccess } from "../_shared/company-library-rules.ts";
import { z } from "npm:zod@3.25.76";
import { assertBookshelfPdf } from "./bookshelf-rules.ts";
import {
  buildSnapshot, normalisePackingPrices, normalisePlan, orderPacking, programmeOrderPlan,
  type PackingLine, type ShelfFacts,
} from "../_shared/programme-rules.ts";
import type { ConsignmentInput } from "./consignments.ts";

const money = (n: number) => Math.round(n * 100) / 100;

async function assertAccess(admin: any, actorId: string, tenantId: string) {
  const [{ data: enabled, error: settingError }, { data: membership, error: membershipError }] = await Promise.all([
    admin.rpc("build_a_pack_enabled", { p_tenant_id: tenantId }),
    admin.from("tenant_memberships").select("id").eq("tenant_id", tenantId).eq("profile_id", actorId).eq("is_active", true).limit(1),
  ]);
  if (settingError || membershipError) throw new Error("Could not check Build a Pack access");
  if (enabled !== true) throw new Error("Build a Pack is not available in this shop");
  if (!membership?.length) throw new Error("No active membership for this shop");
}

async function packingPrices(admin: any, tenantId: string) {
  const { data, error } = await admin.from("tenant_settings").select("setting_value").eq("tenant_id", tenantId).eq("category", "build_a_pack").eq("setting_key", "packing_prices").maybeSingle();
  if (error) throw new Error("Could not load this shop's packing prices");
  return normalisePackingPrices(data?.setting_value);
}

/**
 * Freeze a draft: quantities, packing charges and the summary are worked out
 * here, never taken from the browser. The database trigger issues the number.
 */
async function freeze(admin: any, row: any, actorId: string, tenantId: string, input: { currency: string; estimates: Record<string, unknown> }) {
  const memberships = await companyMemberships(admin,actorId,tenantId);
  const plan = normalisePlan(row.plan);
  const shelfIds = [...new Set(plan.documents.map((d) => d.bookshelf_item_id).filter(Boolean))];
  const [shelfRows, prices, profile] = await Promise.all([
    shelfIds.length
      ? admin.from("bookshelf_items").select("id,sku,revision,snapshot,profile_id,company_id").in("id", shelfIds).eq("tenant_id", tenantId).is("archived_at", null)
      : Promise.resolve({ data: [], error: null }),
    packingPrices(admin, tenantId),
    admin.from("profiles").select("display_name,first_name,last_name,email,phone").eq("id", actorId).maybeSingle(),
  ]);
  if (shelfRows.error) throw new Error("Could not load this programme's documents");
  const shelf: Record<string, ShelfFacts & { revision: number }> = {};
  for (const item of shelfRows.data ?? []) {
    if (!shelfAccess(item,actorId,memberships)) throw new Error("A programme book is not available to this company");
    assertBookshelfPdf(item.snapshot);
    const options = item.snapshot?.spec?.selected_options ?? {};
    shelf[item.id] = {
      revision: item.revision, sku: item.sku || null, product_name: String(item.snapshot?.product_name ?? ""),
      page_count: Number(item.snapshot?.spec?.page_count) || 0,
      specs: Object.entries(options).filter(([, v]) => typeof v === "string" && v).map(([k, v]) => `${k}: ${v}`).slice(0, 30),
    };
  }
  const p = profile.data ?? {};
  const snapshot = buildSnapshot({
    name: row.name, reference: row.reference, needed_by: row.needed_by,
    customer: { name: p.display_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || "", email: p.email || "", phone: p.phone || "" },
    currency: input.currency, plan, shelf, prices, estimates: input.estimates,
  });
  // Freeze each selected print specification and file version beside the summary.
  for (const doc of snapshot.documents) {
    const source = (shelfRows.data ?? []).find((item: any) => item.id === doc.bookshelf_item_id);
    (doc as any).source_snapshot = source.snapshot;
  }
  // Only a draft can flip; the database trigger issues the number and freezes the row.
  const { data: saved, error: saveError } = await admin.from("print_programmes")
    .update({ status: "submitted", snapshot, plan }).eq("id", row.id).eq("status", "draft").eq("updated_at", row.updated_at).select("id,programme_number");
  if (saveError) throw new Error("Could not finalise this programme");
  if (!saved?.length) {
    const { data: again } = await admin.from("print_programmes").select("id,programme_number,status").eq("id", row.id).single();
    if (again?.status === "submitted") return { id: again.id as string, programme_number: again.programme_number as string };
    throw new Error("This programme changed in another window. Reload it and try again.");
  }
  return saved[0] as { id: string; programme_number: string };
}

/** Build a Pack: finalise a draft programme so it can be quoted. */
export async function programmeOperation(admin: any, actor: { id: string; is_anonymous?: boolean }, payload: any) {
  const parsed = z.object({
    tenant_id: z.string().uuid(), id: z.string().uuid(), operation: z.literal("submit"),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    estimates: z.record(z.unknown()).optional(),
  }).safeParse(payload);
  if (!parsed.success) throw new Error("Invalid programme submission");
  const input = parsed.data;
  if (actor.is_anonymous) throw new Error("Sign in to submit a programme");
  await assertAccess(admin, actor.id, input.tenant_id);
  const { data: row, error } = await admin.from("print_programmes").select("*").eq("id", input.id).eq("tenant_id", input.tenant_id).eq("profile_id", actor.id).single();
  if (error || !row) throw new Error("Programme not found");
  // A retry after a slow response must return the same programme, never a second one.
  if (row.status === "submitted") return { id: row.id, programme_number: row.programme_number };
  if (row.status !== "draft") throw new Error("This programme can no longer be submitted");
  return freeze(admin, row, actor.id, input.tenant_id, { currency: input.currency ?? "ZAR", estimates: input.estimates ?? {} });
}

export interface ProgrammeOrder {
  consignments: ConsignmentInput[];
  packingLines: PackingLine[];
  /** Finalises a draft (no-op once submitted) and returns what to stamp on the order. */
  finalise: () => Promise<{ programme_id: string; programme_number: string; programme_name: string }>;
}

/**
 * Build a Pack: check an order against its programme before anything is written.
 * The programme decides the copies per document, what goes to each location and
 * the packing charge; the browser only supplies the delivery price per location.
 */
export async function programmeOrderContext(
  admin: any, userId: string, tenantId: string, payload: any, validateAddress: (a: any) => string | null,
): Promise<{ error: string } | ProgrammeOrder> {
  const parsed = z.object({
    id: z.string().uuid(),
    packing_amount: z.number().finite().min(0),
    deliveries: z.array(z.object({
      location_id: z.string().min(1).max(80), fee: z.number().finite().min(0),
      method_label: z.string().max(120).nullish(), zone_code: z.string().max(60).nullish(), billable_kg: z.number().finite().nullish(),
    })).max(200),
  }).safeParse(payload.programme);
  if (!parsed.success) return { error: "Invalid programme order" };
  const input = parsed.data;
  const jobs: any[] = Array.isArray(payload.jobs) ? payload.jobs : [];
  const pricing = payload.pricing ?? {};
  try {
    await assertAccess(admin, userId, tenantId);
    const { data: row, error } = await admin.from("print_programmes").select("*").eq("id", input.id).eq("tenant_id", tenantId).eq("profile_id", userId).maybeSingle();
    if (error || !row) return { error: "Programme not found" };
    if (row.status !== "draft" && row.status !== "submitted") return { error: "This programme can no longer be ordered" };

    // One programme, one order. An order still held for online payment does not count.
    const { data: placed, error: placedError } = await admin.from("orders").select("order_number")
      .eq("tenant_id", tenantId).contains("metadata", { programme_id: row.id }).not("submitted_at", "is", null).neq("admin_status", "cancelled").limit(1);
    if (placedError) return { error: "Could not check this programme's orders" };
    if (placed?.length) return { error: `This programme was already ordered (${placed[0].order_number}). Copy it to order again.` };

    const plan = normalisePlan(row.plan);
    const ordered = programmeOrderPlan(plan, jobs.map((j) => ({ document_id: j?.programme_document_id, quantity: Number(j?.quantity) })));
    if ("error" in ordered) return ordered;

    const packing = orderPacking(plan, row.status === "submitted" ? row.snapshot?.packing : null, await packingPrices(admin, tenantId));
    if ("error" in packing) return packing;
    if (Math.abs(packing.total - input.packing_amount) > 0.01) return { error: "Packing prices have changed. Reload checkout to see the current total." };
    const jobsNet = jobs.reduce((s, j) => s + (Number(j?.net_price) || 0), 0);
    if (Math.abs(money(jobsNet + packing.total) - Number(pricing.subtotal ?? NaN)) > 0.01) return { error: "The order total does not match this programme. Reload checkout and try again." };

    const fees = new Map(input.deliveries.map((d) => [d.location_id, d]));
    const email = String(payload.customer?.email ?? "");
    const consignments: ConsignmentInput[] = [];
    for (const c of ordered.consignments) {
      const fee = fees.get(c.location_id);
      if (!fee) return { error: `Delivery to ${c.name} has not been priced. Reload checkout and try again.` };
      const address = { ...c.address, email };
      const message = validateAddress(address);
      if (message) return { error: `${c.name}: ${message}` };
      consignments.push({
        source_address_id: null, address,
        allocations: c.allocations.map((a) => ({ line_no: a.line_no, quantity: a.quantity, product_name: a.product_name })),
        delivery_amount: money(fee.fee), method_label: fee.method_label ?? null, zone_code: fee.zone_code ?? null, billable_kg: fee.billable_kg ?? null,
      });
    }
    const feeSum = consignments.reduce((s, c) => s + c.delivery_amount, 0);
    if (Math.abs(feeSum - Number(pricing.delivery_amount ?? 0)) > 0.01) return { error: "Delivery fees per location do not add up to the delivery total. Reload checkout and try again." };

    return {
      consignments, packingLines: packing.lines,
      finalise: async () => {
        if (row.status === "submitted") return { programme_id: row.id, programme_number: row.programme_number, programme_name: row.name };
        // The frozen record carries the prices actually charged on this order.
        const estimates = Object.fromEntries(jobs.filter((j) => Number(j.quantity) > 0 && Number(j.net_price) > 0)
          .map((j) => [j.programme_document_id, { unit: Number(j.net_price) / Number(j.quantity), total: Number(j.net_price) }]));
        const currency = /^[A-Z]{3}$/.test(String(pricing.currency)) ? String(pricing.currency) : "ZAR";
        const frozen = await freeze(admin, row, userId, tenantId, { currency, estimates });
        return { programme_id: frozen.id, programme_number: frozen.programme_number, programme_name: row.name };
      },
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not check this programme" };
  }
}

/** One adjustment line per packing charge, so order totals and invoices show it. */
export function packingAdjustmentRows(orderId: string, userId: string | null, programmeId: string, lines: PackingLine[]) {
  return lines.filter((l) => (l.total ?? 0) > 0).map((l) => ({
    order_id: orderId, created_by: userId, amount: l.total,
    description: `Packing — ${l.description}: ${l.pack_name || "pack"}`.slice(0, 200),
    metadata: { programme_id: programmeId, programme_packing: true, pack_id: l.pack_id, quantity: l.quantity, per_pack: l.per_pack, setup: l.setup },
  }));
}
