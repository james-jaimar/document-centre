import { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, MapPin } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import { useMyCompany } from "@/hooks/useMyCompany";
import { useCustomerAddresses, type CustomerAddress } from "@/hooks/useCustomerAddresses";
import { quoteShipping } from "@/lib/delivery/quoteShipping";
import {
  activeDestinations,
  checkLines,
  isSplitComplete,
  itemsForDestination,
  type SplitAllocations,
} from "@/lib/delivery/splitDelivery";

export interface SplitConsignment {
  addressId: string;
  address: {
    contact_name: string; company_name: string; line1: string; line2: string; suburb: string;
    city: string; province: string; postal_code: string; country: string; phone: string; email: string;
    instructions: string;
  };
  /** line_no = 1-based position of the cart line (matches job sequence). */
  allocations: { line_no: number; cart_item_id: string; product_name: string; quantity: number }[];
  fee: number;
  methodLabel: string | null;
  zoneCode: string | null;
  billableKg: number | null;
}

export interface SplitDeliveryState {
  complete: boolean;
  quoting: boolean;
  totalFee: number;
  consignments: SplitConsignment[];
}

interface Props {
  items: any[];
  tenantId: string | null;
  branchId: string | null;
  currency: string;
  convertFromBase?: (n: number) => number;
  formatPrice: (n: number, c: string) => string;
  onChange: (s: SplitDeliveryState) => void;
}

const lineName = (i: any) => i.job_name || i.product_families?.name || i.name || "Item";

function addrText(a: CustomerAddress) {
  return [a.line1, a.suburb, a.city, a.postal_code].filter(Boolean).join(", ");
}

/** Hook: every saved address the customer may ship to (own + company). */
export function useDeliveryAddressOptions() {
  const { user } = useAuth();
  const { data: company } = useMyCompany();
  const mine = useCustomerAddresses(user?.id);
  const shared = useCustomerAddresses(user?.id, { companyId: company?.companyId });
  return useMemo(() => {
    const own = (mine.data ?? []).filter((a) => a.address_type !== "billing");
    const comp = company ? shared.data ?? [] : [];
    return company?.requiresApproval ? comp : [...comp, ...own];
  }, [mine.data, shared.data, company]);
}

