import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useBranch } from "@/contexts/BranchContext";
import { useRegionalPricing } from "@/hooks/useRegionalPricing";
import { useCurrencyConverter } from "@/hooks/useCurrencyProfiles";
import { getOrCreateCartId } from "@/hooks/useCart";
import { useSaveCartAsQuote } from "@/hooks/useQuotes";
import { useProgrammeActions, type Programme } from "@/hooks/useProgrammes";
import { resolveOrderItemWeight, toSpecWeight } from "@/lib/weight/itemWeight";
import { invalidateUserOrderCaches } from "@/lib/queryInvalidation";
import { cartLines, quoteProgrammeDelivery } from "@/lib/programmes/ordering";
import { orderPacking, programmeOrderPlan, rollUp, type PackingPrices, type PriceEstimate } from "@/lib/programmes/rules";

export interface ProgrammeOrderInput {
  programme: Programme;
  /** Current price per document from the shop's price list (or the frozen quote prices). */
  estimates: Record<string, PriceEstimate | null | undefined>;
  /** Current saved version of each bookshelf document, by bookshelf id. */
  shelfRevisions: Record<string, number>;
  packingPrices: PackingPrices;
}

async function engine(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("order-engine", { body });
  if (error) {
    let detail = error.message;
    try { const result = await (error as any).context?.json(); detail = result?.error || detail; } catch { /* keep the original message */ }
    throw new Error(detail);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

async function removeCartItems(cartId: string) {
  const { data: old } = await supabase.from("order_items").select("id").eq("order_id", cartId);
  const ids = (old ?? []).map((i) => i.id);
  if (!ids.length) return;
  const { data: docs } = await supabase.from("documents").select("file_path").in("order_item_id", ids);
  const paths = (docs ?? []).map((d) => d.file_path).filter(Boolean) as string[];
  await supabase.from("document_sections").delete().in("order_item_id", ids);
  await supabase.from("documents").delete().in("order_item_id", ids);
  if (paths.length) { const { deleteFromS3 } = await import("@/lib/s3Storage"); try { await deleteFromS3(paths); } catch { /* orphaned copies are cleaned up later */ } }
  const { error } = await supabase.from("order_items").delete().in("id", ids);
  if (error) throw error;
}

/** The order and quote made from a programme, if any. */
export function useProgrammeLinks(programmeId: string | undefined, scope: "customer" | "staff" = "customer") {
  const { tenantId } = useTenantContext();
  const { user } = useAuth();
  return useQuery({
    queryKey: ["programme-links", tenantId, programmeId, scope, user?.id],
    enabled: !!tenantId && !!programmeId && !!user,
    queryFn: async () => {
      let orders = supabase.from("orders").select("id, order_number, admin_status, customer_status, total_amount, currency, submitted_at")
        .eq("tenant_id", tenantId!).contains("metadata", { programme_id: programmeId }).not("submitted_at", "is", null).order("submitted_at", { ascending: false }).limit(5);
      let quotes = supabase.from("quotes").select("id, quote_number, quote_status, valid_until, total_amount, currency, created_at")
        .eq("tenant_id", tenantId!).contains("metadata", { programme_id: programmeId }).order("created_at", { ascending: false }).limit(5);
      if (scope === "customer") { orders = orders.eq("user_id", user!.id); quotes = quotes.eq("customer_profile_id", user!.id); }
      const [o, q] = await Promise.all([orders, quotes]);
      if (o.error) throw o.error;
      if (q.error) throw q.error;
      const order = (o.data ?? []).find((x: any) => x.admin_status !== "cancelled") ?? null;
      const quote = (q.data ?? []).find((x: any) => x.quote_status === "active" || x.quote_status === "approved") ?? (q.data ?? [])[0] ?? null;
      return { order, quote } as { order: any | null; quote: any | null };
    },
  });
}

/**
 * Build a Pack → cart. A programme is ordered and quoted through the shop's
 * normal cart, checkout and quotes: each document goes in once at its combined
 * copy count, and the cart is marked as belonging to the programme.
 */
export function useProgrammeOrdering() {
  const { user } = useAuth();
  const { tenantId, appId } = useTenantContext();
  const { activeBranch } = useBranch();
  const { region, baseCurrency } = useRegionalPricing();
  const currency = region?.currency_code ?? "ZAR";
  const { convert: convertFromBase } = useCurrencyConverter(currency, baseCurrency);
  const { submit } = useProgrammeActions();
  const saveCartAsQuote = useSaveCartAsQuote();
  const qc = useQueryClient();
  const [progress, setProgress] = useState("");

  const load = async ({ programme, estimates, shelfRevisions, packingPrices }: ProgrammeOrderInput) => {
    if (!user || !tenantId) throw new Error("Sign in to order this programme");
    const plan = programme.plan;
    const roll = rollUp(plan);
    const copies = (docId: string) => roll.documents.find((d) => d.id === docId)?.total ?? 0;
    // Everything is checked before the cart is touched.
    const ready = programmeOrderPlan(plan, plan.documents.map((d) => ({ document_id: d.id, quantity: copies(d.id) })));
    if ("error" in ready) throw new Error(ready.error);
    const packing = orderPacking(plan, programme.status === "draft" ? null : programme.snapshot?.packing, packingPrices);
    if ("error" in packing) throw new Error(packing.error);
    for (const d of plan.documents) {
      const revision = shelfRevisions[d.bookshelf_item_id];
      if (revision === undefined) throw new Error(`"${d.name}" is no longer on your bookshelf.`);
      if (revision !== d.revision) throw new Error(`"${d.name}" has changed since it was added to this programme. Copy the programme to use the latest version.`);
      const e = estimates[d.id];
      if (!e || !(e.unit > 0) || !(e.total > 0)) throw new Error(`"${d.name}" needs a price from us before it can be ordered online. Please get in touch.`);
    }

    setProgress("Preparing your cart…");
    const cartId = await getOrCreateCartId(user.id, tenantId, appId, activeBranch?.id);
    const { data: cart, error: cartError } = await supabase.from("orders").select("id, metadata, order_items(id, spec)").eq("id", cartId).single();
    if (cartError || !cart) throw cartError ?? new Error("Could not open your cart");
    const existing = ((cart as any).order_items ?? []) as { id: string; spec?: { programme_document_id?: string } | null }[];
    const sameProgramme = (cart.metadata as any)?.programme_id === programme.id && existing.every((i) => !!i.spec?.programme_document_id);
    if (existing.length && !sameProgramme) throw new Error("Your cart already has other items in it. Check out or empty your cart first — a programme is ordered on its own.");
    // Mark the cart first, so a retry after an interruption rebuilds it cleanly.
    const { error: markError } = await supabase.from("orders")
      .update({ currency, metadata: { ...((cart.metadata as Record<string, unknown> | null) ?? {}), programme_id: programme.id, programme_name: programme.name } }).eq("id", cartId);
    if (markError) throw markError;
    await removeCartItems(cartId);

    let total = 0;
    for (const [index, d] of plan.documents.entries()) {
      setProgress(`Adding document ${index + 1} of ${plan.documents.length}…`);
      const quantity = copies(d.id);
      const estimate = estimates[d.id] as PriceEstimate;
      // A fresh private copy of the saved document, exactly as the bookshelf orders it.
      const restored = await engine({ action: "bookshelf", tenant_id: tenantId, operation: "restore", id: d.bookshelf_item_id, quantity });
      if (!restored?.order_id) throw new Error(`Could not prepare "${d.name}"`);
      const { data: item, error: itemError } = await supabase.from("order_items").select("id, product_family_id, spec").eq("order_id", restored.order_id).single();
      if (itemError || !item) throw itemError ?? new Error(`Could not prepare "${d.name}"`);
      const weight = await resolveOrderItemWeight({ orderItemId: item.id, productFamilyId: item.product_family_id ?? null, tenantId, branchId: activeBranch?.id ?? null, spec: item.spec, quantity });
      const spec = { ...((item.spec as Record<string, unknown> | null) ?? {}), quantity, programme_document_id: d.id, weight: { ...(((item.spec as any)?.weight) ?? {}), ...toSpecWeight(weight) } };
      const { error: moveError } = await supabase.from("order_items")
        .update({ order_id: cartId, title: d.name, unit_price: estimate.unit, quantity, build_status: "ready" as any, spec: spec as any }).eq("id", item.id);
      if (moveError) throw moveError;
      await supabase.from("orders").delete().eq("id", restored.order_id);
      total += estimate.unit * quantity;
    }
    await supabase.from("orders").update({ total_price: Math.round(total * 100) / 100 }).eq("id", cartId);
    invalidateUserOrderCaches(qc);
    return { cartId, packing };
  };

  /** Order now: fill the cart with the programme; checkout takes over from there. */
  const toCart = useMutation({
    mutationFn: async (input: ProgrammeOrderInput) => { try { return (await load(input)).cartId; } finally { setProgress(""); } },
  });

  /** Save as quote: a real quote with printing, packing and delivery to every location. */
  const toQuote = useMutation({
    mutationFn: async (input: ProgrammeOrderInput) => {
      try {
        const { cartId, packing } = await load(input);
        setProgress("Pricing delivery to each location…");
        const { data: items, error } = await supabase.from("order_items").select("*, product_families:product_family_id(name, slug)").eq("order_id", cartId);
        if (error || !items?.length) throw error ?? new Error("Could not read your cart");
        const ordered = programmeOrderPlan(input.programme.plan, cartLines(items as any[]));
        if ("error" in ordered) throw new Error(ordered.error);
        const quotes = await quoteProgrammeDelivery({ consignments: ordered.consignments, items: items as any[], tenantId: tenantId ?? null, branchId: activeBranch?.id ?? null, currency, convertFromBase });
        const unpriced = ordered.consignments.find((c) => quotes[c.location_id]?.price == null);
        if (unpriced) throw new Error(`We could not price delivery to ${unpriced.name} automatically. Check its city, province and postal code, or contact us and we will add delivery for that area.`);
        setProgress("Saving your quote…");
        // A quote is a fixed offer, so the programme is finalised with it.
        const frozen = input.programme.status === "draft"
          ? await submit.mutateAsync({ id: input.programme.id, currency, estimates: Object.fromEntries(input.programme.plan.documents.map((d) => [d.id, input.estimates[d.id] ?? null])) })
          : { programme_number: input.programme.programme_number };
        const quote = await saveCartAsQuote.mutateAsync({
          cartOrderId: cartId, name: input.programme.reference ? `${input.programme.name} · ${input.programme.reference}` : input.programme.name,
          programme: {
            id: input.programme.id, number: frozen.programme_number ?? null, packing: packing.lines,
            deliveries: ordered.consignments.map((c) => ({ location_id: c.location_id, name: c.name, fee: quotes[c.location_id].price as number, method_label: quotes[c.location_id].methodLabel })),
          },
        });
        qc.invalidateQueries({ queryKey: ["programme-links"] });
        return quote as { id: string; quote_number: string };
      } finally { setProgress(""); }
    },
  });

  return { toCart, toQuote, progress };
}
