import { ExternalLink, MapPin, Truck } from "lucide-react";
import { consignmentAddressLines, trackingUrl, useOrderConsignments } from "@/hooks/useOrderConsignments";

/** Per-destination delivery and tracking cards for split-delivery orders. */
export function ConsignmentTracking({ orderId }: { orderId: string }) {
  const { data: consignments = [] } = useOrderConsignments(orderId);
  if (!consignments.length) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-foreground">
        Delivering to {consignments.length} addresses
      </p>
      {consignments.map((c) => {
        const copies = c.allocations.reduce((s, a) => s + a.quantity, 0);
        const url = trackingUrl(c.tracking_carrier, c.tracking_number);
        const [title, ...rest] = consignmentAddressLines(c);
        return (
          <div key={c.id} className="rounded-md border bg-muted/20 p-3 text-xs space-y-1">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-1.5">
                <MapPin className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />
                <div>
                  <p className="font-medium">{title}</p>
                  <p className="text-muted-foreground">{rest.join(", ")}</p>
                </div>
              </div>
              <span className="text-muted-foreground whitespace-nowrap">{copies} copies</span>
            </div>
            {c.allocations.length > 1 && (
              <p className="text-muted-foreground pl-5">
                {c.allocations.map((a) => `${a.quantity} × ${a.product_name ?? `Item ${a.line_no}`}`).join(" · ")}
              </p>
            )}
            <div className="pl-5">
              {c.dispatched_at ? (
                <p className="text-sky-900 dark:text-sky-300 flex items-center gap-1.5 flex-wrap">
                  <Truck className="h-3.5 w-3.5" />
                  Dispatched{c.tracking_carrier ? ` via ${c.tracking_carrier}` : ""}
                  <span className="font-mono">({c.tracking_number})</span>
                  {url && (
                    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 underline">
                      Track parcel <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </p>
              ) : (
                <p className="text-muted-foreground">Not dispatched yet</p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
