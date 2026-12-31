import { Link, useNavigate } from "react-router-dom";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import { useMyQuotes } from "@/hooks/useQuotes";
import { formatPrice } from "@/lib/formatCurrency";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FileText, ChevronRight } from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { PortalEmpty, PortalHeader, PortalPanel, StatusPill } from "@/components/customer/portal/PortalUI";

export const QUOTE_STATUS_TONE: Record<string, string> = {
  active: "bg-sky-50 text-sky-800 border-sky-200",
  approved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  converted: "bg-emerald-50 text-emerald-700 border-emerald-200",
  declined: "bg-red-50 text-red-700 border-red-200",
};
export const quotePill = (status: string) => ({
  label: status ? status.charAt(0).toUpperCase() + status.slice(1) : "—",
  tone: QUOTE_STATUS_TONE[status],
});

export default function CustomerQuotes() {
  const { tenantPath } = useTenantSlug();
  const navigate = useNavigate();
  const { data: quotes, isLoading } = useMyQuotes();
  const head = "h-9 px-4 text-xs font-medium uppercase tracking-wide text-muted-foreground";
  const cell = "px-4 py-3";

  return (
    <div className="space-y-5">
      <PortalHeader title="My Quotes" description="Saved quotations, ready to order or awaiting sign-off." />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
        </div>
      ) : (
        <PortalPanel flush>
          {!quotes?.length ? (
            <PortalEmpty icon={FileText} title="No quotes yet">
              Build a cart and choose "Save as Quote" to lock in pricing for sign-off later.
            </PortalEmpty>
          ) : (
            <>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className={head}>Quote</TableHead>
                      <TableHead className={head}>Reference</TableHead>
                      <TableHead className={head}>Created</TableHead>
                      <TableHead className={head}>Valid until</TableHead>
                      <TableHead className={cn(head, "text-right")}>Total</TableHead>
                      <TableHead className={head}>Status</TableHead>
                      <TableHead className={cn(head, "w-10")}><span className="sr-only">Open</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {quotes.map((q: any) => (
                      <TableRow key={q.id} className="cursor-pointer" onClick={() => navigate(tenantPath(`quotes/${q.id}`))}>
                        <TableCell className={cell}>
                          <Link
                            to={tenantPath(`quotes/${q.id}`)}
                            onClick={(e) => e.stopPropagation()}
                            className="font-mono text-sm font-semibold text-foreground hover:text-primary hover:underline"
                          >
                            {q.quote_number}
                          </Link>
                        </TableCell>
                        <TableCell className={cn(cell, "max-w-[22rem] truncate")}>{q.name ?? "Saved quote"}</TableCell>
                        <TableCell className={cn(cell, "whitespace-nowrap text-muted-foreground")}>{format(new Date(q.created_at), "dd MMM yyyy")}</TableCell>
                        <TableCell className={cn(cell, "whitespace-nowrap text-muted-foreground")}>
                          {q.valid_until ? format(new Date(q.valid_until), "dd MMM yyyy") : "—"}
                        </TableCell>
                        <TableCell className={cn(cell, "whitespace-nowrap text-right font-medium tabular-nums")}>
                          {formatPrice(Number(q.total_amount), q.currency ?? "ZAR")}
                        </TableCell>
                        <TableCell className={cell}><StatusPill {...quotePill(q.quote_status)} /></TableCell>
                        <TableCell className={cn(cell, "text-muted-foreground")}><ChevronRight className="h-4 w-4" /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <ul className="divide-y divide-border md:hidden">
                {quotes.map((q: any) => (
                  <li key={q.id}>
                    <Link to={tenantPath(`quotes/${q.id}`)} className="block px-4 py-3 active:bg-muted/50">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-mono text-sm font-semibold text-foreground">{q.quote_number}</span>
                        <span className="text-sm font-medium tabular-nums text-foreground">{formatPrice(Number(q.total_amount), q.currency ?? "ZAR")}</span>
                      </div>
                      <p className="mt-0.5 truncate text-sm text-muted-foreground">{q.name ?? "Saved quote"}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <StatusPill {...quotePill(q.quote_status)} />
                        <span className="ml-auto text-xs text-muted-foreground">
                          {q.valid_until ? `Valid until ${format(new Date(q.valid_until), "dd MMM yyyy")}` : format(new Date(q.created_at), "dd MMM yyyy")}
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </PortalPanel>
      )}
    </div>
  );
}
