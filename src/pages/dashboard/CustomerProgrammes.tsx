import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Boxes, Copy, Loader2, Plus, Trash2 } from "lucide-react";
import { format } from "date-fns";
import { useBuildAPackEnabled, useProgrammeActions, useProgrammes, type Programme } from "@/hooks/useProgrammes";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useBranch } from "@/contexts/BranchContext";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import { rollUp } from "@/lib/programmes/rules";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";

export default function CustomerProgrammes() {
  const enabled = useBuildAPackEnabled();
  const list = useProgrammes();
  const { create, remove } = useProgrammeActions();
  const { branchId } = useTenantContext();
  const { activeBranch } = useBranch();
  const { tenantPath } = useTenantSlug();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);

  const start = async (from?: Programme) => {
    setBusy(from?.id ?? "new");
    try {
      const id = await create.mutateAsync({ name: from ? `${from.name} (copy)`.slice(0, 160) : "New programme", branchId: activeBranch?.id ?? branchId ?? null, from });
      navigate(tenantPath(`programmes/${id}`));
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not start a programme"); } finally { setBusy(null); }
  };

  if (enabled.isLoading) return <Skeleton className="h-40 w-full" />;
  if (enabled.isError) return <div className="space-y-3"><p className="text-destructive">Could not load Build a Pack.</p><Button variant="outline" onClick={() => enabled.refetch()}>Retry</Button></div>;
  if (enabled.data !== true) return <Navigate to={tenantPath("shop")} replace />;

  return <div className="min-w-0 space-y-8">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="flex items-center gap-3 text-2xl font-bold text-foreground"><Boxes className="h-6 w-6 text-primary" />Build a Pack</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Plan a whole print programme in one place: your documents, the packs each person needs, how many, and where they go.</p></div>
      <Button disabled={busy !== null} onClick={() => start()}>{busy === "new" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}New programme</Button>
    </header>
    {list.isLoading ? <Skeleton className="h-48 w-full" /> : list.isError ? <div className="space-y-3"><p className="text-destructive">Could not load your programmes.</p><Button variant="outline" onClick={() => list.refetch()}>Retry</Button></div>
      : !list.data?.length ? <div className="border-y border-border py-16 text-center"><Boxes className="mx-auto mb-4 h-12 w-12 text-muted-foreground/50" /><h2 className="text-lg font-semibold">No programmes yet</h2><p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Start with your documents, design the packs your learners and facilitators need, then plan delivery to your venues.</p><Button className="mt-5" disabled={busy !== null} onClick={() => start()}><Plus className="mr-2 h-4 w-4" />Build your first pack</Button></div>
      : <ul className="divide-y divide-border border-y border-border">{list.data.map((p) => {
        const roll = p.snapshot?.roll ?? rollUp(p.plan);
        return <li key={p.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
          <div className="min-w-0 flex-1"><Link to={tenantPath(`programmes/${p.id}`)} className="break-words font-semibold text-foreground hover:underline">{p.name}</Link>
            <p className="mt-1 text-sm text-muted-foreground">{p.programme_number ? `${p.programme_number} · ` : ""}{p.plan.documents.length} documents · {roll.totals.packs} packs · {roll.totals.items} printed items · {p.submitted_at ? `Submitted ${format(new Date(p.submitted_at), "dd MMM yyyy")}` : `Edited ${format(new Date(p.updated_at), "dd MMM yyyy")}`}</p></div>
          <Badge variant={p.status === "draft" ? "outline" : "default"}>{p.status === "draft" ? "Draft" : p.status === "submitted" ? "Submitted" : "Cancelled"}</Badge>
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => start(p)} title="Start a new programme from this one">{busy === p.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Copy className="mr-2 h-4 w-4" />}Copy</Button>
            {p.status === "draft" && <Button variant="ghost" size="icon" aria-label={`Delete ${p.name}`} disabled={remove.isPending} onClick={async () => {
              if (!window.confirm(`Delete the draft "${p.name}"? Your saved documents stay on your bookshelf.`)) return;
              try { await remove.mutateAsync(p.id); toast.success("Draft deleted"); } catch { toast.error("Could not delete this draft"); }
            }}><Trash2 className="h-4 w-4 text-destructive" /></Button>}
          </div>
        </li>;
      })}</ul>}
  </div>;
}
