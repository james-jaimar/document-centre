import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowRight, BookOpen, Boxes, Copy, Loader2, MapPin, Package, Plus, Trash2 } from "lucide-react";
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
import { ProgrammeIntro } from "@/components/programmes/ProgrammeWorkspace";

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
    <ProgrammeIntro title="Great documents. Perfectly packed." description="Bring your saved documents together into packs for your learners, teams or customers. One programme. Everything in its place."
      action={<Button size="lg" disabled={busy !== null} onClick={() => start()}>{busy === "new" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}New programme<ArrowRight className="ml-3 h-4 w-4" /></Button>} />
    <div className="grid gap-4 sm:grid-cols-3">{[
      { icon: BookOpen, title: "Choose your documents", copy: "Your bookshelf, with all your print choices already saved." },
      { icon: Package, title: "Make it a pack", copy: "Decide what each person receives and how it is packed." },
      { icon: MapPin, title: "Send it where it's needed", copy: "Share your packs across venues, branches or teams." },
    ].map(({ icon: Icon, title, copy }, i) => <div key={title} className="flex items-start gap-3 rounded-2xl border border-border/60 bg-card/50 p-4"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5" aria-hidden="true" /></span><div><p className="text-xs font-medium text-muted-foreground">0{i + 1}</p><h2 className="mt-1 text-sm font-semibold">{title}</h2><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{copy}</p></div></div>)}</div>
    <div className="flex items-center justify-between"><h2 className="text-xl font-semibold tracking-tight">Your programmes</h2>{!!list.data?.length && <p className="text-sm text-muted-foreground">{list.data.length} saved</p>}</div>
    {list.isLoading ? <Skeleton className="h-48 w-full" /> : list.isError ? <div className="space-y-3"><p className="text-destructive">Could not load your programmes.</p><Button variant="outline" onClick={() => list.refetch()}>Retry</Button></div>
      : !list.data?.length ? <div className="programme-panel px-6 py-12 text-center"><span className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/20 text-primary"><Boxes className="h-8 w-8" aria-hidden="true" /></span><h2 className="text-xl font-semibold">Your next programme starts here.</h2><p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">A training course, an induction or a team event. Start with the documents you have, and build a pack for every person.</p><Button className="mt-6" disabled={busy !== null} onClick={() => start()}><Plus className="mr-2 h-4 w-4" />Build your first pack</Button></div>
      : <ul className="grid gap-4 md:grid-cols-2">{list.data.map((p) => {
        const roll = p.snapshot?.roll ?? rollUp(p.plan);
        return <li key={p.id} className="programme-list-card flex min-w-0 flex-col gap-5">
          <div className="flex items-start justify-between gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Boxes className="h-5 w-5" aria-hidden="true" /></span><Badge variant={p.status === "draft" ? "outline" : "default"}>{p.status === "draft" ? "Draft" : p.status === "submitted" ? "Finalised" : "Cancelled"}</Badge></div>
          <div className="min-w-0 flex-1"><Link to={tenantPath(`programmes/${p.id}`)} className="break-words text-lg font-semibold tracking-tight text-foreground hover:text-primary">{p.name}</Link>
            <p className="mt-1 text-xs text-muted-foreground">{p.programme_number ? `${p.programme_number} · ` : ""}{p.submitted_at ? `Finalised ${format(new Date(p.submitted_at), "dd MMM yyyy")}` : `Edited ${format(new Date(p.updated_at), "dd MMM yyyy")}`}</p></div>
          <dl className="grid grid-cols-3 gap-2 rounded-xl bg-muted/50 p-3">{[["Documents", p.plan.documents.length], ["Packs", roll.totals.packs], ["Printed items", roll.totals.items]].map(([label, count]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{count}</dd></div>)}</dl>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3"><Button asChild variant="ghost" size="sm" className="text-primary"><Link to={tenantPath(`programmes/${p.id}`)}>{p.status === "draft" ? "Continue building" : "View programme"}<ArrowRight className="ml-2 h-4 w-4" /></Link></Button><div className="flex gap-1">
            <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => start(p)} title="Start a new programme from this one">{busy === p.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Copy className="mr-2 h-4 w-4" />}Copy</Button>
            {p.status === "draft" && <Button variant="ghost" size="icon" aria-label={`Delete ${p.name}`} disabled={remove.isPending} onClick={async () => {
              if (!window.confirm(`Delete the draft "${p.name}"? Your saved documents stay on your bookshelf.`)) return;
              try { await remove.mutateAsync(p.id); toast.success("Draft deleted"); } catch { toast.error("Could not delete this draft"); }
            }}><Trash2 className="h-4 w-4 text-destructive" /></Button>}
          </div></div>
        </li>;
      })}</ul>}
  </div>;
}
