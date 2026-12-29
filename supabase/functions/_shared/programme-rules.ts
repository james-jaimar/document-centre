/**
 * Build a Pack — pure rules shared by the browser and order-engine.
 * Document, pack, programme and delivery location stay separate: a pack is a
 * recipe, quantities and locations are demand. No imports, no I/O.
 */

export type PackingMethod = "loose" | "collated" | "wrapped";
export type PackingPriceKey = PackingMethod | "labelled";

export const PACKING_OPTIONS: { key: PackingPriceKey; label: string; help: string }[] = [
  { key: "loose", label: "Loose, sorted by title", help: "Each document boxed by title for your own team to hand out." },
  { key: "collated", label: "Collated sets", help: "Each pack gathered into one complete set." },
  { key: "wrapped", label: "Shrink-wrapped or boxed sets", help: "Each complete set wrapped or boxed on its own." },
  { key: "labelled", label: "Labelled", help: "A printed label on each pack or box." },
];
export const PACKING_METHODS = PACKING_OPTIONS.filter((o) => o.key !== "labelled") as { key: PackingMethod; label: string; help: string }[];

export interface ProgrammeDocument { id: string; bookshelf_item_id: string; revision: number; name: string }
export interface ProgrammePackItem { document_id: string; copies: number }
export interface ProgrammePack { id: string; name: string; method: PackingMethod; labelled: boolean; label_text: string; quantity: number; items: ProgrammePackItem[] }
export interface ProgrammeLocation {
  id: string; name: string; contact_name: string; phone: string; line1: string; line2: string; suburb: string; city: string;
  province: string; postal_code: string; needed_by: string; notes: string;
  /** packs[packId] = packs going here. */
  packs: Record<string, number>;
  /** loose[documentId] = extra single copies going here. */
  loose: Record<string, number>;
}
export interface ProgrammePlan { documents: ProgrammeDocument[]; packs: ProgrammePack[]; locations: ProgrammeLocation[] }

export interface PackingPrice { enabled: boolean; per_pack: number | null; setup: number | null }
export type PackingPrices = Record<PackingPriceKey, PackingPrice>;

export const LIMITS = { documents: 100, packs: 50, locations: 200 };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** Keeps bad numbers bad (NaN) so validation reports them instead of silently fixing them. */
const count = (v: unknown) => (v === undefined || v === null || v === "" ? 0 : typeof v === "number" ? v : Number(v));
const isCount = (n: number) => Number.isSafeInteger(n) && n >= 0;
const money = (n: number) => Math.round(n * 100) / 100;
const counts = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (v && typeof v === "object") for (const [k, n] of Object.entries(v as Record<string, unknown>)) { const c = count(n); if (c !== 0) out[k.slice(0, 80)] = c; }
  return out;
};

export function emptyPlan(): ProgrammePlan { return { documents: [], packs: [], locations: [] }; }

/** Shape untrusted JSON into a plan. Never invents quantities. */
export function normalisePlan(raw: unknown): ProgrammePlan {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") as Record<string, unknown>[] : []);
  return {
    documents: list(r.documents).map((d) => ({ id: text(d.id, 80), bookshelf_item_id: text(d.bookshelf_item_id, 80), revision: count(d.revision), name: text(d.name, 160) })),
    packs: list(r.packs).map((p) => ({
      id: text(p.id, 80), name: text(p.name, 120),
      method: (["loose", "collated", "wrapped"].includes(p.method as string) ? p.method : "collated") as PackingMethod,
      labelled: p.labelled === true, label_text: text(p.label_text, 200), quantity: count(p.quantity),
      items: list(p.items).map((i) => ({ document_id: text(i.document_id, 80), copies: count(i.copies) })).filter((i) => i.copies !== 0),
    })),
    locations: list(r.locations).map((l) => ({
      id: text(l.id, 80), name: text(l.name, 120), contact_name: text(l.contact_name, 120), phone: text(l.phone, 40),
      line1: text(l.line1, 200), line2: text(l.line2, 200), suburb: text(l.suburb, 120), city: text(l.city, 120),
      province: text(l.province, 120), postal_code: text(l.postal_code, 20), needed_by: text(l.needed_by, 10), notes: text(l.notes, 500),
      packs: counts(l.packs), loose: counts(l.loose),
    })),
  };
}

