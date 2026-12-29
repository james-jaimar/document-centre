import { describe, expect, it } from "vitest";
import { buildSnapshot, normalisePackingPrices, orderPacking, packingCharges, packingListRef, programmeOrderPlan, rollUp, validatePlan, type ProgrammePlan } from "@/lib/programmes/rules";

const doc = (id: string) => ({ id, bookshelf_item_id: `shelf-${id}`, revision: 1, name: id });
const loc = (id: string, learner: number, facilitator: number, loose: Record<string, number> = {}) => ({
  id, name: id, contact_name: "Thandi", phone: "011 000 0000", line1: "1 Main Rd", line2: "", suburb: "", city: id, province: "Gauteng", postal_code: "2000", needed_by: "", notes: "",
  packs: { learner, facilitator }, loose,
});
/** The owner's reference programme: 120 learner + 6 facilitator packs over three venues. */
const plan = (durbanLearner = 40, durbanLoose: Record<string, number> = {}): ProgrammePlan => ({
  documents: ["guide", "workbook", "assessment", "facilitator-guide", "answer-key"].map(doc),
  packs: [
    { id: "learner", name: "Learner pack", method: "collated", labelled: false, label_text: "", quantity: 120, items: [{ document_id: "guide", copies: 1 }, { document_id: "workbook", copies: 1 }, { document_id: "assessment", copies: 2 }] },
    { id: "facilitator", name: "Facilitator pack", method: "collated", labelled: true, label_text: "Facilitator only", quantity: 6, items: [{ document_id: "guide", copies: 1 }, { document_id: "facilitator-guide", copies: 1 }, { document_id: "answer-key", copies: 1 }] },
  ],
  locations: [loc("Johannesburg", 45, 3), loc("Durban", durbanLearner, 2, durbanLoose), loc("Cape Town", 35, 1)],
});
const totals = (p: ProgrammePlan) => Object.fromEntries(rollUp(p).documents.map((d) => [d.id, d.total]));

describe("Build a Pack quantities", () => {
  it("works out print copies from pack recipes: 498 items in 126 packs", () => {
    const roll = rollUp(plan());
    expect(totals(plan())).toEqual({ guide: 126, workbook: 120, assessment: 240, "facilitator-guide": 6, "answer-key": 6 });
    expect(roll.totals).toEqual({ packs: 126, items: 498 });
    expect(validatePlan(plan())).toEqual([]);
  });
  it("works out what each venue receives", () => {
    const [jhb, dbn, cpt] = rollUp(plan()).locations;
    expect(jhb.documents).toEqual({ guide: 48, workbook: 45, assessment: 90, "facilitator-guide": 3, "answer-key": 3 });
    expect([jhb.items, dbn.items, cpt.items]).toEqual([189, 166, 143]);
    expect(dbn.documents).toMatchObject({ guide: 42, workbook: 40, assessment: 80 });
  });
  it("adds loose copies without adding packs: 131 guides, 503 items", () => {
    const p = plan(40, { guide: 5 });
    const roll = rollUp(p);
    expect(totals(p).guide).toBe(131);
    expect(roll.totals).toEqual({ packs: 126, items: 503 });
    expect(roll.locations[1].items).toBe(171);
    expect(validatePlan(p)).toEqual([]);
  });
  it("blocks a programme with packs still to allocate or too many allocated", () => {
    expect(validatePlan(plan(39)).map((i) => i.message)).toEqual(["Learner pack: 1 still to allocate to a delivery location."]);
    expect(validatePlan(plan(41)).map((i) => i.message)).toEqual(["Learner pack: 1 too many allocated."]);
  });
  it("rejects fractional and negative quantities, empty packs and unused documents", () => {
    const p = plan();
    p.packs[0].quantity = 120.5;
    expect(validatePlan(p).some((i) => i.step === "quantities")).toBe(true);
    const q = plan();
    q.locations[0].packs.learner = -1;
    expect(validatePlan(q).some((i) => i.message.includes("whole numbers"))).toBe(true);
    const r = plan();
    r.packs[1].items = [];
    const messages = validatePlan(r).map((i) => i.message);
    expect(messages).toContain("Facilitator pack is empty. Add at least one document to it.");
    expect(messages.some((m) => m.includes('"answer-key" is not used'))).toBe(true);
  });
});

describe("Build a Pack packing charges", () => {
  const prices = normalisePackingPrices({ collated: { enabled: true, per_pack: 4.5, setup: 50 }, labelled: { enabled: true, per_pack: 1 }, wrapped: { enabled: true }, loose: { enabled: false, per_pack: 0 } });
  it("charges each pack type once from the shop's prices", () => {
    const result = packingCharges(plan(), prices);
    expect(result.lines.map((l) => l.total)).toEqual([590, 77, 6]);
    expect(result.total).toBe(673);
    expect(result.pending).toBe(false);
  });
  it("leaves an unpriced option to be confirmed instead of guessing", () => {
    const p = plan(); p.packs[0].method = "wrapped";
    const result = packingCharges(p, prices);
    expect(result.pending).toBe(true);
    expect(result.total).toBeNull();
  });
  it("refuses an option the shop has switched off", () => {
    const p = plan(); p.packs[0].method = "loose";
    expect(packingCharges(p, prices).issues).toEqual(['Learner pack: "Loose, sorted by title" is not available. Choose another packing option.']);
  });
});

