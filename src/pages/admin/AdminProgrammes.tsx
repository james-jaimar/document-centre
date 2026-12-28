import { Link } from "react-router-dom";
import { ArrowRight, Boxes } from "lucide-react";
import { format } from "date-fns";
import { useAdminProgrammes } from "@/hooks/useProgrammes";
import { formatPrice } from "@/lib/formatCurrency";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default function AdminProgrammes() {
  const { data, isLoading, isError, refetch } = useAdminProgrammes();
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold text-foreground">Programmes</h1><p className="text-muted-foreground">Build a Pack programmes submitted by customers, with production, kitting and packing sheets</p></div>
    {isLoading ? <Skeleton className="h-64 w-full" /> : isError ? <div className="space-y-3"><p className="text-destructive">Could not load programmes.</p><Button variant="outline" onClick={() => refetch()}>Retry</Button></div>
      : !data?.length ? <div className="flex flex-col items-center justify-center space-y-3 py-20"><Boxes className="h-12 w-12 text-muted-foreground/40" /><p className="text-muted-foreground">No programmes submitted yet.</p></div>
      : <Table><TableHeader><TableRow><TableHead>Programme</TableHead><TableHead>Customer</TableHead><TableHead>Submitted</TableHead><TableHead className="text-right">Packs</TableHead><TableHead className="text-right">Printed items</TableHead><TableHead className="text-right">Locations</TableHead><TableHead className="text-right">Before delivery</TableHead><TableHead /></TableRow></TableHeader>
        <TableBody>{data.map((p) => { const s = p.snapshot; return <TableRow key={p.id}>
          <TableCell><span className="font-medium">{p.programme_number}</span><br /><span className="text-sm text-muted-foreground">{p.name}{p.reference ? ` · ${p.reference}` : ""}</span></TableCell>
          <TableCell>{s?.customer.name || s?.customer.email || "—"}</TableCell>
          <TableCell>{p.submitted_at ? format(new Date(p.submitted_at), "dd MMM yyyy") : "—"}</TableCell>
          <TableCell className="text-right tabular-nums">{s?.roll.totals.packs ?? 0}</TableCell>
          <TableCell className="text-right tabular-nums">{s?.roll.totals.items ?? 0}</TableCell>
          <TableCell className="text-right tabular-nums">{s?.plan.locations.length ?? 0}</TableCell>
          <TableCell className="text-right tabular-nums">{s && s.totals.before_delivery !== null ? formatPrice(s.totals.before_delivery, s.currency) : "To be confirmed"}</TableCell>
          <TableCell className="text-right"><Button asChild variant="ghost" size="sm"><Link to={`/admin/programmes/${p.id}`}>Open<ArrowRight className="ml-1 h-4 w-4" /></Link></Button></TableCell>
        </TableRow>; })}</TableBody></Table>}
  </div>;
}
