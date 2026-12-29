import { quoteShipping } from "@/lib/delivery/quoteShipping";
import type { ProgrammeConsignment, ProgrammeOrderLine } from "@/lib/programmes/rules";

/** Cart lines as the programme sees them: which document each prints, and how many. */
export function cartLines(items: { quantity: number; spec?: unknown }[]): ProgrammeOrderLine[] {
  return items.map((item) => ({
    document_id: ((item.spec ?? {}) as { programme_document_id?: string }).programme_document_id ?? null,
    quantity: Number(item.quantity),
  }));
}

export interface LocationQuote { price: number | null; methodLabel: string | null; zoneCode: string | null; billableKg: number | null }

/**
 * Delivery for each location, priced on the weight of the copies going there
 * through the shop's normal delivery rates. A location with no rate comes back
 * with a null price — never a guessed figure.
 */
export async function quoteProgrammeDelivery(input: {
  consignments: ProgrammeConsignment[]; items: any[]; tenantId: string | null; branchId: string | null;
  currency: string; convertFromBase?: (n: number) => number;
}): Promise<Record<string, LocationQuote>> {
  const out: Record<string, LocationQuote> = {};
  await Promise.all(input.consignments.map(async (c) => {
    try {
      const q = await quoteShipping({
        tenantId: input.tenantId, branchId: input.branchId,
        address: { city: c.address.city, postal_code: c.address.postal_code, province: c.address.province, country: "ZA" },
        items: c.allocations.map((a) => ({ ...input.items[a.line_no - 1], quantity: a.quantity })),
        currency: input.currency, convertFromBase: input.convertFromBase,
      });
      out[c.location_id] = { price: q.price, methodLabel: q.methodLabel ?? null, zoneCode: q.zoneCode ?? null, billableKg: q.billableKg ?? null };
    } catch {
      out[c.location_id] = { price: null, methodLabel: null, zoneCode: null, billableKg: null };
    }
  }));
  return out;
}

/**
 * Run a job per item, a few side by side. The first failure stops new jobs,
 * waits for the ones already running, then is thrown — nothing is left
 * working in the background.
 */
export async function mapLimit<T, R>(items: T[], limit: number, job: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0, failed = false, failure: unknown;
  const worker = async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try { results[index] = await job(items[index], index); } catch (error) { if (!failed) { failed = true; failure = error; } }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  if (failed) throw failure;
  return results;
}

export interface ProgrammeQuoteLine {
  product_family_id: string | null; product_families: { name: string | null; slug: string | null } | null;
  title: string; quantity: number; unit_price: number; spec: Record<string, unknown>;
}

/**
 * A quote line for a programme document, read straight from the saved
 * bookshelf document — no files are copied until the quote is ordered.
 */
export function shelfQuoteLine(input: {
  document: { id: string; name: string }; snapshot: { product_family_id?: string | null; product_name?: string | null; spec?: Record<string, unknown> | null };
  family?: { name: string | null; slug: string | null } | null; quantity: number; unitPrice: number; weight?: Record<string, unknown> | null;
}): ProgrammeQuoteLine {
  const spec = input.snapshot.spec ?? {};
  return {
    product_family_id: input.snapshot.product_family_id ?? null,
    product_families: input.family ?? { name: input.snapshot.product_name ?? null, slug: null },
    title: input.document.name, quantity: input.quantity, unit_price: input.unitPrice,
    spec: { ...spec, quantity: input.quantity, programme_document_id: input.document.id, weight: { ...((spec.weight as Record<string, unknown> | undefined) ?? {}), ...(input.weight ?? {}) } },
  };
}