export interface RollUp {
  documents: { id: string; from_packs: number; loose: number; total: number }[];
  packs: { id: string; requested: number; allocated: number; remaining: number; items_per_pack: number }[];
  locations: { id: string; packs: number; documents: Record<string, number>; items: number }[];
  totals: { packs: number; items: number };
}

/** copies of d = Σ packs (pack quantity × copies of d per pack) + Σ loose copies of d; same sum per location. */
export function rollUp(plan: ProgrammePlan): RollUp {
  const n = (v: number | undefined) => (isCount(v ?? 0) ? v ?? 0 : 0);
  const perPack = (p: ProgrammePack, docId: string) => p.items.reduce((s, i) => s + (i.document_id === docId ? n(i.copies) : 0), 0);
  const documents = plan.documents.map((d) => {
    const from_packs = plan.packs.reduce((s, p) => s + n(p.quantity) * perPack(p, d.id), 0);
    const loose = plan.locations.reduce((s, l) => s + n(l.loose[d.id]), 0);
    return { id: d.id, from_packs, loose, total: from_packs + loose };
  });
  const packs = plan.packs.map((p) => {
    const allocated = plan.locations.reduce((s, l) => s + n(l.packs[p.id]), 0);
    return { id: p.id, requested: n(p.quantity), allocated, remaining: n(p.quantity) - allocated, items_per_pack: p.items.reduce((s, i) => s + n(i.copies), 0) };
  });
  const locations = plan.locations.map((l) => {
    const docs: Record<string, number> = {};
    for (const d of plan.documents) {
      const copies = plan.packs.reduce((s, p) => s + n(l.packs[p.id]) * perPack(p, d.id), 0) + n(l.loose[d.id]);
      if (copies) docs[d.id] = copies;
    }
    return { id: l.id, packs: plan.packs.reduce((s, p) => s + n(l.packs[p.id]), 0), documents: docs, items: Object.values(docs).reduce((s, c) => s + c, 0) };
  });
  return { documents, packs, locations, totals: { packs: packs.reduce((s, p) => s + p.requested, 0), items: documents.reduce((s, d) => s + d.total, 0) } };
}

export interface PlanIssue { step: "documents" | "packs" | "quantities" | "locations"; message: string }

