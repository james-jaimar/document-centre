import { assertBookshelfPdf, copyBookshelfSnapshot, placedJobBookshelfSnapshot } from "./bookshelf-rules.ts";
import { storageCopier } from "./bookshelf.ts";
import { reopenBlocker } from "./customer-order-rules.ts";
import { deleteS3Objects } from "../_shared/s3Delete.ts";

export type ReopenedDrafts = { orderIds: string[]; discard: () => Promise<void> };

/**
 * Rebuild every item of a placed order as its own editable draft, from the job's frozen
 * production assets with independent file copies. The placed order is never modified here;
 * the caller cancels it afterwards and calls discard() if that cancellation fails.
 */
export async function reopenOrderAsDrafts(admin: any, userId: string, authHeader: string, orderId: string): Promise<ReopenedDrafts> {
  const { data: order } = await admin.from("orders")
    .select("id,app_id,tenant_id,branch_id,order_number,admin_status,order_status,customer_status,approval_company_id,metadata,ordered_by_profile_id")
    .eq("id", orderId).single();
  if (!order || order.ordered_by_profile_id !== userId || !order.app_id || !order.tenant_id) throw new Error("Order not found");
  const { data: jobs, error: jobsError } = await admin.from("order_jobs")
    .select("id,job_status,job_name,product_name,quantity,configuration,product_snapshot").eq("order_id", orderId).order("sequence_no");
  if (jobsError) throw new Error("Could not load this order's items");
  const blocker = reopenBlocker(order, jobs ?? []);
  if (blocker) throw new Error(blocker);

  const copiedPaths: string[] = [];
  const orderIds: string[] = [];
  const itemIds: string[] = [];
  const discard = async () => {
    if (itemIds.length) {
      await admin.from("document_sections").delete().in("order_item_id", itemIds);
      await admin.from("documents").delete().in("order_item_id", itemIds);
      await admin.from("order_items").delete().in("id", itemIds);
    }
    if (orderIds.length) await admin.from("orders").delete().in("id", orderIds).eq("order_status", "draft");
    if (copiedPaths.length) {
      try { await deleteS3Objects(copiedPaths); } catch { console.error("Reopened-order copy cleanup could not finish"); }
    }
  };
  const must = (result: { error: any }, what: string) => { if (result.error) throw new Error(`Could not reopen ${what}: ${result.error.message}`); };

  try {
    for (const job of jobs ?? []) {
      const quantity = Number(job.quantity);
      if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error("This order has an item without a valid quantity");
      const assetIds = [...new Set([
        ...(job.configuration?.merge_directives ?? []).map((d: any) => d?.asset_id),
        ...((job.product_snapshot?.sections ?? []) as any[]).map((s: any) => s?.asset_id),
        ...["front", "back", "wrap"].map((s) => job.configuration?.perfect_bound_cover?.[s]?.asset_id),
      ].filter((v): v is string => typeof v === "string"))];
      const [assets, derived, family] = await Promise.all([
        admin.from("assets").select("id,original_filename,source_storage_path,normalized_storage_path,page_count,width_pt,height_pt,boxes").in("id", assetIds),
        admin.from("derived_files").select("asset_id,kind,page,storage_path").in("asset_id", assetIds).in("kind", ["thumbnail_page", "preview_page"]).order("created_at"),
        admin.from("product_families").select("is_active").eq("id", job.product_snapshot?.product_family?.id).single(),
      ]);
      if (assets.error || derived.error || family.error) throw new Error("Could not load this order's print files");
      if (!family.data?.is_active) throw new Error(`${job.product_name} is no longer available, so this order can't be reopened. Cancel it and place a new order instead.`);
      const frozen = placedJobBookshelfSnapshot(job, assets.data ?? [], derived.data ?? []);
      assertBookshelfPdf(frozen);

      const draftId = crypto.randomUUID(), itemId = crypto.randomUUID();
      const snapshot = await copyBookshelfSnapshot(frozen, `order-items/${itemId}`, storageCopier(authHeader, userId, copiedPaths), () => crypto.randomUUID(), order.tenant_id);
      orderIds.push(draftId);
      must(await admin.from("orders").insert({
        id: draftId, user_id: userId, ordered_by_profile_id: userId, tenant_id: order.tenant_id, app_id: order.app_id, branch_id: order.branch_id,
        order_status: "draft", total_price: 0, metadata: { reopened_from_order_id: order.id, reopened_from_order_number: order.order_number },
      }), "the order");
      itemIds.push(itemId);
      // Price is left at zero: the builder reprices the draft at today's prices before it can go back in the cart.
      must(await admin.from("order_items").insert({
        id: itemId, order_id: draftId, product_family_id: snapshot.product_family_id, title: job.job_name || job.product_name,
        quantity, unit_price: 0, build_status: "building", spec: { ...snapshot.spec, quantity },
      }), "an item");
      must(await admin.from("documents").insert(snapshot.documents.map((d: any) => ({
        id: d.id, order_item_id: itemId, file_name: d.file_name, file_path: d.file_path, file_size: d.file_size ?? null, mime_type: d.mime_type,
        page_count: d.page_count, page_width_mm: d.page_width_mm, page_height_mm: d.page_height_mm, document_status: d.document_status,
        preflight_data: d.preflight_data, thumbnail_urls: d.thumbnail_urls, sort_order: d.sort_order ?? 0,
      }))), "the files");
      must(await admin.from("document_sections").insert(snapshot.sections.map((s: any, index: number) => ({
        order_item_id: itemId, document_id: s.document_id ?? null, section_type: s.section_type, page_range_start: s.page_range_start, page_range_end: s.page_range_end,
        paper_stock: s.paper_stock, paper_weight_gsm: s.paper_weight_gsm, is_color: s.is_color, is_duplex: s.is_duplex, lamination: s.lamination ?? null,
        sort_order: s.sort_order ?? index, label: s.label, color: s.color, bank_position: s.bank_position ?? null, start_on_right: s.start_on_right ?? true,
      }))), "the file layout");
    }
  } catch (error) {
    await discard();
    throw error;
  }
  return { orderIds, discard };
}
