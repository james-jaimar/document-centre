import { useTenantContext } from "@/hooks/useTenantContext";
import { PrintFloorPanel } from "@/components/printfloor/PrintFloorPanel";

export function PrintFloorTab() {
  const { tenantId } = useTenantContext();
  if (!tenantId) return <p className="text-sm text-muted-foreground">Choose a print shop first.</p>;
  return <PrintFloorPanel tenantId={tenantId} />;
}
