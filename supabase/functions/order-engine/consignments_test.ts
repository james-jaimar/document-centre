import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { validateConsignments, consignmentRows } from "./consignments.ts";

const ok = () => null;
const c = (q: number, fee = 100) => ({ address: {}, allocations: [{ line_no: 1, quantity: q }], delivery_amount: fee });

Deno.test("100 books split 50/50 is accepted", () => {
  assertEquals(validateConsignments([c(50), c(50)], [100], 200, ok), null);
});
Deno.test("unallocated copies are rejected", () => {
  assertEquals(validateConsignments([c(50), c(40)], [100], 200, ok), "Item 1: 90 of 100 copies allocated to addresses");
});
Deno.test("a single destination is not a split", () => {
  assertEquals(validateConsignments([c(100)], [100], 100, ok), "Split delivery needs at least two addresses");
});
Deno.test("fees must add up to the delivery total", () => {
  assertEquals(validateConsignments([c(50), c(50)], [100], 150, ok), "Delivery fees per address do not add up to the delivery total");
});
Deno.test("rows get DN references and job ids", () => {
  const rows = consignmentRows([c(50), c(50)] as any, { orderId: "o", tenantId: "t", orderNumber: "INV-01010", jobs: [{ id: "j1", sequence_no: 1 }] });
  assertEquals(rows.map((r) => r.reference), ["DN-INV-01010-A", "DN-INV-01010-B"]);
  assertEquals(rows[0].allocations[0].job_id, "j1");
});
