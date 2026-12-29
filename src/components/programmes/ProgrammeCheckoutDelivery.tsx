import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Loader2, MapPin } from "lucide-react";
import type { SplitConsignment, SplitDeliveryState } from "@/components/checkout/SplitDeliveryMatrix";
import { cartLines, quoteProgrammeDelivery, type LocationQuote } from "@/lib/programmes/ordering";
import { programmeOrderPlan, type ProgrammePlan } from "@/lib/programmes/rules";

interface Props {
  plan: ProgrammePlan;
  items: any[];
  tenantId: string | null;
  branchId: string | null;
  currency: string;
  /** The customer's email, used as the delivery contact email for every location. */
  email: string;
  /** Where the customer changes packs, quantities or addresses. */
  editPath: string;
  convertFromBase?: (n: number) => number;
  formatPrice: (n: number, c: string) => string;
  onChange: (s: SplitDeliveryState) => void;
}

/**
 * Checkout delivery for a Build a Pack cart: the programme's own locations and
 * shares, read-only, each priced through the shop's delivery rates.
 */
export default function ProgrammeCheckoutDelivery({ plan, items, tenantId, branchId, currency, email, editPath, convertFromBase, formatPrice, onChange }: Props) {
  const ordered = useMemo(() => programmeOrderPlan(plan, cartLines(items)), [plan, items]);
  const consignments = "error" in ordered ? null : ordered.consignments;
  const key = JSON.stringify(consignments?.map((c) => [c.location_id, c.address.city, c.address.postal_code, c.address.province, c.allocations.map((a) => [a.line_no, a.quantity])]));
  const [quotes, setQuotes] = useState<Record<string, LocationQuote>>({});
  const [quoting, setQuoting] = useState(false);

  useEffect(() => {
    if (!consignments) { setQuotes({}); setQuoting(false); return; }
    let live = true;
    setQuoting(true);
    quoteProgrammeDelivery({ consignments, items, tenantId, branchId, currency, convertFromBase })
      .then((next) => { if (live) { setQuotes(next); setQuoting(false); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tenantId, branchId, currency]);

  useEffect(() => {
    const list: SplitConsignment[] = (consignments ?? []).map((c) => {
      const q = quotes[c.location_id];
      return {
        addressId: c.location_id,
        address: { ...c.address, email },
        allocations: c.allocations.map((a) => ({ line_no: a.line_no, cart_item_id: items[a.line_no - 1]?.id ?? "", product_name: a.product_name, quantity: a.quantity })),
        fee: q?.price ?? 0, methodLabel: q?.methodLabel ?? null, zoneCode: q?.zoneCode ?? null, billableKg: q?.billableKg ?? null,
      };
    });
    onChange({
      complete: list.length > 0 && !quoting && (consignments ?? []).every((c) => quotes[c.location_id]?.price != null),
      quoting, totalFee: list.reduce((s, c) => s + c.fee, 0), consignments: list,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, quotes, quoting, email]);

  if (!consignments) {
    return <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert">
      <p className="flex items-start gap-2 font-medium text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{"error" in ordered ? ordered.error : ""}</p>
      <Link to={editPath} className="mt-2 inline-block text-primary underline">Open the programme</Link>
    </div>;
  }
  const unpriced = !quoting && consignments.some((c) => quotes[c.location_id]?.price == null);
  return <div className="space-y-3">
    <p className="text-xs text-muted-foreground">Each location receives its own parcel, packed as you planned. Delivery is priced per location on the weight going there.</p>
    <ul className="divide-y divide-border rounded-md border border-border">
      {consignments.map((c) => { const q = quotes[c.location_id]; return <li key={c.location_id} className="flex items-start justify-between gap-3 p-3 text-sm">
        <div className="flex min-w-0 items-start gap-2">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="break-words font-medium text-foreground">{c.name}</p>
            <p className="break-words text-xs text-muted-foreground">{[c.address.line1, c.address.suburb, c.address.city, c.address.postal_code].filter(Boolean).join(", ")}</p>
            <p className="text-xs text-muted-foreground">{c.packs} {c.packs === 1 ? "pack" : "packs"} · {c.items} printed items · {c.address.contact_name}</p>
          </div>
        </div>
        <span className="shrink-0 whitespace-nowrap font-mono text-xs">
          {quoting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Calculating delivery" /> : q?.price != null ? formatPrice(q.price, currency) : <span className="text-destructive">No delivery rate</span>}
        </span>
      </li>; })}
    </ul>
    {unpriced && <p className="text-sm text-destructive" role="alert">We could not price delivery to every location automatically. Check the city, province and postal code in your programme, or contact us and we will add delivery for that area.</p>}
    <Link to={editPath} className="inline-block text-xs text-primary underline">Change packs, quantities or addresses in the programme</Link>
  </div>;
}
