import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { reopenOrderAsDrafts } from "./reopen-order.ts";

Deno.env.set("SUPABASE_URL", "http://local.test");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-key");

const order = { id: "o1", app_id: "app", tenant_id: "t1", branch_id: "b1", order_number: "INV-1", admin_status: "new_order", order_status: "confirmed", customer_status: "awaiting_payment", ordered_by_profile_id: "u1", metadata: {} };
const job = (id: string, quantity: number, extra: any = {}) => ({
  id, job_status: "new_job", job_name: null, product_name: "Presentation", quantity,
  configuration: { raw_spec: { page_count: 4, quantity, selected_options: { Binding: "wire" } }, merge_directives: [{ asset_id: "a1", file_name: "guide.pdf", section_type: "body" }], ...extra },
  product_snapshot: { product_family: { id: "f1", name: "Presentations" } },
});
const asset = { id: "a1", original_filename: "guide.pdf", normalized_storage_path: "tenants/t1/assets/a1/guide.pdf", page_count: 4, boxes: { TrimBox: [0, 0, 595, 842] } };

function fakeAdmin(jobs: any[], failInsert?: string) {
  const inserts: Record<string, any[]> = {}, deletes: string[] = [];
  const rows: Record<string, any> = { orders: order, order_jobs: jobs, assets: [asset], derived_files: [], product_families: { is_active: true } };
  const admin = { from(table: string) {
    const q: any = { select: () => q, eq: () => q, in: () => q, order: () => q, single: () => Promise.resolve({ data: rows[table], error: null }),
      insert: (v: any) => { (inserts[table] ??= []).push(...(Array.isArray(v) ? v : [v])); return Promise.resolve({ error: table === failInsert ? { message: "boom" } : null }); },
      delete: () => { deletes.push(table); return q; },
      then: (resolve: any) => resolve({ data: rows[table], error: null }) };
    return q;
  } };
  return { admin, inserts, deletes };
}
function stubStorage() {
  const copies: any[] = [], original = globalThis.fetch;
  globalThis.fetch = ((_url: any, init: any) => { const body = JSON.parse(init.body); copies.push(body); return Promise.resolve(new Response(JSON.stringify({ success: true }))); }) as any;
  return { copies, restore: () => { globalThis.fetch = original; } };
}

Deno.test("reopening gives every item its own editable draft with copied files and no carried-over price", async () => {
  const storage = stubStorage();
  try {
    const { admin, inserts } = fakeAdmin([job("j1", 25), job("j2", 3)]);
    const result = await reopenOrderAsDrafts(admin, "u1", "Bearer x", "o1");
    assertEquals(result.orderIds.length, 2);
    assertEquals(inserts.orders.map((o) => o.order_status), ["draft", "draft"]);
    assertEquals(inserts.orders[0].metadata.reopened_from_order_number, "INV-1");
    assertEquals(inserts.order_items.map((i) => [i.quantity, i.unit_price, i.build_status, i.spec.quantity]), [[25, 0, "building", 25], [3, 0, "building", 3]]);
    assertEquals(inserts.documents.length, 2);
    assertEquals(inserts.documents[0].file_path.startsWith(`order-items/${inserts.order_items[0].id}/`), true);
    assertEquals(inserts.document_sections[0].document_id, inserts.documents[0].id);
    assertEquals(storage.copies.every((c) => c.action === "copy" && c.source_path === asset.normalized_storage_path), true);
  } finally { storage.restore(); }
});

Deno.test("reopening is refused for another customer, a started order and company bookshelf items", async () => {
  const storage = stubStorage();
  try {
    await assertRejects(() => reopenOrderAsDrafts(fakeAdmin([job("j1", 1)]).admin, "someone-else", "Bearer x", "o1"), Error, "Order not found");
    await assertRejects(() => reopenOrderAsDrafts(fakeAdmin([{ ...job("j1", 1), job_status: "in_production" }]).admin, "u1", "Bearer x", "o1"), Error, "message the branch");
    await assertRejects(() => reopenOrderAsDrafts(fakeAdmin([job("j1", 1, { company_library: { bookshelf_id: "b" } })]).admin, "u1", "Bearer x", "o1"), Error, "company bookshelf");
    assertEquals(storage.copies.length, 0);
  } finally { storage.restore(); }
});

Deno.test("a failed reopen removes the half-made drafts", async () => {
  const storage = stubStorage();
  try {
    const { admin, deletes } = fakeAdmin([job("j1", 1)], "documents");
    await assertRejects(() => reopenOrderAsDrafts(admin, "u1", "Bearer x", "o1"), Error, "boom");
    assertEquals(deletes.includes("order_items") && deletes.includes("orders"), true);
  } finally { storage.restore(); }
});
