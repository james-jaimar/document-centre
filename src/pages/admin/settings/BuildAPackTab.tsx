import { useEffect, useState } from "react";
import { Boxes, Loader2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useBuildAPackEnabled, usePackingPrices } from "@/hooks/useProgrammes";
import { useUpsertTenantSetting } from "@/hooks/useTenantSettings";
import { PACKING_OPTIONS, type PackingPriceKey } from "@/lib/programmes/rules";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";

type Row = { enabled: boolean; per_pack: string; setup: string };
const amount = (v: string) => (v.trim() === "" ? null : Number(v));
const valid = (v: string) => v.trim() === "" || (Number.isFinite(Number(v)) && Number(v) >= 0);

export function BuildAPackTab() {
  const feature = useBuildAPackEnabled();
  const prices = usePackingPrices();
  const update = useUpsertTenantSetting();
  const qc = useQueryClient();
  const [rows, setRows] = useState<Record<PackingPriceKey, Row> | null>(null);
  useEffect(() => {
    if (prices.data && !rows) setRows(Object.fromEntries(PACKING_OPTIONS.map(({ key }) => [key, { enabled: prices.data[key].enabled, per_pack: prices.data[key].per_pack?.toString() ?? "", setup: prices.data[key].setup?.toString() ?? "" }])) as Record<PackingPriceKey, Row>);
  }, [prices.data, rows]);
  const set = (key: PackingPriceKey, patch: Partial<Row>) => setRows((r) => (r ? { ...r, [key]: { ...r[key], ...patch } } : r));
  const allValid = !!rows && PACKING_OPTIONS.every(({ key }) => valid(rows[key].per_pack) && valid(rows[key].setup));

  return <section className="max-w-3xl space-y-6">
    <div className="flex items-center gap-3"><Boxes className="h-6 w-6 text-primary" /><h2 className="text-lg font-semibold">Build a Pack</h2></div>
    <p className="text-sm text-muted-foreground">Customers plan a whole print programme: saved documents, packs, quantities and delivery locations. Documents come from the customer bookshelf, so the bookshelf must be switched on too.</p>
    <div className="flex items-center justify-between gap-6 border-y border-border py-5">
      <Label htmlFor="build-a-pack-enabled" className="text-base">Offer Build a Pack in this shop</Label>
      {feature.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Switch id="build-a-pack-enabled" checked={feature.data === true} disabled={update.isPending || feature.isError} onCheckedChange={async (enabled) => {
        try {
          await update.mutateAsync({ category: "build_a_pack", setting_key: "enabled", setting_value: enabled, value_type: "boolean" });
          await qc.invalidateQueries({ queryKey: ["build-a-pack-enabled"] });
          toast.success(enabled ? "Build a Pack switched on" : "Build a Pack switched off");
        } catch (error) { toast.error(error instanceof Error ? error.message : "Could not update Build a Pack"); }
      }} />}
    </div>
    {feature.isError && <p className="text-destructive">Could not load the Build a Pack setting.</p>}

    <div className="space-y-3">
      <h3 className="font-semibold">Packing options and prices</h3>
      <p className="text-sm text-muted-foreground">Tick the options your team can deliver. Prices exclude VAT. Leave a price empty to show customers “to be confirmed” instead of a figure; enter 0 if it is free.</p>
      {prices.isLoading || !rows ? <Loader2 className="h-4 w-4 animate-spin" /> : <ul className="divide-y divide-border border-y border-border">
        {PACKING_OPTIONS.map(({ key, label, help }) => <li key={key} className="grid gap-3 py-4 sm:grid-cols-[1fr_9rem_9rem] sm:items-end">
          <div className="flex items-start gap-3"><Checkbox id={`packing-${key}`} className="mt-1" checked={rows[key].enabled} onCheckedChange={(v) => set(key, { enabled: v === true })} />
            <div><Label htmlFor={`packing-${key}`} className="text-sm font-medium">{label}</Label><p className="text-xs text-muted-foreground">{help}</p></div></div>
          <div className="space-y-1"><Label htmlFor={`packing-${key}-each`} className="text-xs">Price per pack</Label><Input id={`packing-${key}-each`} type="number" min={0} step="0.01" inputMode="decimal" placeholder="To be confirmed" value={rows[key].per_pack} aria-invalid={!valid(rows[key].per_pack)} onChange={(e) => set(key, { per_pack: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor={`packing-${key}-setup`} className="text-xs">Set-up fee per pack type</Label><Input id={`packing-${key}-setup`} type="number" min={0} step="0.01" inputMode="decimal" placeholder="None" value={rows[key].setup} aria-invalid={!valid(rows[key].setup)} onChange={(e) => set(key, { setup: e.target.value })} /></div>
        </li>)}
      </ul>}
      <Button disabled={!allValid || update.isPending} onClick={async () => {
        if (!rows) return;
        try {
          await update.mutateAsync({ category: "build_a_pack", setting_key: "packing_prices", value_type: "json",
            setting_value: Object.fromEntries(PACKING_OPTIONS.map(({ key }) => [key, { enabled: rows[key].enabled, per_pack: amount(rows[key].per_pack), setup: amount(rows[key].setup) }])) });
          await qc.invalidateQueries({ queryKey: ["build-a-pack-packing-prices"] });
          toast.success("Packing options saved");
        } catch (error) { toast.error(error instanceof Error ? error.message : "Could not save packing options"); }
      }}>{update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save packing options</Button>
    </div>
  </section>;
}
