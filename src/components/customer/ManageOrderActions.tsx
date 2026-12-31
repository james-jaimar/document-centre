import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { X, PencilLine, ChevronDown, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CancelOrderDialog } from "@/components/orders/CancelOrderDialog";
import { canCustomerCancel, reopenBlocker } from "../../../supabase/functions/order-engine/customer-order-rules";
import { formatPrice } from "@/lib/formatCurrency";
import { useTenantSlug } from "@/hooks/useTenantSlug";

type Job = { id: string; job_status?: string | null; configuration?: any };

interface Props {
  order: any;
  jobs: Job[];
  onAfterChange?: () => void;
  /** "menu" tucks both actions behind one Manage button; "buttons" shows them side by side. */
  variant?: "menu" | "buttons";
}

const isCancelled = (order: any) => order.order_status === "cancelled" || order.admin_status === "cancelled";

/**
 * A placed order is locked for customers (owner rule): no artwork, item or quantity
 * changes. Before the branch picks it up they may cancel it, or cancel it and reopen
 * its items as new editable drafts. Renders nothing once neither is possible.
 */
export function ManageOrderActions({ order, jobs, onAfterChange, variant = "menu" }: Props) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { tenantPath } = useTenantSlug();
  const [dialog, setDialog] = useState<"cancel" | "reopen" | null>(null);

  if (isCancelled(order) || !canCustomerCancel(order, jobs)) return null;

  const reopenUnavailable = reopenBlocker(order, jobs);
  const amountPaid = Number(order.amount_paid ?? 0);
  const currency = order.currency ?? "ZAR";

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["order-detail", order.id] });
    qc.invalidateQueries({ queryKey: ["user-orders"] });
    qc.invalidateQueries({ queryKey: ["all_orders"] });
    onAfterChange?.();
  };
  // Open after the menu has closed, so the menu and the dialog never fight over focus.
  const open = (which: "cancel" | "reopen") => window.setTimeout(() => setDialog(which), 0);

  return (
    <>
      {variant === "buttons" ? (
        <>
          <Button size="sm" variant="outline" disabled={!!reopenUnavailable} title={reopenUnavailable ?? undefined} onClick={() => setDialog("reopen")}>
            <PencilLine className="mr-1.5 h-3.5 w-3.5" />
            Cancel &amp; edit as new order
          </Button>
          <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDialog("cancel")}>
            <X className="mr-1.5 h-3.5 w-3.5" />
            Cancel order
          </Button>
        </>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline">
              Manage
              <ChevronDown className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuLabel className="text-xs font-normal leading-relaxed text-muted-foreground">
              A placed order can't be changed. Until the branch starts on it, you can cancel it,
              or cancel it and reopen the items as a new order.
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!!reopenUnavailable} onSelect={() => open("reopen")}>
              <PencilLine className="mr-2 h-4 w-4" />
              Cancel &amp; edit as new order
            </DropdownMenuItem>
            {reopenUnavailable && (
              <p className="px-2 pb-1.5 pl-8 text-xs text-muted-foreground">{reopenUnavailable}</p>
            )}
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => open("cancel")}>
              <X className="mr-2 h-4 w-4" />
              Cancel order
            </DropdownMenuItem>
            {amountPaid > 0 && (
              <>
                <DropdownMenuSeparator />
                <p className="px-2 py-1.5 text-xs text-muted-foreground">
                  You've paid {formatPrice(amountPaid, currency)}. If you cancel, the branch will
                  process a refund and let you know by email.
                </p>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <CancelOrderDialog
        open={dialog !== null}
        onOpenChange={(isOpen) => { if (!isOpen) setDialog(null); }}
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
    </>
  );
}

/** One quiet line explaining why a placed order has no Manage actions any more. */
export function ManageOrderNote({ order, jobs }: Pick<Props, "order" | "jobs">) {
  if (isCancelled(order) || canCustomerCancel(order, jobs)) return null;
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <Info className="mt-0.5 h-4 w-4 shrink-0" />
      This order is with the branch and can no longer be cancelled or changed here. If something
      needs to change, send a message and the branch will respond.
    </p>
  );
}
