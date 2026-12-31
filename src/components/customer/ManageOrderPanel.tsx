import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { X, PencilLine, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CancelOrderDialog } from "@/components/orders/CancelOrderDialog";
import { canCustomerCancel, reopenBlocker } from "../../../supabase/functions/order-engine/customer-order-rules";
import { formatPrice } from "@/lib/formatCurrency";
import { useTenantSlug } from "@/hooks/useTenantSlug";

type Job = { id: string; job_status?: string | null; configuration?: any };

interface Props {
  order: any;
  jobs: Job[];
  onAfterChange?: () => void;
}

/**
 * A placed order is locked for customers (owner rule): no artwork, item or quantity
 * changes. Before the branch picks it up they may cancel it, or cancel it and reopen
 * its items as new editable drafts.
 */
export function ManageOrderPanel({ order, jobs, onAfterChange }: Props) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { tenantPath } = useTenantSlug();
  const [dialog, setDialog] = useState<"cancel" | "reopen" | null>(null);

  if (order.order_status === "cancelled" || order.admin_status === "cancelled") return null;

  if (!canCustomerCancel(order, jobs)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Manage order</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            This order is with the branch and can no longer be cancelled or changed here.
            If something needs to change, send a message below and the branch will respond.
          </p>
        </CardContent>
      </Card>
    );
  }

  const reopenUnavailable = reopenBlocker(order, jobs);
  const amountPaid = Number(order.amount_paid ?? 0);
  const currency = order.currency ?? "ZAR";

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["order-detail", order.id] });
    qc.invalidateQueries({ queryKey: ["user-orders"] });
    onAfterChange?.();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Manage order</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          A placed order can't be changed. Until the branch starts on it, you can cancel it,
          or cancel it and reopen the items as a new order to edit and place again.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!!reopenUnavailable} onClick={() => setDialog("reopen")}>
            <PencilLine className="h-3.5 w-3.5 mr-1.5" />
            Cancel &amp; edit as new order
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="text-destructive hover:text-destructive"
            onClick={() => setDialog("cancel")}
          >
            <X className="h-3.5 w-3.5 mr-1.5" />
            Cancel order
          </Button>
        </div>
        {reopenUnavailable && <p className="text-xs text-muted-foreground">{reopenUnavailable}</p>}
        {amountPaid > 0 && (
          <p className="text-xs text-amber-600 dark:text-amber-400 flex items-start gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            You've paid {formatPrice(amountPaid, currency)} on this order. If you cancel,
            the branch will process a refund and let you know by email.
          </p>
        )}
      </CardContent>

      <CancelOrderDialog
        open={dialog !== null}
        onOpenChange={(open) => { if (!open) setDialog(null); }}
        orderId={order.id}
        orderNumber={order.order_number ?? order.id.slice(0, 8)}
        amountPaid={amountPaid}
        currency={currency}
        audience="customer"
        reopen={dialog === "reopen"}
        onCancelled={(draftOrderIds) => {
          refresh();
          qc.invalidateQueries({ queryKey: ["orders"] });
          if (draftOrderIds?.length === 1) navigate(tenantPath(`orders/${draftOrderIds[0]}/build`));
          else if (draftOrderIds?.length) navigate(tenantPath("orders"));
        }}
      />
    </Card>
  );
}