/** Everything that must be right before a programme can be finalised. Empty = ready. */
export function validatePlan(plan: ProgrammePlan): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const add = (step: PlanIssue["step"], message: string) => issues.push({ step, message });
  const docIds = new Set(plan.documents.map((d) => d.id));
  if (plan.documents.some(d => !Number.isSafeInteger(d.revision) || d.revision < 1)) add("documents", "A document has an invalid saved version.");
  if (!plan.documents.length) add("documents", "Add at least one document.");
  if (plan.documents.length > LIMITS.documents) add("documents", `A programme can hold up to ${LIMITS.documents} documents.`);
  if (plan.packs.length > LIMITS.packs) add("packs", `A programme can hold up to ${LIMITS.packs} packs.`);
  if (plan.locations.length > LIMITS.locations) add("locations", `A programme can hold up to ${LIMITS.locations} delivery locations.`);
  if (docIds.size !== plan.documents.length || plan.documents.some((d) => !d.id || !d.bookshelf_item_id)) add("documents", "A document is listed twice or is incomplete.");
  if (new Set(plan.documents.map((d) => d.bookshelf_item_id)).size !== plan.documents.length) add("documents", "The same document is added twice. Use it once and share it between packs.");
  if (new Set(plan.packs.map((p) => p.id)).size !== plan.packs.length || new Set(plan.locations.map((l) => l.id)).size !== plan.locations.length) add("packs", "Two packs or locations share the same identity. Remove one and add it again.");
  for (const p of plan.packs) {
    const label = p.name || "A pack";
    if (!p.id) add("packs", "A pack has no identity. Remove it and add it again.");
    if (new Set(p.items.map(i => i.document_id)).size !== p.items.length) add("packs", `${label} contains a document twice.`);
    if (!p.name) add("packs", "Give every pack a name.");
    if (!p.items.length) add("packs", `${label} is empty. Add at least one document to it.`);
    if (p.items.some((i) => !docIds.has(i.document_id))) add("packs", `${label} contains a document that is no longer in this programme.`);
    if (p.items.some((i) => !isCount(i.copies) || i.copies < 1)) add("packs", `${label}: copies per pack must be whole numbers of 1 or more.`);
    if (!isCount(p.quantity) || p.quantity < 1) add("quantities", `Enter how many of "${label}" you need.`);
  }
  if (!plan.locations.length) add("locations", "Add at least one delivery location.");
  for (const l of plan.locations) {
    const label = l.name || "A delivery location";
    if (!l.id) add("locations", "A location has no identity. Remove it and add it again.");
    if (!l.name) add("locations", "Give every delivery location a name.");
    // Same gate the order service applies to a delivery address, so a finished programme can always be ordered.
    if (!l.contact_name || !l.phone || !l.line1 || !l.city || !l.province || !l.postal_code) add("locations", `${label}: add the contact person, phone number, street address, city, province and postal code.`);
    else if (!/^\d{9,15}$/.test(l.phone.replace(/[^\d]/g, ""))) add("locations", `${label}: enter a valid phone number.`);
    else if (!/^\d{4}$/.test(l.postal_code.replace(/\s+/g, ""))) add("locations", `${label}: enter a 4-digit postal code.`);
    const numbers = [...Object.entries(l.packs), ...Object.entries(l.loose)];
    if (numbers.some(([, v]) => !isCount(v))) add("locations", `${label}: quantities must be whole numbers.`);
    if (Object.keys(l.packs).some((id) => !plan.packs.some((p) => p.id === id)) || Object.keys(l.loose).some((id) => !docIds.has(id))) add("locations", `${label} still lists a pack or document that was removed.`);
  }
  const roll = rollUp(plan);
  for (const p of roll.packs) {
    if (!p.requested || p.remaining === 0) continue;
    const name = plan.packs.find((x) => x.id === p.id)?.name || "A pack";
    add("locations", p.remaining > 0 ? `${name}: ${p.remaining} still to allocate to a delivery location.` : `${name}: ${-p.remaining} too many allocated.`);
  }
  for (const d of roll.documents) {
    if (d.total === 0) add("documents", `"${plan.documents.find((x) => x.id === d.id)?.name || "A document"}" is not used. Add it to a pack, send loose copies, or remove it.`);
  }
  if (!plan.packs.length && roll.totals.items === 0 && plan.documents.length) add("packs", "Create a pack or add loose copies.");
  if (!Number.isSafeInteger(roll.totals.items)) add("quantities", "The programme quantity is too large to calculate safely.");
  return issues;
}

export function normalisePackingPrices(raw: unknown): PackingPrices {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const amount = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? money(v) : null);
  const out = {} as PackingPrices;
  for (const { key } of PACKING_OPTIONS) out[key] = { enabled: r[key]?.enabled === true, per_pack: amount(r[key]?.per_pack), setup: amount(r[key]?.setup) };
  return out;
}

export interface PackingLine { pack_id: string; pack_name: string; description: string; quantity: number; per_pack: number | null; setup: number | null; total: number | null }
export interface PackingResult { lines: PackingLine[]; total: number | null; pending: boolean; issues: string[] }

/**
 * Packing charge per pack type from the shop's settings. A selected option the shop
 * does not offer is an issue; an offered option with no price is "to be confirmed"
 * (total null) — never a guessed figure.
 */
