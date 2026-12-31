import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAdminOrders } from "@/hooks/useOrders";
import { useTenantContext } from "@/hooks/useTenantContext";
import { OrderStatusChips } from "@/components/orders/OrderStatusChips";
import { PaymentStatusChips } from "@/components/orders/PaymentStatusChips";
import { StatusBadge } from "@/components/orders/StatusBadge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Search, ChevronLeft, ChevronRight, MessageSquare, CheckCircle2, AlertTriangle, Clock, PackagePlus } from "lucide-react";
import {
  ADMIN_STATUS_CONFIG,
  PAYMENT_STATUS_CONFIG,
  URGENCY_CONFIG,
  resolveDisplayPaymentStatus,
} from "@/lib/orders/status-maps";
import type { OrderAdminStatus, PaymentStatus, AdminOrderListFilters } from "@/lib/orders/types";
import { format } from "date-fns";
import { buildAdminPath } from "@/lib/adminRouting";
import { formatPrice } from "@/lib/formatCurrency";
import { useUnreadMessagesStaff } from "@/hooks/useUnreadMessages";
import { usePSPAccess } from "@/hooks/usePSPAccess";

const ALL_ADMIN_STATUSES: OrderAdminStatus[] = [
  "new_order", "under_review", "approved", "repro", "in_production", "sent_to_print", "finishing", "qa",
  "ready_for_dispatch", "dispatched", "completed", "on_hold", "cancelled",
];

const DEFAULT_ADMIN_STATUSES = ALL_ADMIN_STATUSES.filter(
  (status): status is OrderAdminStatus => status !== "cancelled",
);

/** Submitted, but nobody on the team has opened it yet. */
export function isUnopened(order: any): boolean {
  return !!order?.submitted_at && !order?.first_opened_at && order?.admin_status !== "cancelled";
}

export function orderRowClass(order: any): string {
  return isUnopened(order)
    ? "cursor-pointer text-xs bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/30 dark:hover:bg-amber-950/50 border-l-2 border-l-amber-500"
    : "cursor-pointer hover:bg-muted/50 text-xs";
}

export function NewMarker({ order }: { order: any }) {
  if (!isUnopened(order)) return null;
  return (
    <span className="ml-1.5 inline-flex items-center rounded-full bg-amber-500 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white align-middle">
      New
    </span>
  );
}

export function SamplePackMarker({ order }: { order: any }) {
  if (!order?.is_sample_pack) return null;
  return (
    <span className="ml-1.5 inline-flex items-center rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-primary align-middle">
      Sample pack
    </span>
  );
}

const ALL_PAYMENT_STATUSES: PaymentStatus[] = [
  "unpaid", "part_paid", "paid", "refunded",
];

