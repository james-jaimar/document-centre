import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Layers, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { callPrintFloor, FLOOR_STATUS_CHOICES, type PrintFloorStage, type PrintFloorView } from "@/lib/printfloor/api";
import { printFloorKeys, usePrintFloorStages } from "@/hooks/usePrintFloor";

const NONE = "none";

function StatusChoice({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  return (
    <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
      <SelectTrigger className="h-8 w-40 text-xs" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>No change</SelectItem>
        {FLOOR_STATUS_CHOICES.map((s) => (
          <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function StagesCard({ tenantId, view }: { tenantId: string; view: PrintFloorView }) {
  const qc = useQueryClient();
  const stages = usePrintFloorStages(tenantId);
  const ready = !!view.connection?.endpoint_url && view.has_key;

  const sync = useMutation({
    mutationFn: () =>
      callPrintFloor<{ stage_count: number; option_count?: number; switched_off: number }>("printfloor-settings", {
        action: "sync_stages",
        tenant_id: tenantId,
      }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: printFloorKeys.stages(tenantId) });
      qc.invalidateQueries({ queryKey: printFloorKeys.connection(tenantId) });
      const options = data.option_count ?? 0;
      toast.success(
        `${data.stage_count} stage${data.stage_count === 1 ? "" : "s"}${options ? ` and ${options} stage option${options === 1 ? "" : "s"}` : ""} fetched from PrintFloor`,
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const setStatus = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<PrintFloorStage> }) => {
      const { error } = await (supabase as any).from("printfloor_stages").update(patch).eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: printFloorKeys.stages(tenantId) }),
    onError: (e: Error) => toast.error(e.message),
  });

  const list = stages.data ?? [];
  const syncedAt = view.connection?.stages_synced_at;

  return (
    <section className="space-y-4 rounded-lg border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <Layers className="h-5 w-5 text-primary" aria-hidden /> Factory stages
          </h3>
          <p className="text-sm text-muted-foreground">
            The stages come from PrintFloor, in the factory's own running order.
            {syncedAt ? ` Last fetched ${new Date(syncedAt).toLocaleString()}.` : ""}
          </p>
        </div>
        <Button variant="outline" disabled={!ready || sync.isPending} onClick={() => sync.mutate()}>
          {sync.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Fetch stages from PrintFloor
        </Button>
      </div>

      {stages.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : stages.isError ? (
        <p className="text-sm text-destructive">Could not load the stages.</p>
      ) : !list.length ? (
        <p className="text-sm text-muted-foreground">
          No stages yet. {ready ? "Fetch them from PrintFloor to start mapping." : "Finish the connection above first."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Stage</th>
                <th className="py-2 pr-3 font-medium">Group</th>
                <th className="py-2 pr-3 font-medium">When it starts, set the job to</th>
                <th className="py-2 font-medium">When it finishes, set the job to</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} className={`border-b last:border-0 ${s.is_active ? "" : "opacity-60"}`}>
                  <td className="py-2 pr-3">
                    {s.name}
                    {!s.is_active && <Badge variant="outline" className="ml-2">No longer in PrintFloor</Badge>}
                    {!!s.specifications?.length && (
                      <p className="text-xs text-muted-foreground">
                        {s.specifications.length} option{s.specifications.length === 1 ? "" : "s"}:{" "}
                        {s.specifications.map((x) => x.name).join(", ")}
                      </p>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-muted-foreground">{s.group_name ?? "—"}</td>
                  <td className="py-2 pr-3">
                    <StatusChoice
                      label={`${s.name} start status`}
                      value={s.on_start_status}
                      onChange={(v) => setStatus.mutate({ id: s.id, patch: { on_start_status: v } })}
                    />
                  </td>
                  <td className="py-2">
                    <StatusChoice
                      label={`${s.name} finish status`}
                      value={s.on_complete_status}
                      onChange={(v) => setStatus.mutate({ id: s.id, patch: { on_complete_status: v } })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">
            Factory updates only ever move a job forward, and never past Ready. Dispatch stays with your staff.
          </p>
        </div>
      )}
    </section>
  );
}
