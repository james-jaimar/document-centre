/**
 * Split delivery: one print run per job, copies shared across destinations.
 * The browser proposes the split; this module is the authority on whether it
 * adds up before any consignment row is written.
 */

export interface ConsignmentInput {
  source_address_id?: string | null;
  address: Record<string, unknown>;
  allocations: { line_no: number; quantity: number; product_name?: string | null }[];
  delivery_amount: number;
  method_label?: string | null;
  zone_code?: string | null;
  billable_kg?: number | null;
}

export function consignmentSuffix(index: number): string {
  let n = index;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** Returns an error message, or null when the split is valid. */
export function validateConsignments(
  consignments: unknown,
  jobQuantities: number[],
  deliveryAmount: number,
  validateAddress: (a: any) => string | null,
): string | null {
  if (!Array.isArray(consignments)) return "Split delivery must be a list";
  if (consignments.length < 2) return "Split delivery needs at least two addresses";
  if (consignments.length > 50) return "Split delivery supports up to 50 addresses";
  const totals = jobQuantities.map(() => 0);
  let feeSum = 0;
  for (const [i, c] of (consignments as ConsignmentInput[]).entries()) {
    const addrMsg = validateAddress(c?.address);
    if (addrMsg) return `Address ${i + 1}: ${addrMsg}`;
    if (!Array.isArray(c.allocations) || !c.allocations.length) return `Address ${i + 1} has no copies`;
    for (const a of c.allocations) {
      const idx = Number(a?.line_no) - 1;
      const q = Number(a?.quantity);
      if (!Number.isInteger(idx) || idx < 0 || idx >= totals.length) return `Address ${i + 1} refers to an unknown item`;
      if (!Number.isInteger(q) || q <= 0) return `Address ${i + 1} has an invalid quantity`;
      totals[idx] += q;
    }
    const fee = Number(c.delivery_amount);
    if (!Number.isFinite(fee) || fee < 0) return `Address ${i + 1} has an invalid delivery fee`;
    feeSum += fee;
  }
  for (let j = 0; j < totals.length; j++) {
    if (totals[j] !== Number(jobQuantities[j])) {
      return `Item ${j + 1}: ${totals[j]} of ${jobQuantities[j]} copies allocated to addresses`;
    }
  }
  if (Math.abs(feeSum - Number(deliveryAmount || 0)) > 0.01) {
    return "Delivery fees per address do not add up to the delivery total";
  }
  return null;
}

const ADDRESS_KEYS = [
  "contact_name", "company_name", "phone", "email", "line1", "line2", "suburb",
  "city", "province", "postal_code", "country", "instructions",
] as const;

export function consignmentRows(
  consignments: ConsignmentInput[],
  ctx: { orderId: string; tenantId: string; orderNumber: string; jobs: { id: string; sequence_no: number }[] },
) {
  return consignments.map((c, i) => {
    const addr: Record<string, string | null> = {};
    for (const k of ADDRESS_KEYS) {
      const v = c.address?.[k];
      addr[k] = typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : null;
    }
    return {
      order_id: ctx.orderId,
      tenant_id: ctx.tenantId,
      sequence_no: i + 1,
      reference: `DN-${ctx.orderNumber}-${consignmentSuffix(i)}`,
      source_address_id: typeof c.source_address_id === "string" ? c.source_address_id : null,
      ...addr,
      allocations: c.allocations.map((a) => ({
        line_no: a.line_no,
        job_id: ctx.jobs.find((j) => j.sequence_no === a.line_no)?.id ?? null,
        product_name: a.product_name ? String(a.product_name).slice(0, 200) : null,
        quantity: a.quantity,
      })),
      delivery_amount: Number(c.delivery_amount) || 0,
      method_label: c.method_label ? String(c.method_label).slice(0, 120) : null,
      zone_code: c.zone_code ? String(c.zone_code).slice(0, 60) : null,
      billable_kg: c.billable_kg != null && Number.isFinite(Number(c.billable_kg)) ? Number(c.billable_kg) : null,
    };
  });
}