export function packingCharges(plan: ProgrammePlan, prices: PackingPrices): PackingResult {
  const lines: PackingLine[] = [];
  const issues: string[] = [];
  const label = (k: PackingPriceKey) => PACKING_OPTIONS.find((o) => o.key === k)!.label;
  for (const p of plan.packs) {
    const quantity = isCount(p.quantity) ? p.quantity : 0;
    for (const key of [p.method, ...(p.labelled ? ["labelled" as const] : [])]) {
      const price = prices[key];
      if (!price?.enabled) { issues.push(`${p.name || "A pack"}: "${label(key)}" is not available. Choose another packing option.`); continue; }
      const priced = price.per_pack !== null;
      lines.push({ pack_id: p.id, pack_name: p.name, description: label(key), quantity, per_pack: price.per_pack, setup: price.setup,
        total: priced ? money(quantity * (price.per_pack as number) + (quantity > 0 ? price.setup ?? 0 : 0)) : null });
    }
  }
  const pending = lines.some((l) => l.total === null);
  return { lines, issues, pending, total: pending ? null : money(lines.reduce((s, l) => s + (l.total as number), 0)) };
}

/** PL-PRG-01001-A, -B … -Z, -AA. One packing list per delivery location. */
export function packingListRef(programmeNumber: string, index: number): string {
  let s = ""; let i = index;
  do { s = String.fromCharCode(65 + (i % 26)) + s; i = Math.floor(i / 26) - 1; } while (i >= 0);
  return `PL-${programmeNumber}-${s}`;
}

export interface ShelfFacts { sku: string | null; product_name: string; page_count: number; specs: string[] }
export interface PriceEstimate { unit: number; total: number }
export interface ProgrammeSnapshot {
  version: 1;
  name: string; reference: string | null; needed_by: string | null;
  customer: { name: string; email: string; phone: string };
  currency: string;
  plan: ProgrammePlan;
  roll: RollUp;
  documents: (ProgrammeDocument & ShelfFacts & { from_packs: number; loose: number; total: number; estimate: PriceEstimate | null })[];
  packing: PackingResult;
  /** null = to be confirmed. Print figures are the customer's on-screen estimate from the live price list. */
  totals: { print: number | null; packing: number | null; before_delivery: number | null };
}

/** The frozen record of a submitted programme. Throws on anything that is not ready. */
export function buildSnapshot(input: {
  name: string; reference: string | null; needed_by: string | null; customer: ProgrammeSnapshot["customer"]; currency: string;
  plan: ProgrammePlan; shelf: Record<string, ShelfFacts & { revision: number }>; prices: PackingPrices; estimates: Record<string, unknown>;
}): ProgrammeSnapshot {
  const { plan } = input;
  const issues = validatePlan(plan);
  if (issues.length) throw new Error(issues[0].message);
  const packing = packingCharges(plan, input.prices);
  if (packing.issues.length) throw new Error(packing.issues[0]);
  const roll = rollUp(plan);
  const documents = plan.documents.map((d) => {
    const facts = input.shelf[d.bookshelf_item_id];
    if (!facts) throw new Error(`"${d.name}" is no longer on your bookshelf. Remove it from the programme.`);
    if (facts.revision !== d.revision) throw new Error(`"${d.name}" has changed since you added it. Remove it and add it again so the right version is printed.`);
    const r = roll.documents.find((x) => x.id === d.id)!;
    const e = input.estimates?.[d.id] as { unit?: unknown; total?: unknown } | undefined;
    const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
    return { ...d, sku: facts.sku, product_name: facts.product_name, page_count: facts.page_count, specs: facts.specs,
      from_packs: r.from_packs, loose: r.loose, total: r.total, estimate: e && ok(e.unit) && ok(e.total) ? { unit: money(e.unit), total: money(e.total) } : null };
  });
  const print = documents.every((d) => d.estimate) ? money(documents.reduce((s, d) => s + d.estimate!.total, 0)) : null;
  return {
    version: 1, name: input.name, reference: input.reference, needed_by: input.needed_by, customer: input.customer,
    currency: /^[A-Z]{3}$/.test(input.currency) ? input.currency : "ZAR", plan, roll, documents, packing,
    totals: { print, packing: packing.total, before_delivery: print !== null && packing.total !== null ? money(print + packing.total) : null },
  };
}

