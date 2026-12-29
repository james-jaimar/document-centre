import { useRef } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Printer } from "lucide-react";
import { useAdminProgramme } from "@/hooks/useProgrammes";
import { useProgrammeLinks } from "@/hooks/useProgrammeOrdering";
import { KittingSheets, PackingLists, ProductionSummary, ProgrammePrices, SHEET_CSS, printSheets } from "@/components/programmes/ProgrammeSheets";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";

export default function AdminProgrammeDetail() {
  const { id } = useParams();
  const { data, isLoading, isError, refetch } = useAdminProgramme(id);
  const links = useProgrammeLinks(id, "staff");
  const production = useRef<HTMLDivElement>(null);
  const kitting = useRef<HTMLDivElement>(null);
  const packing = useRef<HTMLDivElement>(null);
  const all = useRef<HTMLDivElement>(null);
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError) return <div className="space-y-3"><p className="text-destructive">Could not load this programme.</p><Button variant="outline" onClick={() => refetch()}>Retry</Button></div>;
  const s = data?.snapshot;
  if (!data || !s) return <div className="space-y-3"><p>This programme could not be found.</p><Button asChild variant="outline"><Link to="/admin/programmes">Back to programmes</Link></Button></div>;
  const number = data.programme_number ?? "";
  const print = (el: HTMLElement | null, what: string) => { if (!printSheets(el, `${number} ${what}`)) toast.error("Allow pop-ups to print these sheets."); };
  return <div className="space-y-6">
    <style>{SHEET_CSS}</style>
    <Link to="/admin/programmes" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="mr-1 h-4 w-4" />Programmes</Link>
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><h1 className="text-2xl font-bold text-foreground">{number} · {s.name}</h1><p className="text-muted-foreground">{s.customer.name || s.customer.email} · {s.documents.length} documents · {s.roll.totals.packs} packs · {s.roll.totals.items} printed items · {s.plan.locations.length} delivery locations</p>
        <p className="mt-1 text-sm">{links.data?.order ? <>Ordered: <Link className="font-medium text-primary underline" to={`/admin/orders/${links.data.order.id}`}>{links.data.order.order_number}</Link> — payment, production and dispatch per location are on the order.</>
          : links.data?.quote ? <>Quoted: <Link className="font-medium text-primary underline" to={`/admin/quotes/${links.data.quote.id}`}>{links.data.quote.quote_number}</Link> ({links.data.quote.quote_status}) — not ordered yet.</>
          : <span className="text-muted-foreground">Not ordered yet.</span>}</p></div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => print(production.current, "Production summary")}><Printer className="mr-2 h-4 w-4" />Production summary</Button>
        <Button variant="outline" size="sm" onClick={() => print(kitting.current, "Kitting sheets")}><Printer className="mr-2 h-4 w-4" />Kitting sheets</Button>
        <Button variant="outline" size="sm" onClick={() => print(packing.current, "Packing lists")}><Printer className="mr-2 h-4 w-4" />Packing lists</Button>
        <Button size="sm" onClick={() => print(all.current, "All sheets")}><Printer className="mr-2 h-4 w-4" />Print everything</Button>
      </div>
    </header>
    <div ref={all} className="programme-sheet overflow-x-auto rounded-lg border border-border bg-white p-6">
      <ProgrammePrices s={s} suffix="excluding VAT" />
      <div ref={production}><ProductionSummary s={s} number={number} /></div>
      <div ref={kitting}><KittingSheets s={s} number={number} /></div>
      <div ref={packing}><PackingLists s={s} number={number} /></div>
    </div>
  </div>;
}
