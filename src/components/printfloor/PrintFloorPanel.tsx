import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Factory, Loader2 } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { callPrintFloor, type PrintFloorView } from "@/lib/printfloor/api";
import { printFloorKeys, usePrintFloorConnection } from "@/hooks/usePrintFloor";
import { ConnectionCard } from "./ConnectionCard";
import { StagesCard } from "./StagesCard";
import { RulesCard } from "./RulesCard";
import { ProductsCard } from "./ProductsCard";
import { CheckJobCard } from "./CheckJobCard";

interface Props {
  tenantId: string;
  /** The system area may decide whether this print shop can use PrintFloor at all. */
  canSetAvailability?: boolean;
}

export function PrintFloorPanel({ tenantId, canSetAvailability = false }: Props) {
  const qc = useQueryClient();
  const view = usePrintFloorConnection(tenantId);

  const setAvailable = useMutation({
    mutationFn: (available: boolean) =>
      callPrintFloor<PrintFloorView>("printfloor-settings", { action: "set_available", tenant_id: tenantId, available }),
    onSuccess: (_data, available) => {
      qc.invalidateQueries({ queryKey: printFloorKeys.connection(tenantId) });
      qc.invalidateQueries({ queryKey: ["printfloor", "all-connections"] });
      toast.success(available ? "PrintFloor is now available to this print shop" : "PrintFloor removed from this print shop");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (view.isLoading) {
    return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>;
  }
  if (view.isError || !view.data) {
    return <p className="text-sm text-destructive">{(view.error as Error)?.message ?? "Could not load the PrintFloor settings."}</p>;
  }

  const available = view.data.available;

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex items-center gap-3">
        <Factory className="h-6 w-6 text-primary" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold">PrintFloor factory link</h2>
          <p className="text-sm text-muted-foreground">
            Approved jobs go straight to the factory's schedule in PrintFloor, and stage progress comes back onto the order.
          </p>
        </div>
      </div>

      {canSetAvailability && (
        <div className="flex items-center justify-between gap-6 rounded-lg border bg-card p-5">
          <div>
            <Label htmlFor="pf-available" className="text-sm">Available to this print shop</Label>
            <p className="text-xs text-muted-foreground">
              When off, the shop cannot see or use these settings, and nothing is sent.
            </p>
          </div>
          <Switch
            id="pf-available"
            checked={available}
            disabled={setAvailable.isPending}
            onCheckedChange={(v) => setAvailable.mutate(v)}
          />
        </div>
      )}

      {!available ? (
        <p className="rounded-lg border bg-muted/30 p-5 text-sm text-muted-foreground">
          {canSetAvailability
            ? "Make PrintFloor available above to set up this print shop's connection."
            : "PrintFloor factory scheduling isn't switched on for your print shop yet. Get in touch with us to add it."}
        </p>
      ) : (
        <>
          <ConnectionCard tenantId={tenantId} view={view.data} />
          <StagesCard tenantId={tenantId} view={view.data} />
          <RulesCard tenantId={tenantId} />
          <ProductsCard tenantId={tenantId} />
          <CheckJobCard tenantId={tenantId} />
        </>
      )}
    </div>
  );
}