export default function AdminOrders() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { tenantId } = useTenantContext();
  const isPSP = usePSPAccess();
  const [search, setSearch] = useState("");
  const [selectedStatuses, setSelectedStatuses] = useState<OrderAdminStatus[]>([]);
  const [selectedPaymentStatuses, setSelectedPaymentStatuses] = useState<PaymentStatus[]>([]);
  const [page, setPage] = useState(1);
  const unreadOnly = searchParams.get("unread") === "1";
  const unopenedOnly = searchParams.get("unopened") === "1";
  const samplePackOnly = searchParams.get("sample_pack") === "1";
  const [unreadFirst, setUnreadFirst] = useState(true);

  const filters: AdminOrderListFilters = {
    tenant_id: tenantId || undefined,
    search: search || undefined,
    admin_status: selectedStatuses.length ? selectedStatuses : DEFAULT_ADMIN_STATUSES,
    payment_status: selectedPaymentStatuses.length ? selectedPaymentStatuses : undefined,
    unopened_only: unopenedOnly || undefined,
    sample_pack_only: samplePackOnly || undefined,
    page,
    page_size: 25,
  };

  // Total count without filters (for empty state messaging)
  const { data: totalData } = useAdminOrders({
    tenant_id: tenantId || undefined,
    page: 1,
    page_size: 1,
  });
  const totalForTenant = totalData?.total || 0;

  const hasActiveFilters =
    !!search || selectedStatuses.length > 0 || selectedPaymentStatuses.length > 0 || unreadOnly || unopenedOnly || samplePackOnly;

  const { data, isLoading } = useAdminOrders(filters);
  const rawOrders = data?.orders || [];
  const total = data?.total || 0;
  const totalPages = Math.ceil(total / (data?.pageSize || 25));

  const { data: unreadMap = {} } = useUnreadMessagesStaff(tenantId, null);
  const totalUnreadOrders = Object.values(unreadMap).filter((n) => (Number(n) || 0) > 0).length;

  const orders = useMemo(() => {
    let list = rawOrders;
    if (unreadOnly) list = list.filter((o: any) => (unreadMap[o.id] || 0) > 0);
    if (unreadFirst) {
      list = [...list].sort(
        (a: any, b: any) => (unreadMap[b.id] || 0) - (unreadMap[a.id] || 0),
      );
    }
    return list;
  }, [rawOrders, unreadOnly, unreadFirst, unreadMap]);

  const toggleUnopenedOnly = () => {
    const next = new URLSearchParams(searchParams);
    if (unopenedOnly) next.delete("unopened");
    else next.set("unopened", "1");
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const toggleSamplePackOnly = () => {
    const next = new URLSearchParams(searchParams);
    if (samplePackOnly) next.delete("sample_pack");
    else next.set("sample_pack", "1");
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const toggleUnreadOnly = () => {
    const next = new URLSearchParams(searchParams);
    if (unreadOnly) next.delete("unread");
    else next.set("unread", "1");
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const handleToggleStatus = (status: OrderAdminStatus) => {
    setSelectedStatuses((prev) =>
      prev.includes(status)
        ? prev.filter((s) => s !== status)
        : [...prev, status]
    );
    setPage(1);
  };

  const handleTogglePayment = (status: PaymentStatus) => {
    setSelectedPaymentStatuses((prev) =>
      prev.includes(status)
        ? prev.filter((s) => s !== status)
        : [...prev, status]
    );
    setPage(1);
  };

  const clearFilters = () => {
    setSearch("");
    setSelectedStatuses([]);
    setSelectedPaymentStatuses([]);
    if (unreadOnly || unopenedOnly || samplePackOnly) {
      const next = new URLSearchParams(searchParams);
      next.delete("unread");
      next.delete("unopened");
      next.delete("sample_pack");
      setSearchParams(next, { replace: true });
    }
    setPage(1);
  };

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(1);
  };

  const formatCurrency = (amount: number, currency = "ZAR") =>
    formatPrice(Number(amount ?? 0), currency);

  const formatDate = (dateStr: string) => {
    try {
      return format(new Date(dateStr), "yyyy/MM/dd, h:mm:ss a");
    } catch {
      return dateStr;
    }
  };

  const getTimeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} hour${hours > 1 ? "s" : ""} ago`;
    const days = Math.floor(hours / 24);
    return `${days} day${days > 1 ? "s" : ""} ago`;
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Order Manager</h1>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search orders..."
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              className="pl-9 w-64"
            />
          </div>
        </div>
      </div>

      {/* Status filter chips */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={toggleUnopenedOnly}
            className={
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
              (unopenedOnly
                ? "border-amber-500 bg-amber-500 text-white"
                : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100")
            }
          >
            <PackagePlus className="h-3.5 w-3.5" />
            Not yet opened
          </button>
          <button
            onClick={toggleSamplePackOnly}
            className={
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
              (samplePackOnly
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground hover:bg-muted")
            }
          >
            <PackagePlus className="h-3.5 w-3.5" />
            Sample packs
          </button>
          <button
            onClick={toggleUnreadOnly}
            className={
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
              (unreadOnly
                ? "border-red-500 bg-red-500 text-white"
                : totalUnreadOrders > 0
                ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100"
                : "border-border text-muted-foreground hover:bg-muted")
            }
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Unread messages
            {totalUnreadOrders > 0 && (
              <span
                className={
                  "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold " +
                  (unreadOnly ? "bg-white text-red-600" : "bg-red-500 text-white")
                }
              >
                {totalUnreadOrders}
              </span>
            )}
          </button>
          <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              className="h-3.5 w-3.5"
              checked={unreadFirst}
              onChange={(e) => setUnreadFirst(e.target.checked)}
            />
            Show unread first
          </label>
        </div>
        <OrderStatusChips
          statuses={ALL_ADMIN_STATUSES}
          selected={selectedStatuses}
          onToggle={handleToggleStatus}
        />
        {!isPSP && <PaymentStatusChips
          statuses={ALL_PAYMENT_STATUSES}
          selected={selectedPaymentStatuses}
          onToggle={handleTogglePayment}
        />}
      </div>

      {/* Table */}
      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="text-xs">
              <TableHead className="w-[140px]">Job</TableHead>
              <TableHead>Storefront</TableHead>
              <TableHead>Company Name</TableHead>
              <TableHead>Date Ordered</TableHead>
              <TableHead>Ordered By</TableHead>
              <TableHead>Product</TableHead>
              <TableHead>Job Name</TableHead>
              <TableHead className="text-right">QTY</TableHead>
              {!isPSP && <TableHead className="text-right">Gross Price</TableHead>}
              {!isPSP && <TableHead className="text-center">Paid</TableHead>}
              <TableHead className="text-center">Ready</TableHead>
              <TableHead className="text-center">Msgs</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={13} className="h-32 text-center text-muted-foreground">
                  Loading orders...
                </TableCell>
              </TableRow>
            ) : orders.length === 0 ? (
              <TableRow>
                <TableCell colSpan={13} className="h-40 text-center">
                  <div className="flex flex-col items-center gap-2">
                    <p className="text-sm text-muted-foreground">
                      {hasActiveFilters
                        ? `No orders match these filters.`
                        : `No orders yet for this storefront.`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {totalForTenant} total order{totalForTenant === 1 ? "" : "s"} for this tenant.
                    </p>
                    {hasActiveFilters && (
                      <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">
                        Clear filters
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              orders.flatMap((order: any) => {
                const jobs = order.order_jobs || [];
                if (jobs.length === 0) {
                  // Render order row without jobs
                  return [
                    <TableRow
                      key={order.id}
                      className={orderRowClass(order)}
                      onClick={() => navigate(buildAdminPath(`/admin/orders/${order.id}`, tenantId))}
                    >
                      <TableCell className="font-mono text-xs font-medium">
                        {order.order_number || "—"}
                        <NewMarker order={order} />
                      <SamplePackMarker order={order} />
                      </TableCell>
                      <TableCell>{order.source_channel || "—"}</TableCell>
                      <TableCell>{order.company_name || order.customer_name || "—"}</TableCell>
                      <TableCell>
                        <div className="text-xs">{getTimeAgo(order.created_at)}</div>
                        <div className="text-[10px] text-muted-foreground">{formatDate(order.created_at)}</div>
                      </TableCell>
                      <TableCell>{order.customer_name || "—"}</TableCell>
                      <TableCell>—</TableCell>
                      <TableCell>—</TableCell>
                      <TableCell className="text-right">—</TableCell>
                      {!isPSP && <TableCell className="text-right">{formatCurrency(order.total_amount)}</TableCell>}
                      {!isPSP && <TableCell className="text-center">
                        <PaymentIcon status={resolveDisplayPaymentStatus(order)} />
                      </TableCell>}
                      <TableCell className="text-center">—</TableCell>
                      <TableCell className="text-center">—</TableCell>
                      <TableCell>
                        <StatusBadge {...ADMIN_STATUS_CONFIG[order.admin_status as keyof typeof ADMIN_STATUS_CONFIG]} />
                      </TableCell>
                    </TableRow>,
                  ];
                }

                // Render one row per job (like the reference screenshot)
                return jobs.map((job: any) => (
                  <TableRow
                    key={job.id}
                    className={orderRowClass(order)}
                    onClick={() => navigate(buildAdminPath(`/admin/orders/${order.id}`, tenantId))}
                  >
                    <TableCell className="font-mono text-xs font-medium text-primary">
                      {job.job_number}
                      <NewMarker order={order} />
                      <SamplePackMarker order={order} />
                    </TableCell>
                    <TableCell>{order.source_channel || "Storefront"}</TableCell>
                    <TableCell className="max-w-[140px] truncate">{order.company_name || order.customer_name || "—"}</TableCell>
                    <TableCell>
                      <div className="text-xs">{getTimeAgo(order.created_at)}</div>
                      <div className="text-[10px] text-muted-foreground">{formatDate(order.created_at)}</div>
                    </TableCell>
                    <TableCell className="max-w-[100px] truncate">{order.customer_name || "—"}</TableCell>
                    <TableCell className="max-w-[180px] truncate">{job.product_name}</TableCell>
                    <TableCell className="max-w-[100px] truncate">{job.job_name || "—"}</TableCell>
                    <TableCell className="text-right">{Number(job.quantity).toLocaleString()}</TableCell>
                    {!isPSP && <TableCell className="text-right">{formatCurrency(job.gross_price)}</TableCell>}
                    {!isPSP && <TableCell className="text-center">
                      <PaymentIcon status={resolveDisplayPaymentStatus(order)} />
                    </TableCell>}
                    <TableCell className="text-center">
                      <ReadyIcon status={job.job_status} />
                    </TableCell>
                    <TableCell className="text-center">
                      {(() => {
                        const u = unreadMap[order.id] || 0;
                        return (
                          <span
                            className={
                              u > 0
                                ? "inline-flex items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-semibold text-white min-w-[20px]"
                                : "inline-flex items-center justify-center rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground min-w-[20px]"
                            }
                          >
                            {u}
                          </span>
                        );
                      })()}
                    </TableCell>
                    <TableCell>
                      <StatusBadge {...ADMIN_STATUS_CONFIG[order.admin_status as keyof typeof ADMIN_STATUS_CONFIG]} />
                    </TableCell>
                  </TableRow>
                ));
              })
            )}
          </TableBody>
        </Table>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t px-4 py-3">
            <p className="text-xs text-muted-foreground">
              Showing {((page - 1) * (data?.pageSize || 25)) + 1}–{Math.min(page * (data?.pageSize || 25), total)} of {total}
            </p>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="px-2 text-xs text-muted-foreground">
                Page {page} of {totalPages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function PaymentIcon({ status }: { status: string }) {
  if (status === "on_account")
    return <span className="inline-block rounded bg-sky-100 px-1.5 py-0.5 text-[9px] font-semibold text-sky-700">ACCOUNT</span>;
  if (status === "paid")
    return <CheckCircle2 className="h-4 w-4 text-green-600 mx-auto" aria-label="Paid" />;
  if (status === "part_paid")
    return <Clock className="h-4 w-4 text-amber-500 mx-auto" aria-label="Part paid" />;
  if (status === "failed")
    return <AlertTriangle className="h-4 w-4 text-red-500 mx-auto" aria-label="Failed" />;
  if (status === "refunded")
    return <span className="inline-block rounded bg-muted px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground">REF</span>;
  // unpaid / requested
  return <span className="inline-block rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-semibold text-red-700">UNPAID</span>;
}

function ReadyIcon({ status }: { status: string }) {
  if (status === "ready" || status === "completed") return <CheckCircle2 className="h-4 w-4 text-green-600 mx-auto" />;
  return <span className="text-muted-foreground text-[10px]">—</span>;
}
