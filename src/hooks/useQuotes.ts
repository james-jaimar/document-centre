import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { matchClonedDocuments, remapClonedArtwork } from "@/lib/orders/remapClonedArtwork";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useBranch } from "@/contexts/BranchContext";
import { copyS3Object } from "@/lib/s3Storage";
import { invalidateUserOrderCaches } from "@/lib/queryInvalidation";
import type { PackingLine } from "@/lib/programmes/rules";
import type { ProgrammeQuoteLine } from "@/lib/programmes/ordering";

/** Build a Pack extras a programme quote carries beside its printed documents. */
export interface ProgrammeQuoteExtras {
  id: string;
  number: string | null;
  packing: PackingLine[];
  deliveries: { location_id: string; name: string; fee: number; method_label: string | null }[];
}

const QK_LIST = "my_quotes";
const QK_ONE = "quote";

const DEFAULT_VALIDITY_DAYS = 30;

async function getValidityDays(tenantId: string): Promise<number> {
  const { data } = await supabase
    .from("tenant_settings")
    .select("setting_value")
    .eq("tenant_id", tenantId)
    .eq("category", "quotes")
    .eq("setting_key", "default_validity_days")
    .maybeSingle();
  const raw = data?.setting_value as any;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_VALIDITY_DAYS;
}

/* ── Queries ────────────────────────────────────────────── */