/* ── Ordering ─────────────────────────────────────────────── */

export interface ProgrammeOrderLine { document_id: string | null | undefined; quantity: number }
export interface ProgrammeConsignment {
  location_id: string; name: string; packs: number; items: number;
  address: { contact_name: string; company_name: string; phone: string; line1: string; line2: string; suburb: string; city: string; province: string; postal_code: string; country: string; instructions: string };
  /** line_no = 1-based position of the order line that prints this document. */
  allocations: { line_no: number; document_id: string; product_name: string; quantity: number }[];
}

/**
 * Turns a finished programme into delivery consignments, one per location, and
 * checks the order lines print exactly what the programme needs: every document
 * once, at its combined copy count. The programme decides what goes where.
 */
export function programmeOrderPlan(plan: ProgrammePlan, lines: ProgrammeOrderLine[]): { error: string } | { consignments: ProgrammeConsignment[] } {
  const issues = validatePlan(plan);
  if (issues.length) return { error: issues[0].message };
  const roll = rollUp(plan);
  const reload = "Open the programme and choose Order now again.";
  const lineOf = new Map<string, number>();
  for (const [i, line] of lines.entries()) {
    const doc = plan.documents.find((d) => d.id === line.document_id);
    if (!doc) return { error: "Your cart holds an item that is not part of this programme. Order it separately first." };
    if (lineOf.has(doc.id)) return { error: `"${doc.name}" is in your cart twice. ${reload}` };
    const need = roll.documents.find((r) => r.id === doc.id)?.total ?? 0;
    if (Number(line.quantity) !== need) return { error: `"${doc.name}" needs ${need} copies for this programme, but your cart has ${Number(line.quantity) || 0}. ${reload}` };
    lineOf.set(doc.id, i + 1);
  }
  const missing = plan.documents.find((d) => !lineOf.has(d.id));
  if (missing) return { error: `"${missing.name}" is missing from your cart. ${reload}` };
  const consignments = plan.locations.flatMap((l) => {
    const r = roll.locations.find((x) => x.id === l.id);
    if (!r || r.items < 1) return [];
    return [{
      location_id: l.id, name: l.name, packs: r.packs, items: r.items,
      address: {
        contact_name: l.contact_name, company_name: l.name, phone: l.phone, line1: l.line1, line2: l.line2, suburb: l.suburb, city: l.city,
        province: l.province, postal_code: l.postal_code, country: "South Africa",
        instructions: [l.needed_by ? `Required by ${l.needed_by}` : "", l.notes].filter(Boolean).join(". ").slice(0, 500),
      },
      allocations: plan.documents.filter((d) => r.documents[d.id] > 0)
        .map((d) => ({ line_no: lineOf.get(d.id) as number, document_id: d.id, product_name: d.name, quantity: r.documents[d.id] })),
    }];
  });
  if (!consignments.length) return { error: "Nothing in this programme is allocated to a delivery location." };
  return { consignments };
}

/**
 * Packing to charge on an order or quote: the frozen charges once a programme has
 * been submitted, the shop's current prices before. Never a guessed figure.
 */
export function orderPacking(plan: ProgrammePlan, frozen: PackingResult | null | undefined, prices: PackingPrices): { error: string } | { total: number; lines: PackingLine[] } {
  const packing = frozen ?? packingCharges(plan, prices);
  if (packing.issues?.length) return { error: packing.issues[0] };
  const unpriced = packing.lines.find((l) => l.total === null);
  if (unpriced || packing.total === null) return { error: `"${unpriced?.description ?? "Packing"}" has no price yet, so this programme cannot be ordered online. Please ask us to confirm it.` };
  return { total: packing.total, lines: packing.lines };
}
