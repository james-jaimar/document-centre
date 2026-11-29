import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Printer, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { updateOrderStatus } from "@/lib/orders/mutations";
import {
  consignmentAddressLines,
  useOrderConsignments,
  type OrderConsignment,
} from "@/hooks/useOrderConsignments";

interface Props {
  order: { id: string; order_number?: string | null; admin_status: string };
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

function printDeliveryNote(orderNumber: string, c: OrderConsignment, total: number) {
  const w = window.open("", "_blank", "width=800,height=900");
  if (!w) {
    toast({ title: "Pop-up blocked", description: "Allow pop-ups to print delivery notes.", variant: "destructive" });
    return;
  }
  const rows = c.allocations
    .map((a) => `<tr><td>${esc(a.line_no)}</td><td>${esc(a.product_name ?? "Item")}</td><td style="text-align:right">${esc(a.quantity)}</td></tr>`)
    .join("");
  w.document.write(`<!doctype html><html><head><title>${esc(c.reference)}</title>
<style>body{font-family:Arial,sans-serif;padding:32px;color:#111}h1{font-size:22px;margin:0}table{width:100%;border-collapse:collapse;margin-top:16px}
td,th{border-bottom:1px solid #ddd;padding:8px;text-align:left;font-size:13px}.muted{color:#666;font-size:12px}.box{border:1px solid #ccc;padding:12px;margin-top:16px}
.sig{margin-top:48px;display:flex;gap:32px}.sig div{flex:1;border-top:1px solid #333;padding-top:4px;font-size:12px}</style></head><body>
<h1>Delivery Note ${esc(c.reference)}</h1>
<div class="muted">Order ${esc(orderNumber)} · Consignment ${esc(c.sequence_no)} of ${esc(total)}</div>
<div class="box"><strong>Deliver to</strong><br>${consignmentAddressLines(c).map(esc).join("<br>")}
${c.phone ? `<br>Tel: ${esc(c.phone)}` : ""}${c.instructions ? `<br><em>${esc(c.instructions)}</em>` : ""}</div>
<table><thead><tr><th>#</th><th>Item</th><th style="text-align:right">Copies</th></tr></thead><tbody>${rows}</tbody></table>
${c.tracking_number ? `<p class="muted">Carrier: ${esc(c.tracking_carrier ?? "")} · Tracking: ${esc(c.tracking_number)}</p>` : ""}
<div class="sig"><div>Received by (name)</div><div>Signature</div><div>Date</div></div>
<script>window.onload=function(){window.print()}</script></body></html>`);
  w.document.close();
}

function ConsignmentRow({ c, orderNumber, total, onDispatched }: {
  c: OrderConsignment; orderNumber: string; total: number;
  onDispatched: (allDone: boolean, c: OrderConsignment, carrier: string, tracking: string) => Promise<void>;
}) {
  const [carrier, setCarrier] = useState(c.tracking_carrier ?? "");
  const [tracking, setTracking] = useState(c.tracking_number ?? "");
  const [busy, setBusy] = useState(false);
  const copies = c.allocations.reduce((s, a) => s + a.quantity, 0);

  const dispatch = async () => {
    setBusy(true);
    try {
      const { data, error } = await (supabase as any).rpc("dispatch_order_consignment", {
        _consignment_id: c.id, _carrier: carrier.trim(), _tracking: tracking.trim(),
      });
      if (error) throw error;
      await onDispatched(!!data?.all_dispatched, c, carrier.trim(), tracking.trim());
    } catch (e: any) {
      toast({ title: "Dispatch failed", description: e?.message ?? "Could not save tracking", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-md border p-2 space-y-2" data-testid="consignment-row">
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs">
          <div className="font-semibold flex items-center gap-1.5">
            {c.reference}
            {c.dispatched_at && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
          </div>
          <div className="text-muted-foreground">{consignmentAddressLines(c).join(", ")}</div>
          <div className="mt-1">
            {c.allocations.map((a) => (
              <div key={a.line_no}>{a.quantity} × {a.product_name ?? `Item ${a.line_no}`}</div>
            ))}
          </div>
          <div className="text-muted-foreground mt-0.5">{copies} copies{c.method_label ? ` · ${c.method_label}` : ""}</div>
        </div>
        <Button size="sm" variant="outline" className="h-7 text-xs shrink-0" onClick={() => printDeliveryNote(orderNumber, c, total)}>
          <Printer className="h-3 w-3 mr-1" /> Delivery note
        </Button>
      </div>
      {c.dispatched_at ? (
        <div className="text-xs text-muted-foreground flex items-center gap-1.5">
          <Truck className="h-3.5 w-3.5" />
          {c.tracking_carrier ? `${c.tracking_carrier} · ` : ""}<span className="font-mono">{c.tracking_number}</span>
        </div>
      ) : (
        <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
          <div>
            <Label className="text-[11px]">Carrier</Label>
            <Input value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="e.g. The Courier Guy" className="h-7 text-xs" />
          </div>
          <div>
            <Label className="text-[11px]">Tracking number</Label>
            <Input value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="Required" className="h-7 text-xs" />
          </div>
          <Button size="sm" className="h-7 text-xs" disabled={busy || !tracking.trim()} onClick={dispatch}>
            {busy ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Truck className="h-3 w-3 mr-1" />}
            Dispatched
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Split-delivery dispatch: one delivery note and tracking number per
 * destination. When the last consignment ships, the order moves to
 * Dispatched through the normal status flow (which emails the customer).
 */
export function DispatchConsignmentsPanel({ order }: Props) {
  const qc = useQueryClient();
  const { data: consignments = [] } = useOrderConsignments(order.id);
  if (!consignments.length) return null;
  const done = consignments.filter((c) => c.dispatched_at).length;
  const orderNumber = order.order_number ?? "";

  const onDispatched = async (allDone: boolean, last: OrderConsignment, carrier: string, tracking: string) => {
    await qc.invalidateQueries({ queryKey: ["order-consignments", order.id] });
    if (allDone && order.admin_status !== "dispatched" && order.admin_status !== "completed") {
      const all = consignments.map((c) =>
        c.id === last.id ? { ...c, tracking_carrier: carrier, tracking_number: tracking } : c,
      );
      await updateOrderStatus({
        order_id: order.id,
        admin_status: "dispatched" as any,
        tracking_number: all.map((c) => `${c.reference.split("-").pop()}: ${c.tracking_number}`).join(", "),
        tracking_carrier: Array.from(new Set(all.map((c) => c.tracking_carrier).filter(Boolean))).join(" / ") || undefined,
      });
      await qc.invalidateQueries({ queryKey: ["order-detail"] });
      await qc.invalidateQueries({ queryKey: ["orders"] });
      toast({ title: "All consignments dispatched", description: "Order marked dispatched and the customer has been emailed." });
    } else {
      toast({ title: "Consignment dispatched", description: allDone ? "All consignments are on their way." : "Tracking saved." });
    }
  };

  return (
    <div className="rounded-lg border bg-card p-3 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          Dispatch consignments
        </span>
        <span className="text-xs text-muted-foreground">{done} of {consignments.length} dispatched</span>
      </div>
      {consignments.map((c) => (
        <ConsignmentRow key={c.id} c={c} orderNumber={orderNumber} total={consignments.length} onDispatched={onDispatched} />
      ))}
    </div>
  );
}