export function useMyQuotes() {
  const { user } = useAuth();
  const { tenantId } = useTenantContext();

  return useQuery({
    queryKey: [QK_LIST, user?.id, tenantId],
    enabled: !!user?.id && !!tenantId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("quotes")
        .select("id, quote_number, name, quote_status, valid_until, total_amount, currency, created_at, expired_at, declined_at, converted_at")
        .eq("tenant_id", tenantId!)
        .eq("customer_profile_id", user!.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useQuote(quoteId: string | undefined) {
  return useQuery({
    queryKey: [QK_ONE, quoteId],
    enabled: !!quoteId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("quotes")
        .select("*, quote_items(*)")
        .eq("id", quoteId!)
        .single();
      if (error) throw error;
      return data;
    },
  });
}

/* ── Save cart as quote ─────────────────────────────────── */

export function useSaveCartAsQuote() {
  const { user } = useAuth();
  const { tenantId, appId } = useTenantContext();
  const { activeBranch } = useBranch();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (input: { cartOrderId?: string; lines?: ProgrammeQuoteLine[]; currency?: string; name?: string; programme?: ProgrammeQuoteExtras }) => {
      if (!user) throw new Error("Sign in required to save a quote");
      if (!tenantId || !appId) throw new Error("No tenant context");

      // A programme quote brings its own lines (read from the saved documents);
      // every other quote is made from the cart, which is then parked.
      let cart: any = null;
      if (!input.lines) {
        const { data, error: cartErr } = await supabase
          .from("orders")
          .select("*, order_items(*, product_families:product_family_id(name, slug))")
          .eq("id", input.cartOrderId!)
          .single();
        if (cartErr || !data) throw cartErr ?? new Error("Cart not found");
        cart = data;
      }

      const items = (input.lines ?? (cart.order_items as any[]) ?? []) as any[];
      if (!items.length) throw new Error(input.lines ? "This programme has no documents" : "Cart is empty");

      // Pull profile for snapshot
      const { data: profile } = await supabase
        .from("profiles")
        .select("email, first_name, last_name, display_name")
        .eq("id", user.id)
        .single();

      // Resolve quote number via RPC
      const { data: numberData, error: numErr } = await supabase
        .rpc("generate_quote_number", { p_app_id: appId });
      if (numErr) throw numErr;
      const quoteNumber = numberData as unknown as string;

      const validityDays = await getValidityDays(tenantId);
      const validUntil = new Date(Date.now() + validityDays * 86400_000).toISOString();

      // A programme quote also lists its packing and the delivery to each
      // location, so the total is what the customer will actually pay.
      const extraLines = input.programme
        ? [
            ...input.programme.packing.filter((l) => (l.total ?? 0) > 0).map((l) => ({
              product_name: `Packing — ${l.description}`, job_name: `Packing — ${l.description}: ${l.pack_name || "pack"}`,
              quantity: Math.max(1, l.quantity), net: l.total as number, kind: "packing",
            })),
            ...input.programme.deliveries.map((d) => ({
              product_name: "Delivery", job_name: `Delivery to ${d.name}${d.method_label ? ` (${d.method_label})` : ""}`,
              quantity: 1, net: d.fee, kind: "delivery",
            })),
          ]
        : [];
      const subtotal = Math.round((items.reduce(
        (s, i) => s + Number(i.unit_price) * Number(i.quantity),
        0
      ) + extraLines.reduce((s, l) => s + l.net, 0)) * 100) / 100;

      // Insert quote
      const { data: quote, error: qErr } = await supabase
        .from("quotes")
        .insert({
          app_id: appId,
          tenant_id: tenantId,
          branch_id: activeBranch?.id ?? cart?.branch_id ?? null,
          quote_number: quoteNumber,
          name: input.name ?? null,
          customer_profile_id: user.id,
          customer_email: profile?.email ?? user.email ?? null,
          customer_name:
            profile?.display_name ||
            [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") ||
            null,
          created_by_profile_id: user.id,
          created_via: "customer",
          source_order_id: cart?.id ?? null,
          quote_status: "active" as any,
          valid_until: validUntil,
          currency: input.currency ?? cart?.currency ?? "ZAR",
          subtotal,
          total_amount: subtotal,
          ...(input.programme
            ? { metadata: { programme_id: input.programme.id, programme_number: input.programme.number, deliveries: input.programme.deliveries } }
            : {}),
        })
        .select("id, quote_number")
        .single();
      if (qErr) throw qErr;

      // Insert quote_items (snapshots)
      const quoteItems = items.map((it: any, idx: number) => ({
        quote_id: quote.id,
        sequence_no: idx + 1,
        product_family_id: it.product_family_id ?? null,
        product_name: it.product_families?.name ?? it.title ?? "Item",
        job_name: it.title ?? null,
        quantity: it.quantity,
        unit_price: it.unit_price,
        net_price: Number(it.unit_price) * Number(it.quantity),
        gross_price: Number(it.unit_price) * Number(it.quantity),
        product_snapshot: it.product_families ?? null,
        configuration: it.spec ?? null,
      }));
      extraLines.forEach((line, idx) => quoteItems.push({
        quote_id: quote.id,
        sequence_no: items.length + idx + 1,
        product_family_id: null,
        product_name: line.product_name,
        job_name: line.job_name,
        quantity: line.quantity,
        unit_price: Math.round((line.net / line.quantity) * 100) / 100,
        net_price: line.net,
        gross_price: line.net,
        product_snapshot: { programme_line: line.kind },
        configuration: {},
      }));
      const { error: itemsErr } = await supabase.from("quote_items").insert(quoteItems);
      if (itemsErr) throw itemsErr;

      // Park the cart order: change status to 'quoted' so it stops being the active cart
      // but its order_items / documents / sections remain intact for later re-clone.
      if (cart) await supabase
        .from("orders")
        .update({
          order_status: "quoted" as any,
          metadata: {
            ...((cart.metadata as Record<string, unknown> | null) ?? {}),
            quote_id: quote.id,
            is_quote_holding: true,
          },
        })
        .eq("id", cart.id);

      return quote;
    },
    onSuccess: () => {
      invalidateUserOrderCaches(qc);
      qc.invalidateQueries({ queryKey: [QK_LIST] });
    },
  });
}

/* ── Decline ────────────────────────────────────────────── */

export function useDeclineQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (quoteId: string) => {
      const { error } = await supabase
        .from("quotes")
        .update({
          quote_status: "declined" as any,
          declined_at: new Date().toISOString(),
        })
        .eq("id", quoteId);
      if (error) throw error;
    },
    onSuccess: (_d, quoteId) => {
      qc.invalidateQueries({ queryKey: [QK_LIST] });
      qc.invalidateQueries({ queryKey: [QK_ONE, quoteId] });
    },
  });
}

/* ── Reactivate to cart ─────────────────────────────────── */

/**
 * Clone the parked source order's items (and their documents/sections) into a
 * fresh cart order so the customer can checkout. The quote is marked
 * 'converted'.
 */
