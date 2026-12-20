import { AlertCircle, Eye } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { FONT_SIGN_OFF_TEXT, describeFonts, fontGateState } from "../../../supabase/functions/order-engine/font-gate";

/** Customer-facing font result. Confirmation is enabled only once all the
 * preview pages are available; the parent saves the choice on the file. */
export default function FontNotice({ preflight, canConfirm, onConfirm }: {
  preflight: Record<string, unknown> | null;
  canConfirm: boolean;
  onConfirm: (accepted: boolean) => void;
}) {
  const notice = describeFonts(preflight);
  if (!notice) return null;
  const rejected = notice.tone === "reject";
  return (
    <div role={rejected ? "alert" : undefined} className={cn(
      "rounded-xl border p-2.5 text-xs space-y-1.5",
      rejected ? "border-destructive/40 bg-destructive/5 text-foreground" : "border-warning/40 bg-warning/10 text-foreground",
    )}>
      <p className="font-semibold flex items-center gap-1.5">
        {rejected ? <AlertCircle className="h-3.5 w-3.5 text-destructive shrink-0" /> : <Eye className="h-3.5 w-3.5 text-warning shrink-0" />}
        {notice.title}
      </p>
      {notice.lines.map((line) => <p key={line} className="text-muted-foreground">{line}</p>)}
      {!rejected && (
        <label className="flex items-start gap-2 pt-1 cursor-pointer">
          <Checkbox className="mt-0.5" checked={fontGateState(preflight) === "accepted"} disabled={!canConfirm}
            onCheckedChange={(value) => onConfirm(value === true)} />
          <span className="font-medium">{FONT_SIGN_OFF_TEXT}</span>
        </label>
      )}
      {!rejected && !canConfirm && <p className="text-muted-foreground">You can confirm once every preview page has finished loading.</p>}
    </div>
  );
}
