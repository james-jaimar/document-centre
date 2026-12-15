import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { SearchCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { callPrintFloor, PART_LABELS, type PrintFloorPlan } from "@/lib/printfloor/api";
import { useRecentJobs } from "@/hooks/usePrintFloor";

export function PlanSummary({ plan }: { plan: PrintFloorPlan }) {
  if (plan.mode === "none") {
    return (
      <p className="text-sm text-destructive">
        Nothing would be sent: no rule matches this job and its product has no factory product code.
      </p>
    );
  }
  if (plan.mode === "preset") {
    return (
      <p className="text-sm">
        Sent with factory product code <span className="font-mono font-medium">{plan.sku}</span> — PrintFloor applies
        that preset's own stages.
      </p>
    );
  }
  return (
    <div className="space-y-1">
      {plan.sku && (
        <p className="text-sm text-muted-foreground">
          Filed under factory product code <span className="font-mono">{plan.sku}</span>.
        </p>
      )}
      <ol className="list-decimal space-y-0.5 pl-5 text-sm">
        {plan.stages.map((s) => (
          <li key={`${s.sequence}-${s.stage_name}`}>
            {s.stage_name}
            {s.specification_name && <span> · {s.specification_name}</span>}
            {s.part !== "whole" && <span className="text-muted-foreground"> ({PART_LABELS[s.part].toLowerCase()})</span>}
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">
        PrintFloor adds its own trimming step when the work is printed several to a sheet or to the edge.
      </p>
    </div>
  );
}

export function CheckJobCard({ tenantId }: { tenantId: string }) {
  const jobs = useRecentJobs(tenantId);
  const [jobId, setJobId] = useState("");
  const preview = useMutation({
    mutationFn: (id: string) => callPrintFloor<PrintFloorPlan>("printfloor-dispatch", { action: "preview", job_id: id }),
  });

  return (
    <section className="space-y-4 rounded-lg border bg-card p-5">
      <div>
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <SearchCheck className="h-5 w-5 text-primary" aria-hidden /> Check a real job
        </h3>
        <p className="text-sm text-muted-foreground">
          Pick a recent job to see exactly what would go to the factory. Nothing is sent.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Select value={jobId} onValueChange={setJobId}>
          <SelectTrigger className="w-80 max-w-full" aria-label="Recent job">
            <SelectValue placeholder={jobs.isLoading ? "Loading jobs…" : "Choose a recent job"} />
          </SelectTrigger>
          <SelectContent>
            {(jobs.data ?? []).map((j) => (
              <SelectItem key={j.id} value={j.id}>
                {j.job_number} — {j.product_name ?? "Job"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="outline" disabled={!jobId || preview.isPending} onClick={() => preview.mutate(jobId)}>
          Show what would be sent
        </Button>
      </div>
      {jobs.data && !jobs.data.length && <p className="text-sm text-muted-foreground">This print shop has no placed jobs yet.</p>}
      {preview.isError && <p className="text-sm text-destructive">{(preview.error as Error).message}</p>}
      {preview.data && !preview.isPending && <PlanSummary plan={preview.data} />}
    </section>
  );
}
