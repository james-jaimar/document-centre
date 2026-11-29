import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface OrderConsignment {
  id: string;
  order_id: string;
  sequence_no: number;
  reference: string;
  contact_name: string | null;
  company_name: string | null;
  phone: string | null;
  email: string | null;
  line1: string | null;
  line2: string | null;
  suburb: string | null;
  city: string | null;
  province: string | null;
  postal_code: string | null;
  country: string | null;
  instructions: string | null;
  allocations: { line_no: number; job_id: string | null; product_name: string | null; quantity: number }[];
  delivery_amount: number;
  method_label: string | null;
  billable_kg: number | null;
  tracking_carrier: string | null;
  tracking_number: string | null;
  dispatched_at: string | null;
}

/** Per-destination consignments for a split-delivery order (empty for normal orders). */
export function useOrderConsignments(orderId: string | undefined) {
  return useQuery({
    queryKey: ["order-consignments", orderId],
    enabled: !!orderId,
    queryFn: async (): Promise<OrderConsignment[]> => {
      const { data, error } = await (supabase as any)
        .from("order_consignments")
        .select("*")
        .eq("order_id", orderId!)
        .order("sequence_no");
      if (error) throw error;
      return (data ?? []) as OrderConsignment[];
    },
  });
}

export function consignmentAddressLines(c: OrderConsignment): string[] {
  return [
    c.company_name,
    c.contact_name,
    c.line1,
    c.line2,
    [c.suburb, c.city].filter(Boolean).join(", "),
    [c.province, c.postal_code].filter(Boolean).join(" "),
  ].filter((x): x is string => !!x && x.trim().length > 0);
}

/** Courier tracking page for common South African carriers, when known. */
export function trackingUrl(carrier: string | null, number: string | null): string | null {
  if (!number) return null;
  const c = (carrier ?? "").toLowerCase();
  const n = encodeURIComponent(number);
  if (c.includes("courier guy")) return `https://portal.thecourierguy.co.za/track?ref=${n}`;
  if (c.includes("aramex")) return `https://www.aramex.co.za/tools/track?l=${n}`;
  if (c.includes("dhl")) return `https://www.dhl.com/za-en/home/tracking.html?tracking-id=${n}`;
  if (c.includes("pargo")) return `https://pargo.co.za/track-trace/?code=${n}`;
  return null;
}
