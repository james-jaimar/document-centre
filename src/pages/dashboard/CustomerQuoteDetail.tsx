import { useNavigate, useParams } from "react-router-dom";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import { useQuote, useDeclineQuote, useReactivateQuote, useDownloadQuotePdf, useSendQuoteEmail } from "@/hooks/useQuotes";
import { useProgrammeOrdering } from "@/hooks/useProgrammeOrdering";
import { formatPrice } from "@/lib/formatCurrency";
import { PortalHeader, PortalPanel, StatusPill } from "@/components/customer/portal/PortalUI";
import { quotePill } from "@/pages/dashboard/CustomerQuotes";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ShoppingCart, XCircle, ArrowLeft, Loader2, Download, Mail } from "lucide-react";
import { toast } from "sonner";

export default function CustomerQuoteDetail() {
  const { id } = useParams<{ id: string }>();
  const { tenantPath } = useTenantSlug();
  const navigate = useNavigate();
  const { data: quote, isLoading } = useQuote(id);
  const decline = useDeclineQuote();
  const reactivate = useReactivateQuote();
  const downloadPdf = useDownloadQuotePdf();
  const sendEmail = useSendQuoteEmail();
  const programmeOrdering = useProgrammeOrdering();

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (!quote) return <div className="text-muted-foreground">Quote not found.</div>;

  const status = quote.quote_status as string;
  const isActive = status === "active" || status === "approved";
  const items = (quote.quote_items as any[]) ?? [];
  const currency = quote.currency ?? "ZAR";

  // A Build a Pack quote holds no file copies: its documents are copied when it is ordered.
  const fromProgramme = !!(quote.metadata as { programme_id?: string } | null)?.programme_id && !quote.source_order_id;
  const adding = reactivate.isPending || programmeOrdering.fromQuote.isPending;

  const handleAddToCart = async () => {
    try {
      if (fromProgramme) await programmeOrdering.fromQuote.mutateAsync(quote.id);
      else await reactivate.mutateAsync(quote.id);
      toast.success("Quote items added to your cart");
      navigate(tenantPath("cart"));
    } catch (e: any) {
      toast.error("Couldn't reactivate quote", { description: e.message });
    }
  };

  const handleDecline = async () => {
    if (!confirm("Decline this quote? It will be marked as declined.")) return;
    try {
      await decline.mutateAsync(quote.id);
      toast.success("Quote declined");
    } catch (e: any) {
      toast.error("Failed", { description: e.message });
    }
  };

  const head = "h-9 px-4 text-xs font-medium uppercase tracking-wide text-muted-foreground";
  const cell = "px-4 py-3";

  return (
    <div className="space-y-5">
      <PortalHeader
        leading={
          <Button variant="outline" size="icon" className="h-9 w-9" aria-label="Back to quotes" onClick={() => navigate(tenantPath("quotes"))}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
        }
        title={<>Quote <span className="font-mono">{quote.quote_number}</span></>}
        meta={<StatusPill {...quotePill(status)} />}
        description={[quote.name ?? "Saved quote", quote.valid_until ? `valid until ${new Date(quote.valid_until).toLocaleDateString()}` : null].filter(Boolean).join(" · ")}
        actions={
          <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadPdf.mutate(quote.id, {
              onError: (e: any) => toast.error("Couldn't download PDF", { description: e.message }),
            })}
            disabled={downloadPdf.isPending}
          >
            {downloadPdf.isPending
              ? <Loader2 className="h-4 w-4 mr-1 animate-spin" />
              : <Download className="h-4 w-4 mr-1" />}
            Download PDF
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => sendEmail.mutate(quote.id, {
              onSuccess: () => toast.success(quote.customer_email ? `Quote emailed to ${quote.customer_email}` : "Quote emailed"),
              onError: (e: any) => { if (!e?.handled) toast.error("Couldn't email quote", { description: e.message }); },
            })}
            disabled={sendEmail.isPending}
          >
            {sendEmail.isPending
              ? <Loader2 className="h-4 w-4 mr-1 animate-spin" />
              : <Mail className="h-4 w-4 mr-1" />}
            Email me a copy
          </Button>
          {isActive && (
            <>
              <Button variant="outline" size="sm" onClick={handleDecline} disabled={decline.isPending}>
                <XCircle className="h-4 w-4 mr-1" /> Decline
              </Button>
              <Button size="sm" onClick={handleAddToCart} disabled={adding}>
                {adding
                  ? <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                  : <ShoppingCart className="h-4 w-4 mr-1" />}
                Add to Cart
              </Button>
            </>
          )}
          </>
        }
      />

      {programmeOrdering.fromQuote.isPending && (
        <p className="text-sm text-muted-foreground" role="status">{programmeOrdering.progress || "Working…"}</p>
      )}

      <PortalPanel flush title={`Items (${items.length})`}>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={head}>Item</TableHead>
            <TableHead className={`${head} text-right`}>Qty</TableHead>
            <TableHead className={`${head} text-right`}>Unit price</TableHead>
            <TableHead className={`${head} text-right`}>Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((i) => (
            <TableRow key={i.id}>
              <TableCell className={cell}>
                <div className="font-medium text-foreground">{i.job_name ?? i.product_name}</div>
                <div className="text-xs text-muted-foreground">{i.product_name}</div>
              </TableCell>
              <TableCell className={`${cell} text-right tabular-nums`}>{i.quantity}</TableCell>
              <TableCell className={`${cell} text-right tabular-nums`}>
                {formatPrice(Number(i.unit_price), currency)}
              </TableCell>
              <TableCell className={`${cell} text-right tabular-nums`}>
                {formatPrice(Number(i.net_price), currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
        <div className="flex items-baseline justify-end gap-6 border-t border-border px-4 py-3">
          <span className="text-sm text-muted-foreground">Total</span>
          <span className="text-lg font-semibold tabular-nums">{formatPrice(Number(quote.total_amount), currency)}</span>
        </div>
      </PortalPanel>
    </div>
  );
}
