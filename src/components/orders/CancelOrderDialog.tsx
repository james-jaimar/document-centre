import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cancelAndReopenOrder, cancelOrder } from "@/lib/orders/mutations";
import { formatPrice } from "@/lib/formatCurrency";

interface CancelOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  orderNumber: string;
  amountPaid: number;
  currency: string;
  /** Who is cancelling; wording differs for the customer's own order. */
  audience?: "staff" | "customer";
  /** Customer only: cancel, then bring the items back as editable drafts. */
  reopen?: boolean;
  onCancelled?: (draftOrderIds?: string[]) => void;
}

export function CancelOrderDialog({
  open,
  onOpenChange,
  orderId,
  orderNumber,
  amountPaid,
  currency,
  audience = "staff",
  reopen = false,
  onCancelled,
}: CancelOrderDialogProps) {
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const queryClient = useQueryClient();

  const hasPayment = Number(amountPaid) > 0;
  const customer = audience === "customer";
  const needsReason = !reopen;

  const handleConfirm = async () => {
    if (needsReason && reason.trim().length < 3) {
      toast.error("Please provide a cancellation reason");
      return;
    }
    setSubmitting(true);
    try {
      let drafts: string[] | undefined;
      if (reopen) {
        const result = await cancelAndReopenOrder({ order_id: orderId });
        drafts = result.draft_order_ids;
        toast.success(
          drafts.length === 1
            ? "Order cancelled — your item is open to edit. Add it to your cart when you're happy."
            : `Order cancelled — ${drafts.length} items are back in your orders as drafts to edit and place again.`,
        );
      } else {
        const result = await cancelOrder({ order_id: orderId, reason: reason.trim() });
        toast.success(
          result.refund_pending
            ? customer ? "Order cancelled — the branch will process your refund" : "Order cancelled — payment is outstanding for refund"
            : "Order cancelled",
        );
      }
      queryClient.invalidateQueries({ queryKey: ["order-detail", orderId] });
      queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
      onOpenChange(false);
      setReason("");
      onCancelled?.(drafts);
    } catch (e: any) {
      toast.error(e.message || "Failed to cancel order");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {reopen ? `Cancel order ${orderNumber} and edit it as a new order?` : `Cancel order ${orderNumber}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {reopen
              ? "This order will be cancelled and its items reopened as drafts you can edit. They are priced at today's prices, and placing them again creates a new order with a new invoice. This can't be undone."
              : customer
                ? "This cancels the whole order. This can't be undone, and we'll confirm it by email."
                : "This will cancel the order and all in-progress jobs. The customer will be notified by email."}
            {hasPayment && (
              <span className="mt-2 block rounded-md border border-destructive/40 bg-destructive/10 p-2 text-destructive">
                {customer
                  ? `You've paid ${formatPrice(Number(amountPaid), currency)} on this order. The branch will process your refund once it is cancelled.`
                  : `⚠ Payment of ${formatPrice(Number(amountPaid), currency)} has been received. Cancelling will leave a refund outstanding — record a refund separately once processed.`}
              </span>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {needsReason && (
          <div className="space-y-2">
            <Label htmlFor="cancel-reason">
              {customer ? "Why are you cancelling? (shared with the branch)" : "Reason (required, shared with customer)"}
            </Label>
            <Textarea
              id="cancel-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={customer ? "e.g. I ordered the wrong quantity" : "e.g. Customer requested cancellation"}
              rows={3}
            />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={submitting}>Keep order</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              handleConfirm();
            }}
            disabled={submitting || (needsReason && reason.trim().length < 3)}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {submitting ? "Cancelling..." : reopen ? "Cancel & edit as new order" : "Cancel order"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