describe("Build a Pack frozen summary", () => {
  const shelf = Object.fromEntries(plan().documents.map((d) => [d.bookshelf_item_id, { revision: 1, sku: null, product_name: "Bound Documents", page_count: 40, specs: ["A4"] }]));
  const prices = normalisePackingPrices({ collated: { enabled: true, per_pack: 4.5, setup: 50 }, labelled: { enabled: true, per_pack: 1 } });
  const base = { name: "Health & Safety – March", reference: null, needed_by: null, customer: { name: "T", email: "t@example.com", phone: "" }, currency: "ZAR", prices };
  it("totals print and packing, and stays open when a price is missing", () => {
    const estimates = Object.fromEntries(plan().documents.map((d) => [d.id, { unit: 10, total: 100 }]));
    expect(buildSnapshot({ ...base, plan: plan(), shelf, estimates }).totals).toEqual({ print: 500, packing: 673, before_delivery: 1173 });
    expect(buildSnapshot({ ...base, plan: plan(), shelf, estimates: { ...estimates, guide: null } }).totals.before_delivery).toBeNull();
  });
  it("refuses a document whose saved version changed", () => {
    const changed = { ...shelf, "shelf-guide": { ...shelf["shelf-guide"], revision: 2 } };
    expect(() => buildSnapshot({ ...base, plan: plan(), shelf: changed, estimates: {} })).toThrow(/has changed since you added it/);
  });
  it("numbers packing lists per location", () => {
    expect([0, 1, 25, 26].map((i) => packingListRef("PRG-01001", i))).toEqual(["PL-PRG-01001-A", "PL-PRG-01001-B", "PL-PRG-01001-Z", "PL-PRG-01001-AA"]);
  });
});

describe("Build a Pack ordering", () => {
  const order = ["guide", "workbook", "assessment", "facilitator-guide", "answer-key"];
  const lines = (p: ProgrammePlan, change: Record<string, number> = {}) => order.map((id) => ({ document_id: id, quantity: change[id] ?? totals(p)[id] }));

  it("sends each venue exactly its share, one consignment per location", () => {
    const p = plan(40, { guide: 5 });
    const result = programmeOrderPlan(p, lines(p));
    if ("error" in result) throw new Error(result.error);
    expect(result.consignments.map((c) => [c.name, c.packs, c.items])).toEqual([["Johannesburg", 48, 189], ["Durban", 42, 171], ["Cape Town", 36, 143]]);
    const durban = result.consignments[1];
    expect(durban.allocations.find((a) => a.document_id === "guide")).toMatchObject({ line_no: 1, quantity: 47 });
    // Every printed copy leaves the building exactly once.
    for (const [i, id] of order.entries()) {
      expect(result.consignments.reduce((s, c) => s + (c.allocations.find((a) => a.line_no === i + 1)?.quantity ?? 0), 0)).toBe(totals(p)[id]);
    }
  });
  it("refuses a cart that no longer matches the programme", () => {
    const p = plan();
    expect(programmeOrderPlan(p, lines(p, { guide: 100 }))).toEqual({ error: expect.stringContaining("needs 126 copies") });
    expect(programmeOrderPlan(p, lines(p).slice(1))).toEqual({ error: expect.stringContaining("missing from your cart") });
    expect(programmeOrderPlan(p, [...lines(p), { document_id: null, quantity: 10 }])).toEqual({ error: expect.stringContaining("not part of this programme") });
    expect(programmeOrderPlan(plan(30), lines(plan(30)))).toEqual({ error: expect.stringContaining("still to allocate") });
  });
  it("needs a complete delivery address for every location", () => {
    const p = plan();
    p.locations[1].province = "";
    expect(validatePlan(p).map((i) => i.message)).toEqual([expect.stringContaining("province")]);
    const q = plan();
    q.locations[0].postal_code = "20";
    expect(validatePlan(q).map((i) => i.message)).toEqual([expect.stringContaining("4-digit postal code")]);
  });
  it("charges packing from the shop's prices, and the frozen prices once quoted", () => {
    const live = normalisePackingPrices({ collated: { enabled: true, per_pack: 10, setup: 0 }, labelled: { enabled: true, per_pack: 10, setup: 0 } });
    // 120 + 6 collated packs and 6 labels at R10 each.
    expect(orderPacking(plan(), null, live)).toMatchObject({ total: 1320 });
    const frozen = packingCharges(plan(), normalisePackingPrices({ collated: { enabled: true, per_pack: 5, setup: 0 }, labelled: { enabled: true, per_pack: 5, setup: 0 } }));
    expect(orderPacking(plan(), frozen, live)).toMatchObject({ total: 660 });
    expect(orderPacking(plan(), null, normalisePackingPrices({ collated: { enabled: true }, labelled: { enabled: true, per_pack: 1 } }))).toEqual({ error: expect.stringContaining("no price yet") });
  });
});
