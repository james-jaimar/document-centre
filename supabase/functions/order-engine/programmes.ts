import { z } from "npm:zod@3.25.76";
import { assertBookshelfPdf } from "./bookshelf-rules.ts";
import { buildSnapshot, normalisePackingPrices, normalisePlan, type ShelfFacts } from "../_shared/programme-rules.ts";

/**
 * Build a Pack: submit a draft programme. Quantities, packing charges and the
 * frozen summary are worked out here, never taken from the browser. Print prices
 * are the customer's on-screen estimate and are stored as such.
 */
export async function programmeOperation(admin: any, actor: { id: string; is_anonymous?: boolean }, payload: any) {
  const parsed = z.object({
    tenant_id: z.string().uuid(), id: z.string().uuid(), operation: z.literal("submit"),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    estimates: z.record(z.unknown()).optional(),
  }).safeParse(payload);
  if (!parsed.success) throw new Error("Invalid programme submission");
  payload = parsed.data;
  const tenantId = payload.tenant_id;
  if (typeof tenantId !== "string" || typeof payload.id !== "string") throw new Error("Missing programme");
  if (payload.operation !== "submit") throw new Error("Unknown programme operation");
  if (actor.is_anonymous) throw new Error("Sign in to submit a programme");
  const [{ data: enabled, error: settingError }, { data: membership, error: membershipError }] = await Promise.all([
    admin.rpc("build_a_pack_enabled", { p_tenant_id: tenantId }),
    admin.from("tenant_memberships").select("id").eq("tenant_id", tenantId).eq("profile_id", actor.id).eq("is_active", true).limit(1),
  ]);
  if (settingError || membershipError) throw new Error("Could not check Build a Pack access");
  if (enabled !== true) throw new Error("Build a Pack is not available in this shop");
  if (!membership?.length) throw new Error("No active membership for this shop");

  const { data: row, error } = await admin.from("print_programmes").select("*").eq("id", payload.id).eq("tenant_id", tenantId).eq("profile_id", actor.id).single();
  if (error || !row) throw new Error("Programme not found");
  // A retry after a slow response must return the same programme, never a second one.
  if (row.status === "submitted") return { id: row.id, programme_number: row.programme_number };
  if (row.status !== "draft") throw new Error("This programme can no longer be submitted");

  const plan = normalisePlan(row.plan);
  const shelfIds = [...new Set(plan.documents.map((d) => d.bookshelf_item_id).filter(Boolean))];
  const [shelfRows, setting, profile] = await Promise.all([
    shelfIds.length
      ? admin.from("bookshelf_items").select("id,sku,revision,snapshot").in("id", shelfIds).eq("tenant_id", tenantId).eq("profile_id", actor.id).is("archived_at", null)
      : Promise.resolve({ data: [], error: null }),
    admin.from("tenant_settings").select("setting_value").eq("tenant_id", tenantId).eq("category", "build_a_pack").eq("setting_key", "packing_prices").maybeSingle(),
    admin.from("profiles").select("display_name,first_name,last_name,email,phone").eq("id", actor.id).maybeSingle(),
  ]);
  if (shelfRows.error || setting.error) throw new Error("Could not load this programme's documents");
  const shelf: Record<string, ShelfFacts & { revision: number }> = {};
  for (const item of shelfRows.data ?? []) {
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
    currency: typeof payload.currency === "string" ? payload.currency : "ZAR",
    plan, shelf, prices: normalisePackingPrices(setting.data?.setting_value),
    estimates: payload.estimates && typeof payload.estimates === "object" ? payload.estimates : {},
  });
  // Freeze each selected print specification and file version beside the summary.
  // This is a submission, not a placed order; production still uses existing order gates.
  for (const doc of snapshot.documents) {
    const source = (shelfRows.data ?? []).find((item: any) => item.id === doc.bookshelf_item_id);
    (doc as any).source_snapshot = source.snapshot;
  }
  // Only a draft can flip; the database trigger issues the number and freezes the row.
  const { data: saved, error: saveError } = await admin.from("print_programmes")
    .update({ status: "submitted", snapshot, plan }).eq("id", row.id).eq("status", "draft").eq("updated_at", row.updated_at).select("id,programme_number");
  if (saveError) throw new Error("Could not submit this programme");
  if (!saved?.length) {
    const { data: again } = await admin.from("print_programmes").select("id,programme_number,status").eq("id", row.id).single();
    if (again?.status === "submitted") return { id: again.id, programme_number: again.programme_number };
    throw new Error("This programme changed in another window. Reload it before submitting.");
  }
  return saved[0];
}