export function useReactivateQuote() {
  const { user } = useAuth();
  const { tenantId, appId } = useTenantContext();
  const { activeBranch } = useBranch();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (quoteId: string) => {
      if (!user || !tenantId) throw new Error("Not authenticated");

      // Load quote + source order_items
      const { data: quote, error: qErr } = await supabase
        .from("quotes")
        .select("id, source_order_id, currency, quote_status")
        .eq("id", quoteId)
        .single();
      if (qErr || !quote) throw qErr ?? new Error("Quote not found");
      if (!quote.source_order_id) throw new Error("Quote has no source order to restore");
      if (quote.quote_status !== "active" && quote.quote_status !== "approved") {
        throw new Error("This quote is no longer active");
      }

      const { data: srcItems, error: itemsErr } = await supabase
        .from("order_items")
        .select("*")
        .eq("order_id", quote.source_order_id);
      if (itemsErr) throw itemsErr;
      if (!srcItems?.length) throw new Error("Source order has no items");

      // A Build a Pack quote is ordered as one programme: its packing and
      // per-location delivery come from the programme, so it needs the cart to itself.
      const { data: srcOrder } = await supabase
        .from("orders")
        .select("metadata")
        .eq("id", quote.source_order_id)
        .maybeSingle();
      const programmeMeta = (srcOrder?.metadata ?? {}) as { programme_id?: string; programme_name?: string };

      // Find or create active cart
      const { data: existingCart } = await supabase
        .from("orders")
        .select("id, metadata, order_items(id, spec)")
        .eq("user_id", user.id)
        .eq("tenant_id", tenantId)
        .eq("order_status", "cart" as any)
        .limit(1)
        .maybeSingle();

      const heldItems = (((existingCart as any)?.order_items ?? []) as { spec?: { programme_document_id?: string } | null }[]);
      const cartHoldsProgramme = heldItems.some((i) => !!i.spec?.programme_document_id);
      if (heldItems.length > 0 && (programmeMeta.programme_id || cartHoldsProgramme)) {
        throw new Error("Your cart already has items in it. Check out or empty your cart first, then add this quote.");
      }

      let cartId = existingCart?.id;
      if (cartId && programmeMeta.programme_id) {
        const { error: stampErr } = await supabase
          .from("orders")
          .update({ metadata: { ...((existingCart?.metadata as Record<string, unknown> | null) ?? {}), programme_id: programmeMeta.programme_id, programme_name: programmeMeta.programme_name ?? null, from_quote_id: quoteId } })
          .eq("id", cartId);
        if (stampErr) throw stampErr;
      }
      if (!cartId) {
        const { data: newCart, error: ncErr } = await supabase
          .from("orders")
          .insert({
            user_id: user.id,
            tenant_id: tenantId,
            app_id: appId,
            branch_id: activeBranch?.id ?? null,
            order_status: "cart" as any,
            total_price: 0,
            currency: quote.currency ?? "ZAR",
            ...(programmeMeta.programme_id
              ? { metadata: { programme_id: programmeMeta.programme_id, programme_name: programmeMeta.programme_name ?? null, from_quote_id: quoteId } }
              : {}),
          })
          .select("id")
          .single();
        if (ncErr) throw ncErr;
        cartId = newCart.id;
      }

      // Clone each item + its docs/sections
      for (const src of srcItems) {
        const {data:libraryCopy}=await supabase.from("company_library_copies").select("bookshelf_id,revision").eq("item_id",src.id).maybeSingle();
        if(libraryCopy){
          const {data:book}=await supabase.from("bookshelf_items").select("revision").eq("id",libraryCopy.bookshelf_id).maybeSingle();
          if(!book||book.revision!==libraryCopy.revision)throw new Error("A company book changed after this quote. Create a fresh quote.");
          const {data:restored,error:restoreError}=await supabase.functions.invoke("order-engine",{body:{action:"bookshelf",operation:"restore",tenant_id:tenantId,id:libraryCopy.bookshelf_id,quantity:src.quantity}});
          if(restoreError||restored?.error)throw new Error(restored?.error||restoreError?.message);
          const {data:item}=await supabase.from("order_items").select("id").eq("order_id",restored.order_id).single();
          const {error:moveError}=await supabase.from("order_items").update({order_id:cartId,unit_price:src.unit_price,build_status:"ready"}).eq("id",item.id);if(moveError)throw moveError;
          await supabase.from("orders").delete().eq("id",restored.order_id);continue;
        }

        const { data: cloned, error: cErr } = await supabase
          .from("order_items")
          .insert({
            order_id: cartId,
            product_family_id: src.product_family_id,
            quantity: src.quantity,
            unit_price: src.unit_price,
            build_status: "ready" as any,
            spec: src.spec,
            title: src.title,
          })
          .select("id")
          .single();
        if (cErr) throw cErr;

        const { data: docs } = await supabase
          .from("documents")
          .select("*")
          .eq("order_item_id", src.id);

        if (docs?.length) {
          const docInserts: any[] = [];
          for (const d of docs) {
            let newPath = d.file_path;
            if (d.file_path) {
              const ext = d.file_path.includes(".")
                ? d.file_path.slice(d.file_path.lastIndexOf("."))
                : "";
              newPath = `order-items/${cloned.id}/${crypto.randomUUID()}${ext}`;
              try { await copyS3Object(d.file_path, newPath); }
              catch { newPath = d.file_path; }
            }
            docInserts.push({
              order_item_id: cloned.id,
              file_name: d.file_name,
              file_path: newPath,
              file_size: d.file_size,
              mime_type: d.mime_type,
              page_count: d.page_count,
              page_width_mm: d.page_width_mm,
              page_height_mm: d.page_height_mm,
              document_status: d.document_status,
              preflight_data: d.preflight_data,
              thumbnail_urls: d.thumbnail_urls,
              sort_order: d.sort_order,
              backend_asset_id: d.backend_asset_id,
            });
          }
          const { data: newDocs, error: newDocsErr } = await supabase
            .from("documents")
            .insert(docInserts)
            .select("id, file_path");
          if (newDocsErr) throw newDocsErr;

          // Covers and other artwork in the spec must follow the copies, like the inside pages do.
          const clonedDocuments = matchClonedDocuments(docs, docInserts.map((d) => d.file_path ?? null), newDocs ?? []);
          const idMap = new Map<string, string>(clonedDocuments.map((d) => [d.originalId, d.clonedId]));
          const { error: specErr } = await supabase
            .from("order_items")
            .update({ spec: remapClonedArtwork(src.spec, clonedDocuments) })
            .eq("id", cloned.id);
          if (specErr) throw specErr;

          const { data: sections } = await supabase
            .from("document_sections")
            .select("*")
            .eq("order_item_id", src.id);
          if (sections?.length) {
            await supabase.from("document_sections").insert(
              sections.map((s) => ({
                order_item_id: cloned.id,
                document_id: s.document_id ? idMap.get(s.document_id) ?? s.document_id : null,
                section_type: s.section_type,
                page_range_start: s.page_range_start,
                page_range_end: s.page_range_end,
                paper_stock: s.paper_stock,
                paper_weight_gsm: s.paper_weight_gsm,
                is_color: s.is_color,
                is_duplex: s.is_duplex,
                lamination: s.lamination,
                sort_order: s.sort_order,
                start_on_right: s.start_on_right,
                label: s.label,
                color: s.color,
              }))
            );
          }
        }
      }

      // Recalc cart total
      const { data: cartItems } = await supabase
        .from("order_items")
        .select("unit_price, quantity")
        .eq("order_id", cartId);
      const cartTotal = (cartItems ?? []).reduce(
        (sum, item) => sum + Number(item.unit_price) * item.quantity,
        0
      );
      await supabase.from("orders").update({ total_price: cartTotal }).eq("id", cartId);

      // Mark quote as converted
      await supabase
        .from("quotes")
        .update({
          quote_status: "converted" as any,
          converted_at: new Date().toISOString(),
          converted_order_id: cartId,
        })
        .eq("id", quoteId);

      return cartId;
    },
    onSuccess: (_d, quoteId) => {
      invalidateUserOrderCaches(qc);
      qc.invalidateQueries({ queryKey: [QK_LIST] });
      qc.invalidateQueries({ queryKey: [QK_ONE, quoteId] });
    },
  });
}

