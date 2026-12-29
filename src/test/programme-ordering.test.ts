import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/delivery/quoteShipping", () => ({ quoteShipping: vi.fn() }));
import { cartLines, mapLimit, shelfQuoteLine } from "@/lib/programmes/ordering";
import { programmeOrderPlan, rollUp, type ProgrammePlan } from "@/lib/programmes/rules";

const address = { contact_name: "Thandi", company_name: "", phone: "0821234567", line1: "1 Main Rd", line2: "", suburb: "", city: "Johannesburg", province: "Gauteng", postal_code: "2000", country: "ZA", instructions: "" };
const plan = {
  documents: [
    { id: "guide", bookshelf_item_id: "shelf-guide", revision: 1, name: "Learner guide" },
    { id: "workbook", bookshelf_item_id: "shelf-workbook", revision: 1, name: "Workbook" },
  ],
  packs: [{ id: "learner", name: "Learner pack", method: "collated", labelled: false, label_text: "", quantity: 20, items: [{ document_id: "guide", copies: 1 }, { document_id: "workbook", copies: 2 }] }],
  locations: [
    { id: "jhb", name: "Johannesburg", ...address, required_date: "", notes: "", packs: { learner: 12 }, loose: {} },
    { id: "dbn", name: "Durban", ...address, city: "Durban", province: "KwaZulu-Natal", postal_code: "4001", required_date: "", notes: "", packs: { learner: 8 }, loose: { guide: 3 } },
  ],
} as unknown as ProgrammePlan;

describe("Build a Pack quotes are made from the saved documents, without copying files", () => {
  it("builds quote lines at the combined copy count that match the programme", () => {
    const roll = rollUp(plan);
    const lines = plan.documents.map((d) => shelfQuoteLine({
      document: d, snapshot: { product_family_id: "family", product_name: "Manuals", spec: { page_count: 40, quantity: 1, weight: { override_grams: 5 } } },
      quantity: roll.documents.find((x) => x.id === d.id)!.total, unitPrice: 12.5, weight: { grams: 900 },
    }));
    expect(lines.map((l) => [l.title, l.quantity, l.unit_price])).toEqual([["Learner guide", 23, 12.5], ["Workbook", 40, 12.5]]);
    expect(lines[0].spec).toMatchObject({ page_count: 40, quantity: 23, programme_document_id: "guide", weight: { override_grams: 5, grams: 900 } });
    expect(lines[0].product_families).toEqual({ name: "Manuals", slug: null });
    const ordered = programmeOrderPlan(plan, cartLines(lines));
    if ("error" in ordered) throw new Error(ordered.error);
    expect(ordered.consignments.map((c) => [c.location_id, c.allocations.map((a) => a.quantity)])).toEqual([["jhb", [12, 24]], ["dbn", [11, 16]]]);
  });
});

describe("Documents are added to the cart side by side", () => {
  it("runs at most three at once and keeps the results in order", async () => {
    let running = 0, peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => { running += 1; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 5)); running -= 1; return n * 2; });
    expect(peak).toBe(3);
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
  });
  it("reports the first failure only after the running ones finish, and starts no more", async () => {
    const started: number[] = []; let finished = 0;
    await expect(mapLimit([1, 2, 3, 4, 5, 6], 3, async (n) => {
      started.push(n); await new Promise((r) => setTimeout(r, n === 1 ? 1 : 10));
      if (n === 1) throw new Error("could not prepare"); finished += 1;
    })).rejects.toThrow("could not prepare");
    expect(started).toEqual([1, 2, 3]);
    expect(finished).toBe(2);
  });
});
