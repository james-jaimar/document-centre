import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { GitBranch, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { PART_LABELS, type PrintFloorRule } from "@/lib/printfloor/api";
import {
  printFloorKeys,
  useChosenOptions,
  usePrintFloorRules,
  usePrintFloorStages,
  useShopProducts,
} from "@/hooks/usePrintFloor";

const ANY = "any";
const FACTORY_CHOOSES = "factory";

type Draft = {
  match_type: PrintFloorRule["match_type"];
  product_family_id: string;
  option_name: string;
  option_value: string;
  value_match: PrintFloorRule["value_match"];
  stage_id: string;
  specification_id: string;
  part: PrintFloorRule["part"];
};

const EMPTY: Draft = {
  match_type: "option",
  product_family_id: ANY,
  option_name: "",
  option_value: "",
  value_match: "contains",
  stage_id: "",
  specification_id: FACTORY_CHOOSES,
  part: "whole",
};

export function RulesCard({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const stages = usePrintFloorStages(tenantId);
  const rules = usePrintFloorRules(tenantId);
  const products = useShopProducts(tenantId);
  const chosen = useChosenOptions(tenantId);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const stageById = useMemo(() => new Map((stages.data ?? []).map((s) => [s.id, s])), [stages.data]);
  const productById = useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p])), [products.data]);
  const activeStages = (stages.data ?? []).filter((s) => s.is_active);
  const optionNames = Object.keys(chosen.data ?? {}).sort();
  const optionValues = chosen.data?.[draft.option_name] ?? [];
  const stageOptions = stageById.get(draft.stage_id)?.specifications ?? [];

  const invalidate = () => qc.invalidateQueries({ queryKey: printFloorKeys.rules(tenantId) });
  const table = () => (supabase as any).from("printfloor_stage_rules");

  const add = useMutation({
    mutationFn: async () => {
      const product = draft.product_family_id === ANY ? null : draft.product_family_id;
      const { error } = await table().insert({
        tenant_id: tenantId,
        match_type: draft.match_type,
        product_family_id: product,
        option_name: draft.match_type === "option" ? draft.option_name.trim() : null,
        option_value: draft.match_type === "option" ? draft.option_value.trim() || null : null,
        value_match: draft.value_match,
        stage_id: draft.stage_id,
        specification_id: draft.specification_id === FACTORY_CHOOSES ? null : draft.specification_id,
        part: draft.part,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      invalidate();
      setDraft((d) => ({ ...EMPTY, match_type: d.match_type, product_family_id: d.product_family_id, option_name: d.option_name }));
      toast.success("Rule added");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const update = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<PrintFloorRule> }) => {
      const { error } = await table().update(patch).eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSuccess: invalidate,
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await table().delete().eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSuccess: invalidate,
    onError: (e: Error) => toast.error(e.message),
  });

  const canAdd =
    !!draft.stage_id &&
    (draft.match_type !== "product" || draft.product_family_id !== ANY) &&
    (draft.match_type !== "option" || !!draft.option_name.trim());

  const describe = (r: PrintFloorRule) => {
    const product = r.product_family_id ? productById.get(r.product_family_id)?.name ?? "a removed product" : null;
    if (r.match_type === "always") return product ? `Every ${product} job` : "Every job";
    if (r.match_type === "product") return `Every ${product} job`;
    const value = r.option_value
      ? `${r.value_match === "contains" ? "contains" : "is"} “${r.option_value}”`
      : "is chosen (any value)";
    return `When ${r.option_name} ${value}${product ? ` on ${product}` : ""}`;
  };

  return (
    <section className="space-y-4 rounded-lg border bg-card p-5">
      <div>
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <GitBranch className="h-5 w-5 text-primary" aria-hidden /> Which stages a job needs
        </h3>
        <p className="text-sm text-muted-foreground">
          Each rule adds one factory stage. You only say which stages a job needs — PrintFloor runs them in its own
          order. Where a stage has options, pick the exact one so the factory schedules it at the right speed. Trimming
          needs no rule: PrintFloor adds it itself for work printed several to a sheet or to the edge.
        </p>
      </div>

      {!activeStages.length ? (
        <p className="text-sm text-muted-foreground">Fetch the factory stages first, then add rules here.</p>
      ) : (
        <>
          <div className="grid gap-3 rounded-md border bg-muted/30 p-3 md:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs">When</Label>
              <Select value={draft.match_type} onValueChange={(v) => set({ match_type: v as Draft["match_type"] })}>
                <SelectTrigger aria-label="When"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="always">Every job</SelectItem>
                  <SelectItem value="product">The job is this product</SelectItem>
                  <SelectItem value="option">This option is chosen</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{draft.match_type === "product" ? "Product" : "Only for product (optional)"}</Label>
              <Select value={draft.product_family_id} onValueChange={(v) => set({ product_family_id: v })}>
                <SelectTrigger aria-label="Product"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>{draft.match_type === "product" ? "Choose a product" : "Any product"}</SelectItem>
                  {(products.data ?? []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {draft.match_type === "option" && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="pf-opt-name" className="text-xs">Option</Label>
                  <Input
                    id="pf-opt-name"
                    list="pf-option-names"
                    placeholder="e.g. Finishing Option"
                    value={draft.option_name}
                    onChange={(e) => set({ option_name: e.target.value })}
                  />
                  <datalist id="pf-option-names">
                    {optionNames.map((n) => <option key={n} value={n} />)}
                  </datalist>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">The chosen value</Label>
                  <Select value={draft.value_match} onValueChange={(v) => set({ value_match: v as Draft["value_match"] })}>
                    <SelectTrigger aria-label="How the value is matched"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="contains">Contains these words</SelectItem>
                      <SelectItem value="exact">Is exactly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pf-opt-value" className="text-xs">Value (leave empty for any)</Label>
                  <Input
                    id="pf-opt-value"
                    list="pf-option-values"
                    placeholder="e.g. gloss lam"
                    value={draft.option_value}
                    onChange={(e) => set({ option_value: e.target.value })}
                  />
                  <datalist id="pf-option-values">
                    {optionValues.map((v) => <option key={v} value={v} />)}
                  </datalist>
                </div>
              </>
            )}
            <div className="space-y-1">
              <Label className="text-xs">Add factory stage</Label>
              <Select value={draft.stage_id} onValueChange={(v) => set({ stage_id: v, specification_id: FACTORY_CHOOSES })}>
                <SelectTrigger aria-label="Factory stage"><SelectValue placeholder="Choose a stage" /></SelectTrigger>
                <SelectContent>
                  {activeStages.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.group_name ? `${s.group_name} — ${s.name}` : s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!!stageOptions.length && (
              <div className="space-y-1">
                <Label className="text-xs">Stage option</Label>
                <Select value={draft.specification_id} onValueChange={(v) => set({ specification_id: v })}>
                  <SelectTrigger aria-label="Stage option"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={FACTORY_CHOOSES}>Let the factory choose</SelectItem>
                    {stageOptions.map((o) => (
                      <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs">For</Label>
              <Select value={draft.part} onValueChange={(v) => set({ part: v as Draft["part"] })}>
                <SelectTrigger aria-label="Part of the job"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(PART_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end">
              <Button disabled={!canAdd || add.isPending} onClick={() => add.mutate()}>
                <Plus className="mr-2 h-4 w-4" /> Add rule
              </Button>
            </div>
          </div>

          {rules.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : rules.isError ? (
            <p className="text-sm text-destructive">Could not load the rules.</p>
          ) : !rules.data?.length ? (
            <p className="text-sm text-muted-foreground">
              No rules yet. A good start: “Every job” → your prepress and packing stages, then one rule per finishing option.
            </p>
          ) : (
            <ul className="divide-y rounded-md border text-sm">
              {rules.data.map((r) => {
                const stage = stageById.get(r.stage_id);
                const optionGone =
                  !!r.specification_id && !!stage && !(stage.specifications ?? []).some((o) => o.id === r.specification_id);
                return (
                  <li key={r.id} className={`flex flex-wrap items-center gap-3 px-3 py-2 ${r.is_active ? "" : "opacity-60"}`}>
                    <span className="min-w-0 flex-1">
                      {describe(r)} <span className="text-muted-foreground">→</span>{" "}
                      <span className="font-medium">{stage?.name ?? "Removed stage"}</span>
                      {r.specification_name && <span className="font-medium"> · {r.specification_name}</span>}
                      {optionGone && (
                        <span className="text-destructive"> — option no longer in PrintFloor, so the factory chooses</span>
                      )}
                      {r.part !== "whole" && <span className="text-muted-foreground"> ({PART_LABELS[r.part].toLowerCase()})</span>}
                      {stage && !stage.is_active && <span className="text-destructive"> — stage no longer in PrintFloor</span>}
                    </span>
                    <Switch
                      checked={r.is_active}
                      aria-label={`Rule on: ${describe(r)}`}
                      onCheckedChange={(v) => update.mutate({ id: r.id, patch: { is_active: v } })}
                    />
                    <Button variant="ghost" size="sm" aria-label={`Delete rule: ${describe(r)}`} onClick={() => remove.mutate(r.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