/* ── Download quote PDF ─────────────────────────────────── */

export function useDownloadQuotePdf() {
  return useMutation({
    mutationFn: async (quoteId: string) => {
      // Resolve a friendly filename up-front using the quote number.
      const { data: qRow } = await supabase
        .from("quotes")
        .select("quote_number")
        .eq("id", quoteId)
        .maybeSingle();

      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      const projectId = import.meta.env.VITE_SUPABASE_PROJECT_ID;
      const anon = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
      const res = await fetch(
        `https://${projectId}.supabase.co/functions/v1/quote-pdf`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: anon,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ quote_id: quoteId, mode: "stream" }),
        },
      );
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        throw new Error(msg || "Failed to generate PDF");
      }

      // Prefer server-supplied filename, fall back to quote_number, then id.
      const cd = res.headers.get("Content-Disposition") ?? "";
      const cdMatch = cd.match(/filename="?([^"]+)"?/i);
      const filename =
        cdMatch?.[1] ||
        (qRow?.quote_number ? `Quote-${qRow.quote_number}.pdf` : `Quote-${quoteId}.pdf`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);

      // Trigger a named download so the file lands with the right name.
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return url;
    },
  });
}

/* ── Send quote email (PDF) ─────────────────────────────── */

export function useSendQuoteEmail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (quoteId: string) => {
      const { data, error } = await supabase.functions.invoke("send-quote-email", {
        body: { quote_id: quoteId },
      });
      if (error) throw new Error(error.message || "Failed to send quote");
      if ((data as any)?.error === "EMAIL_NOT_CONFIGURED") {
        const { handleEmailSendError } = await import("@/lib/email/handleEmailSendError");
        handleEmailSendError(data);
        const err: any = new Error((data as any).message || "Email not configured");
        err.handled = true;
        err.code = "EMAIL_NOT_CONFIGURED";
        throw err;
      }
      if ((data as any)?.error) throw new Error((data as any).error);
      return data;
    },
    onSuccess: (_d, id) => {
      qc.invalidateQueries({ queryKey: [QK_ONE, id] });
    },
  });
}
