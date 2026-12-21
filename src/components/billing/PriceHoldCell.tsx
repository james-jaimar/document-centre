import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  formatHeldPrice,
  formatHoldDate,
  priceHoldState,
  type PriceHold,
} from "@/lib/subscriptionPriceHold";

interface Props {
  scope: "tenant" | "branch";
  subscriptionId?: string | null;
  hold?: PriceHold | null;
}

/** Platform view of a subscriber's 12-month price hold, with the anniversary action. */
export function PriceHoldCell({ scope, subscriptionId, hold }: Props) {
  const qc = useQueryClient();
  const renew = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("platform_renew_subscription_price" as any, {
        p_scope: scope,
        p_subscription_id: subscriptionId,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Moved to today's price and held for another 12 months.");
      qc.invalidateQueries({ queryKey: ["tenant_subscriptions"] });
      qc.invalidateQueries({ queryKey: ["platform-branch-subscriptions"] });
      qc.invalidateQueries({ queryKey: ["branch_subscriptions"] });
    },
    onError: (e: any) => toast.error(e.message || "Could not update the held price"),
  });

  const state = priceHoldState(hold);
  if (state === "not_started") return <span className="text-xs text-muted-foreground">Not paying yet</span>;

  const price = formatHeldPrice(hold);
  const until = formatHoldDate(hold?.price_guaranteed_until);

  return (
    <div className="space-y-1 text-sm" data-testid="price-hold">
      <div>
        {price ? <span className="font-medium">{price}/month</span> : <span className="text-muted-foreground">Price not recorded</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>{state === "review_due" ? "Hold ended" : "Held until"} {until}</span>
        {state === "ending_soon" && (
          <Badge variant="outline" className="bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">Give notice</Badge>
        )}
        {state === "review_due" && (
          <Badge variant="outline" className="bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400">Review due</Badge>
        )}
      </div>
      {state === "review_due" && subscriptionId && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={renew.isPending}
          onClick={() => {
            if (confirm("Move this subscription to today's price and hold it for another 12 months? Change the amount charged at your payment provider as well.")) {
              renew.mutate();
            }
          }}
        >
          {renew.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />} Move to today's price
        </Button>
      )}
    </div>
  );
}
