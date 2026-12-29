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