export default function SplitDeliveryMatrix({ items, tenantId, branchId, currency, convertFromBase, formatPrice, onChange }: Props) {
  const addresses = useDeliveryAddressOptions();
  const [alloc, setAlloc] = useState<SplitAllocations>({});
  const [quotes, setQuotes] = useState<Record<string, { price: number | null; methodLabel: string | null; zoneCode: string | null; billableKg: number | null }>>({});
  const [quoting, setQuoting] = useState(false);

  const lines = useMemo(() => items.map((i) => ({ id: i.id as string, quantity: Number(i.quantity) || 0 })), [items]);
  const checks = checkLines(lines, alloc);
  const destinations = activeDestinations(alloc);
  const allocKey = JSON.stringify(alloc);

  const setQty = (addressId: string, lineId: string, raw: string) => {
    const n = Math.max(0, Math.floor(Number(raw) || 0));
    setAlloc((prev) => ({ ...prev, [addressId]: { ...(prev[addressId] ?? {}), [lineId]: n } }));
  };

  // Quote delivery separately for each destination on its own copies.
  useEffect(() => {
    const active = activeDestinations(alloc);
    if (!active.length) { setQuotes({}); return; }
    setQuoting(true);
    const handle = setTimeout(async () => {
      const next: typeof quotes = {};
      await Promise.all(active.map(async (id) => {
        const a = addresses.find((x) => x.id === id);
        if (!a) return;
        try {
          const q = await quoteShipping({
            tenantId, branchId,
            address: { city: a.city ?? "", postal_code: a.postal_code ?? "", province: a.province ?? "", country: "ZA" },
            items: itemsForDestination(items, alloc, id),
            currency, convertFromBase,
          });
          next[id] = { price: q.price, methodLabel: q.methodLabel ?? null, zoneCode: q.zoneCode ?? null, billableKg: q.billableKg ?? null };
        } catch {
          next[id] = { price: null, methodLabel: null, zoneCode: null, billableKg: null };
        }
      }));
      setQuotes(next);
      setQuoting(false);
    }, 400);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allocKey, addresses, tenantId, branchId, currency]);

  useEffect(() => {
    const consignments: SplitConsignment[] = destinations.map((id) => {
      const a = addresses.find((x) => x.id === id)!;
      const q = quotes[id];
      return {
        addressId: id,
        address: {
          contact_name: a?.contact_name ?? "", company_name: a?.company_name ?? "", line1: a?.line1 ?? "",
          line2: a?.line2 ?? "", suburb: a?.suburb ?? "", city: a?.city ?? "", province: a?.province ?? "",
          postal_code: a?.postal_code ?? "", country: a?.country ?? "South Africa", phone: a?.phone ?? "",
          email: a?.email ?? "", instructions: a?.instructions ?? "",
        },
        allocations: items
          .map((i, idx) => ({ line_no: idx + 1, cart_item_id: i.id, product_name: lineName(i), quantity: Math.floor(Number(alloc[id]?.[i.id] ?? 0)) }))
          .filter((x) => x.quantity > 0),
        fee: q?.price ?? 0,
        methodLabel: q?.methodLabel ?? null,
        zoneCode: q?.zoneCode ?? null,
        billableKg: q?.billableKg ?? null,
      };
    });
    const priced = destinations.every((id) => quotes[id]?.price != null);
    onChange({
      complete: isSplitComplete(lines, alloc) && priced && !quoting,
      quoting,
      totalFee: consignments.reduce((s, c) => s + c.fee, 0),
      consignments,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allocKey, quotes, quoting, addresses]);

  if (addresses.length < 2) {
    return (
      <p className="text-sm text-muted-foreground">
        Save at least two delivery addresses (in My Account → Addresses) to split this order across locations.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Everything prints as one run at your full-quantity price. Tell us how many copies go to each address.
      </p>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="text-left font-medium p-2">Address</th>
              {items.map((i) => (
                <th key={i.id} className="text-right font-medium p-2 min-w-[110px]">
                  <div className="truncate max-w-[160px] ml-auto">{lineName(i)}</div>
                  <div className="text-[11px] font-normal text-muted-foreground">{i.quantity} ordered</div>
                </th>
              ))}
              <th className="text-right font-medium p-2">Delivery</th>
            </tr>
          </thead>
          <tbody>
            {addresses.map((a) => {
              const q = quotes[a.id];
              const active = destinations.includes(a.id);
              return (
                <tr key={a.id} className="border-t border-border">
                  <td className="p-2 align-top">
                    <div className="flex items-start gap-1.5">
                      <MapPin className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />
                      <div>
                        <div className="font-medium">{a.label || a.company_name || a.contact_name || "Address"}</div>
                        <div className="text-xs text-muted-foreground">{addrText(a)}</div>
                      </div>
                    </div>
                  </td>
                  {items.map((i) => (
                    <td key={i.id} className="p-2 text-right align-top">
                      <Input
                        type="number"
                        min={0}
                        inputMode="numeric"
                        aria-label={`Copies of ${lineName(i)} to ${a.label || a.city || "address"}`}
                        className="h-8 w-24 ml-auto text-right"
                        value={alloc[a.id]?.[i.id] ? String(alloc[a.id][i.id]) : ""}
                        placeholder="0"
                        onChange={(e) => setQty(a.id, i.id, e.target.value)}
                      />
                    </td>
                  ))}
                  <td className="p-2 text-right align-top font-mono text-xs whitespace-nowrap">
                    {!active ? "—" : quoting ? <Loader2 className="h-3.5 w-3.5 animate-spin ml-auto" /> : q?.price != null ? formatPrice(q.price, currency) : <span className="text-destructive">No rate</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="space-y-1">
        {checks.map((c, idx) => (
          <div key={c.lineId} className={`flex items-center gap-1.5 text-xs ${c.remaining === 0 ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}`}>
            {c.remaining === 0 ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
            {lineName(items[idx])}: {c.allocated} of {c.ordered} allocated
            {c.remaining > 0 && ` — ${c.remaining} still to place`}
            {c.remaining < 0 && ` — ${-c.remaining} too many`}
          </div>
        ))}
        {destinations.length === 1 && (
          <div className="text-xs text-muted-foreground">Choose at least two addresses, or switch split delivery off.</div>
        )}
      </div>
    </div>
  );
}
