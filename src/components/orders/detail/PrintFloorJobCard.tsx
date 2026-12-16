import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Factory, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { callPrintFloor } from "@/lib/printfloor/api";
import { printFloorKeys, usePrintFloorDispatch, usePrintFloorSwitchedOn } from "@/hooks/usePrintFloor";

const STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  pending: { label: "Waiting to send", variant: "secondary" },
  sending: { label: "Sending…", variant: "secondary" },
  sent: { label: "At the factory", variant: "default" },
  failed: { label: "Not sent — failed", variant: "destructive" },
  skipped: { label: "Not sent", variant: "outline" },
};

const PROGRESS_WORDS: Record<string, string> = {
  started: "In progress",
  resumed: "In progress",
  completed: "Done",
  held: "On hold",
  skipped: "Skipped",
};

/** Factory hand-off for one job. Shown only to people allowed to see it, and only when PrintFloor is in use. */
export function PrintFloorJobCard({ jobId, tenantId }: { jobId: string; tenantId: string | null }) {
  const qc = useQueryClient();
  const dispatch = usePrintFloorDispatch(jobId);
  const switchedOn = usePrintFloorSwitchedOn(tenantId, jobId);
  const [confirmResend, setConfirmResend] = useState(false);

  const send = useMutation({
    mutationFn: (force: boolean) => callPrintFloor("printfloor-dispatch", { action: "send", job_id: jobId, force }),
    onSuccess: () => toast.success("Sent to PrintFloor"),
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: printFloorKeys.dispatch(jobId) });
      qc.invalidateQueries({ queryKey: ["order-detail"] });
    },
  });

  const d = dispatch.data;
  if (dispatch.isError || switchedOn.isError) {
    return <p role="alert" className="text-xs text-destructive">Could not check PrintFloor access. Please reload and try again.</p>;
  }
  if (!d && !switchedOn.data) return null;

  const status = d ? STATUS[d.status] : null;
  const progress = d?.floor_progress ?? [];
  const sent = d?.status === "sent";
  const warnings = sent && Array.isArray(d?.warnings) ? d.warnings.filter((w) => typeof w === "string" && w) : [];

  return (
    <div className="space-y-2 rounded-lg border bg-card p-3" data-testid="printfloor-job-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Factory className="h-4 w-4 text-primary" aria-hidden /> PrintFloor
          {status ? <Badge variant={status.variant}>{status.label}</Badge> : <Badge variant="outline">Not sent yet</Badge>}
          {d?.floor_reference && <span className="font-mono font-normal text-muted-foreground">{d.floor_reference}</span>}
        </div>
        {switchedOn.data && d?.status !== "sending" && (
          <Button
            size="sm"
            variant="outline"
            disabled={send.isPending}
            onClick={() => (sent ? setConfirmResend(true) : send.mutate(false))}
          >
            {send.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            {sent ? "Send again" : d ? "Try again" : "Send to PrintFloor"}
          </Button>
        )}
      </div>

      {d?.last_error && !sent && <p className="text-xs text-destructive">{d.last_error}</p>}
      {sent && d?.floor_status && (
        <p className="text-xs">
          <span className="text-muted-foreground">Latest from the factory:</span> {d.floor_status}
        </p>
      )}

      {!!warnings.length && (
        <div
          role="status"
          className="flex gap-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900"
          data-testid="printfloor-warnings"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div>
            <p className="font-medium">The factory could not match everything exactly — please check:</p>
            <ul className="list-disc pl-4">
              {warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          </div>
        </div>
      )}

      {sent && !!d?.stages?.length && (
        <ul className="flex flex-wrap gap-1.5">
          {d.stages.map((s, i) => {
            const hit = progress.find(
              (p) => (p.stage_name ?? "") === s.stage_name && (p.part || "whole") === (s.part || "whole"),
            );
            const word = hit ? PROGRESS_WORDS[hit.status] ?? hit.status : null;
            return (
              <li
                key={`${i}-${s.stage_name}`}
                className={`rounded border px-2 py-0.5 text-[11px] ${
                  hit?.status === "completed" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : word ? "border-primary/40 bg-primary/5" : "text-muted-foreground"
                }`}
              >
                {s.stage_name}
                {s.specification_name ? ` · ${s.specification_name}` : ""}
                {s.part && s.part !== "whole" ? ` (${s.part})` : ""}
                {s.added_by_factory ? " · added by the factory" : ""}
                {word ? ` · ${word}` : ""}
              </li>
            );
          })}
        </ul>
      )}

      <AlertDialog open={confirmResend} onOpenChange={setConfirmResend}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send this job to PrintFloor again?</AlertDialogTitle>
            <AlertDialogDescription>
              The factory already has this job. Sending again updates the same job there — it does not create a second one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => send.mutate(true)}>Send again</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
