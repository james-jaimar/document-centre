import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Copy, KeyRound, Loader2, PlugZap, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
import {
  callPrintFloor,
  copyText,
  type PrintFloorKeyResult,
  type PrintFloorView,
} from "@/lib/printfloor/api";
import { printFloorKeys } from "@/hooks/usePrintFloor";

function CopyRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-2 text-xs">{value}</code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Copy ${label}`}
          onClick={async () =>
            (await copyText(value)) ? toast.success(`${label} copied`) : toast.error("Could not copy — select it and copy by hand")
          }
        >
          <Copy className="h-4 w-4" />
        </Button>
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function ConnectionCard({ tenantId, view }: { tenantId: string; view: PrintFloorView }) {
  const qc = useQueryClient();
  const conn = view.connection;
  const [address, setAddress] = useState(conn?.endpoint_url ?? "");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  useEffect(() => setAddress(conn?.endpoint_url ?? ""), [conn?.endpoint_url]);

  const refresh = (data?: PrintFloorView) => {
    if (data?.connection !== undefined) {
      qc.setQueryData(printFloorKeys.connection(tenantId), (old: PrintFloorView | undefined) => ({ ...old, ...data }));
    }
    qc.invalidateQueries({ queryKey: printFloorKeys.connection(tenantId) });
    qc.invalidateQueries({ queryKey: printFloorKeys.switchedOn(tenantId) });
  };

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      callPrintFloor<PrintFloorView>("printfloor-settings", { action: "save", tenant_id: tenantId, ...patch }),
    onSuccess: (data) => {
      refresh(data);
      toast.success("Saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const createKey = useMutation({
    mutationFn: () => callPrintFloor<PrintFloorKeyResult>("printfloor-settings", { action: "rotate_key", tenant_id: tenantId }),
    onSuccess: (data) => {
      setNewKey(data.key);
      refresh(data);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const test = useMutation({
    mutationFn: () => callPrintFloor<PrintFloorView & { ok: boolean }>("printfloor-settings", { action: "test", tenant_id: tenantId }),
    onSuccess: () => {
      refresh();
      toast.success("PrintFloor answered — the connection works");
    },
    onError: (e: Error) => {
      refresh();
      toast.error(e.message);
    },
  });

  if (!conn) return null;
  const ready = !!conn.endpoint_url && view.has_key;
  const addressChanged = address.trim() !== (conn.endpoint_url ?? "");

  return (
    <section className="space-y-5 rounded-lg border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <PlugZap className="h-5 w-5 text-primary" aria-hidden /> Connection
        </h3>
        {conn.is_enabled ? <Badge>Sending jobs</Badge> : <Badge variant="secondary">{ready ? "Switched off" : "Not set up yet"}</Badge>}
      </div>

      <div className="space-y-2">
        <Label htmlFor="pf-address">1. PrintFloor order address</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="pf-address"
            className="min-w-0 flex-1"
            placeholder="https://…/functions/v1/printshop-bridge"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
          <Button
            variant="outline"
            disabled={!addressChanged || save.isPending}
            onClick={() => save.mutate({ endpoint_url: address.trim() || null })}
          >
            Save address
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          In PrintFloor, open the “Orders from other systems” card and copy the address shown there.
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label>2. Key and connection details for PrintFloor</Label>
          <Button
            variant="outline"
            size="sm"
            disabled={createKey.isPending}
            onClick={() => (view.has_key ? setConfirmReplace(true) : createKey.mutate())}
          >
            {createKey.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <KeyRound className="mr-2 h-4 w-4" />}
            {view.has_key ? "Replace key" : "Create key"}
          </Button>
        </div>
        <CopyRow label="Connection number" value={conn.id} hint="Add in PrintFloor as PRINTSHOP_CONNECTION_ID." />
        {newKey ? (
          <div className="rounded-md border border-primary/40 bg-primary/5 p-3">
            <CopyRow
              label="Key"
              value={newKey}
              hint="Copy it now — it is shown only this once. Add in PrintFloor as PRINTSHOP_BRIDGE_KEY."
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {view.has_key ? `A key exists, ending in ${conn.secret_hint}. It can't be shown again; replace it if it was lost.` : "No key yet."}
          </p>
        )}
        {view.inbound_url && (
          <CopyRow
            label="Address for factory updates"
            value={view.inbound_url}
            hint="Add in PrintFloor as PRINTSHOP_CALLBACK_URL, so stage progress comes back here."
          />
        )}
      </div>

      <div className="space-y-2">
        <Label>3. Check the connection</Label>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={!ready || test.isPending} onClick={() => test.mutate()}>
            {test.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Test connection
          </Button>
          {conn.last_tested_at &&
            (conn.last_test_ok ? (
              <span className="flex items-center gap-1 text-sm text-emerald-700">
                <CheckCircle2 className="h-4 w-4" /> Worked on {new Date(conn.last_tested_at).toLocaleString()}
              </span>
            ) : (
              <span className="flex items-center gap-1 text-sm text-destructive">
                <XCircle className="h-4 w-4" /> Failed on {new Date(conn.last_tested_at).toLocaleString()}
                {conn.last_error ? ` — ${conn.last_error}` : ""}
              </span>
            ))}
        </div>
      </div>

      <div className="space-y-3 border-t pt-4">
        <div className="flex items-center justify-between gap-6">
          <div>
            <Label htmlFor="pf-enabled" className="text-sm">4. Send jobs to PrintFloor</Label>
            <p className="text-xs text-muted-foreground">Needs the address and a key first.</p>
          </div>
          <Switch
            id="pf-enabled"
            checked={conn.is_enabled}
            disabled={save.isPending || (!ready && !conn.is_enabled)}
            onCheckedChange={(v) => save.mutate({ is_enabled: v })}
          />
        </div>
        <div className="flex items-center justify-between gap-6">
          <div>
            <Label htmlFor="pf-auto" className="text-sm">Send automatically</Label>
            <p className="text-xs text-muted-foreground">
              As soon as a job is approved for production. When off, staff send each job from the order.
            </p>
          </div>
          <Switch
            id="pf-auto"
            checked={conn.auto_send}
            disabled={save.isPending}
            onCheckedChange={(v) => save.mutate({ auto_send: v })}
          />
        </div>
      </div>

      <AlertDialog open={confirmReplace} onOpenChange={setConfirmReplace}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the key?</AlertDialogTitle>
            <AlertDialogDescription>
              The current key stops working straight away. Jobs and factory updates will fail until the new key is
              added in PrintFloor.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep current key</AlertDialogCancel>
            <AlertDialogAction onClick={() => createKey.mutate()}>Replace key</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
