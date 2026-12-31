import { useTenantSlug } from "@/hooks/useTenantSlug";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, ChevronRight, Trash2, Loader2, FileText, Package, MessageSquare, Bookmark, Repeat, Search } from "lucide-react";
import { format, differenceInDays } from "date-fns";
import { useState, useCallback } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { resolveDisplayPaymentStatus } from "@/lib/orders/status-maps";
import { CUSTOMER_STATUS_LABEL, PAYMENT_LABEL, paymentPill, statusPill } from "@/lib/orders/customerStatus";
import { formatPrice } from "@/lib/formatCurrency";
import { useUnreadMessagesCustomer } from "@/hooks/useUnreadMessages";
import { useCustomerSavedOrders } from "@/hooks/useCustomerSavedOrders";
import ReorderPaymentDialog from "@/components/customer/ReorderPaymentDialog";
import ReorderReviewDialog from "@/components/customer/ReorderReviewDialog";
import { FilterChip, PortalEmpty, PortalHeader, PortalPanel, StatusPill } from "@/components/customer/portal/PortalUI";

const isPlaced = (o: any) => !!o.order_number && !!o.app_id;

function useUserOrders(userId: string | undefined, tenantId: string | null) {
  return useQuery({
    queryKey: ["all_orders", userId, tenantId],
    queryFn: async () => {
      if (!userId) return [];
      let query = supabase
        .from("orders")
        .select(
          "*, branch:branch_id(id, name), order_items(id, product_family_id, build_status, title, spec, quantity, unit_price), order_jobs(id, product_name, job_name, quantity, gross_price, customer_job_status)"
        )
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      if (tenantId) query = query.eq("tenant_id", tenantId);
      const { data, error } = await query;
      if (error) throw error;
      return data;
    },
    enabled: !!userId,
  });
}

async function deleteDraftOrder(orderId: string) {
  const { data: items } = await supabase
    .from("order_items")
    .select("id")
    .eq("order_id", orderId);

  const itemIds = items?.map((i) => i.id) ?? [];

  if (itemIds.length > 0) {
    const { data: docs } = await supabase
      .from("documents")
      .select("id, file_path")
      .in("order_item_id", itemIds);

    const docIds = docs?.map((d) => d.id) ?? [];
    const filePaths = docs?.map((d) => d.file_path).filter(Boolean) ?? [];

    if (docIds.length > 0) {
      await supabase.from("document_sections").delete().in("document_id", docIds);
    }
    for (const itemId of itemIds) {
      await supabase.from("document_sections").delete().eq("order_item_id", itemId);
    }
    for (const itemId of itemIds) {
      await supabase.from("documents").delete().eq("order_item_id", itemId);
    }
    if (filePaths.length > 0) {
      const { deleteFromS3 } = await import("@/lib/s3Storage");
      await deleteFromS3(filePaths);
    }
    await supabase.from("order_items").delete().eq("order_id", orderId);
  }

  const { error } = await supabase.from("orders").delete().eq("id", orderId);
  if (error) throw error;
}

const CustomerOrders = () => {
  const navigate = useNavigate();
  const { tenantPath } = useTenantSlug();
  const { user } = useAuth();
  const { tenantId } = useTenantContext();
  const queryClient = useQueryClient();
  const { data: orders, isLoading } = useUserOrders(user?.id, tenantId);
  const { data: unreadMap = {} } = useUnreadMessagesCustomer();
  const savedOrders = useCustomerSavedOrders();
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  const [reviewSourceId, setReviewSourceId] = useState<string | null>(null);
  const [reorderResult, setReorderResult] = useState<{ id: string; number: string; currency?: string } | null>(null);
  // Tab, search and filters live in the address bar so Back and refresh keep them.
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "placed";
  const search = params.get("q") ?? "";
  const statusFilter = params.get("status") ?? "all";
  const payFilter = params.get("pay") ?? "all";
  const setParam = (key: string, value: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (!value || value === "all" || (key === "tab" && value === "placed")) next.delete(key);
      else next.set(key, value);
      return next;
    }, { replace: true });

  const handleReorder = useCallback((sourceOrderId: string) => {
    setReviewSourceId(sourceOrderId);
  }, []);



  // Visible orders:
  // - Hide cart rows
  // - Hide legacy abandoned drafts (no app_id, no order_number, no real items saved)
  const visibleOrders = (orders ?? []).filter((o: any) => {
    if (o.order_status === "cart") return false;
    if (o.order_status === "quoted") return false; // parked under My Quotes
    if (!isPlaced(o)) {
      const items = o.order_items ?? [];
      if (!o.app_id && !o.order_number) {
        const hasSavedItem = items.some(
          (i: any) => i.build_status && i.build_status !== "draft"
        );
        if (!hasSavedItem) return false;
      }
    }
    return true;
  });

  const placedOrders = visibleOrders.filter(isPlaced).sort((a: any, b: any) => {
    const aUnread = (unreadMap[a.id] || 0) > 0 ? 1 : 0;
    const bUnread = (unreadMap[b.id] || 0) > 0 ? 1 : 0;
    return bUnread - aUnread;
  });
  const draftOrders = visibleOrders.filter((o: any) => !isPlaced(o));

  const handleDeleteOrder = useCallback(
    async (orderId: string) => {
      if (!window.confirm("Delete this draft order? All uploaded files will be removed.")) return;
      setDeletingIds((prev) => new Set(prev).add(orderId));
      try {
        await deleteDraftOrder(orderId);
        queryClient.invalidateQueries({ queryKey: ["all_orders"] });
        toast.success("Draft order deleted");
      } catch (err: any) {
        toast.error("Failed to delete order", { description: err.message });
      } finally {
        setDeletingIds((prev) => {
          const next = new Set(prev);
          next.delete(orderId);
          return next;
        });
      }
    },
    [queryClient]
  );

  const handleClearAllDrafts = useCallback(async () => {
    if (draftOrders.length === 0) return;
    if (!window.confirm(`Delete all ${draftOrders.length} draft orders? This cannot be undone.`)) return;
    for (const draft of draftOrders) {
      setDeletingIds((prev) => new Set(prev).add(draft.id));
      try {
        await deleteDraftOrder(draft.id);
      } catch {
        // continue
      }
    }
    setDeletingIds(new Set());
    queryClient.invalidateQueries({ queryKey: ["all_orders"] });
    toast.success("All drafts cleared");
  }, [draftOrders, queryClient]);

  const templates = savedOrders.data ?? [];
  const needle = search.trim().toLowerCase();
  const matchesSearch = (o: any) =>
    !needle ||
    [
      o.order_number,
      o.po_number,
      ...(o.order_jobs ?? []).flatMap((j: any) => [j.product_name, j.job_name]),
      ...(o.order_items ?? []).map((i: any) => i.title),
    ].some((value) => String(value ?? "").toLowerCase().includes(needle));

  const statusOptions = Object.keys(CUSTOMER_STATUS_LABEL).filter((key) => placedOrders.some((o: any) => o.customer_status === key));
  const payOptions = Object.keys(PAYMENT_LABEL).filter((key) => placedOrders.some((o: any) => resolveDisplayPaymentStatus(o) === key));
  const shownPlaced = placedOrders.filter(
    (o: any) =>
      matchesSearch(o) &&
      (statusFilter === "all" || o.customer_status === statusFilter) &&
      (payFilter === "all" || resolveDisplayPaymentStatus(o) === payFilter),
  );
  const shownDrafts = draftOrders.filter(matchesSearch);
  const shownTemplates = templates.filter((t: any) => !needle || String(t.name ?? "").toLowerCase().includes(needle));
  const filtered = !!needle || statusFilter !== "all" || payFilter !== "all";
  const clearFilters = () => setParams((prev) => {
    const next = new URLSearchParams(prev);
    ["q", "status", "pay"].forEach((key) => next.delete(key));
    return next;
  }, { replace: true });

  const describe = (order: any) => {
    const jobs = order.order_jobs ?? [];
    const names = jobs.map((j: any) => j.job_name || j.product_name).filter(Boolean);
    return {
      first: names.slice(0, 2).join(", ") || "Order",
      more: Math.max(names.length - 2, 0),
      items: jobs.length,
      copies: jobs.reduce((sum: number, j: any) => sum + Number(j.quantity ?? 0), 0),
      total: formatPrice(Number(order.total_amount ?? order.total_price ?? 0), (order.currency as string | undefined) ?? "ZAR"),
      placed: format(new Date(order.submitted_at || order.created_at), "dd MMM yyyy"),
      status: statusPill(order.customer_status),
      payment: paymentPill(resolveDisplayPaymentStatus(order)),
      unread: unreadMap[order.id] || 0,
    };
  };

  const UnreadBadge = ({ count }: { count: number }) =>
    count > 0 ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-destructive px-2 py-0.5 text-xs font-semibold text-destructive-foreground">
        <MessageSquare className="h-3 w-3" />
        {count} new
      </span>
    ) : null;

  const head = "h-9 px-4 text-xs font-medium uppercase tracking-wide text-muted-foreground";
  const cell = "px-4 py-3";

  return (
    <div className="space-y-5">
      <PortalHeader
        title="My Orders"
        description="Track, pay for and reorder your print orders."
        actions={
          <Button size="sm" onClick={() => navigate(tenantPath("orders/new"))}>
            <Plus className="mr-1.5 h-4 w-4" />
            New order
          </Button>
        }
      />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : (
        <Tabs value={tab} onValueChange={(value) => setParam("tab", value)}>
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <TabsList>
              <TabsTrigger value="placed">Placed ({placedOrders.length})</TabsTrigger>
              <TabsTrigger value="drafts">Drafts ({draftOrders.length})</TabsTrigger>
              <TabsTrigger value="templates">Templates ({templates.length})</TabsTrigger>
            </TabsList>
            <div className="relative w-full md:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-9 pl-9"
                aria-label="Search orders"
                placeholder="Search order number or product"
                value={search}
                onChange={(e) => setParam("q", e.target.value)}
              />
            </div>
          </div>

          <TabsContent value="placed" className="mt-4 space-y-3">
            {placedOrders.length > 0 && (statusOptions.length > 1 || payOptions.length > 1 || filtered) && (
              <div className="flex flex-wrap items-center gap-2">
                <FilterChip active={statusFilter === "all"} onClick={() => setParam("status", "all")}>All</FilterChip>
                {statusOptions.map((key) => (
                  <FilterChip key={key} active={statusFilter === key} onClick={() => setParam("status", statusFilter === key ? "all" : key)}>
                    {CUSTOMER_STATUS_LABEL[key]}
                  </FilterChip>
                ))}
                <Select value={payFilter} onValueChange={(value) => setParam("pay", value)}>
                  <SelectTrigger className="ml-auto h-8 w-44 text-xs" aria-label="Filter by payment">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any payment</SelectItem>
                    {payOptions.map((key) => (
                      <SelectItem key={key} value={key}>{PAYMENT_LABEL[key]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <PortalPanel flush>
              {placedOrders.length === 0 ? (
                <PortalEmpty
                  icon={Package}
                  title="No orders yet"
                  action={
                    <Button size="sm" onClick={() => navigate(tenantPath("orders/new"))}>
                      <Plus className="mr-1.5 h-4 w-4" />
                      New order
                    </Button>
                  }
                >
                  Start by uploading a file or selecting a product.
                </PortalEmpty>
              ) : shownPlaced.length === 0 ? (
                <PortalEmpty icon={Search} title="No orders match" action={<Button size="sm" variant="outline" onClick={clearFilters}>Clear filters</Button>}>
                  Try a different search or filter.
                </PortalEmpty>
              ) : (
                <>
                  {/* Desktop: scannable table */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead className={head}>Order</TableHead>
                          <TableHead className={head}>Placed</TableHead>
                          <TableHead className={head}>Items</TableHead>
                          <TableHead className={cn(head, "text-right")}>Copies</TableHead>
                          <TableHead className={cn(head, "text-right")}>Total</TableHead>
                          <TableHead className={head}>Payment</TableHead>
                          <TableHead className={head}>Status</TableHead>
                          <TableHead className={cn(head, "w-10")}><span className="sr-only">Open</span></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {shownPlaced.map((order: any) => {
                          const d = describe(order);
                          return (
                            <TableRow
                              key={order.id}
                              className={cn("cursor-pointer", d.unread > 0 && "bg-destructive/5")}
                              onClick={() => navigate(tenantPath(`orders/${order.id}`))}
                            >
                              <TableCell className={cell}>
                                <div className="flex items-center gap-2">
                                  <Link
                                    to={tenantPath(`orders/${order.id}`)}
                                    onClick={(e) => e.stopPropagation()}
                                    className="font-mono text-sm font-semibold text-foreground hover:text-primary hover:underline"
                                  >
                                    {order.order_number}
                                  </Link>
                                  <UnreadBadge count={d.unread} />
                                </div>
                              </TableCell>
                              <TableCell className={cn(cell, "whitespace-nowrap text-muted-foreground")}>{d.placed}</TableCell>
                              <TableCell className={cn(cell, "max-w-[22rem]")}>
                                <p className="truncate text-foreground">
                                  {d.first}
                                  {d.more > 0 && <span className="text-muted-foreground"> +{d.more} more</span>}
                                </p>
                                {order.branch?.name && <p className="truncate text-xs text-muted-foreground">{order.branch.name}</p>}
                              </TableCell>
                              <TableCell className={cn(cell, "text-right tabular-nums")}>{d.copies}</TableCell>
                              <TableCell className={cn(cell, "whitespace-nowrap text-right font-medium tabular-nums")}>{d.total}</TableCell>
                              <TableCell className={cell}><StatusPill {...d.payment} /></TableCell>
                              <TableCell className={cell}><StatusPill {...d.status} /></TableCell>
                              <TableCell className={cn(cell, "text-muted-foreground")}><ChevronRight className="h-4 w-4" /></TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Phone: compact rows */}
                  <ul className="divide-y divide-border md:hidden">
                    {shownPlaced.map((order: any) => {
                      const d = describe(order);
                      return (
                        <li key={order.id}>
                          <Link to={tenantPath(`orders/${order.id}`)} className={cn("block px-4 py-3 active:bg-muted/50", d.unread > 0 && "bg-destructive/5")}>
                            <div className="flex items-center justify-between gap-3">
                              <span className="font-mono text-sm font-semibold text-foreground">{order.order_number}</span>
                              <span className="text-sm font-medium tabular-nums text-foreground">{d.total}</span>
                            </div>
                            <p className="mt-0.5 truncate text-sm text-muted-foreground">
                              {d.first}{d.more > 0 && ` +${d.more} more`}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <StatusPill {...d.status} />
                              <StatusPill {...d.payment} />
                              <UnreadBadge count={d.unread} />
                              <span className="ml-auto text-xs text-muted-foreground">{d.placed}</span>
                            </div>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </PortalPanel>
          </TabsContent>

          <TabsContent value="drafts" className="mt-4">
            <PortalPanel
              flush
              title="Drafts in progress"
              actions={
                <div className="flex items-center gap-3">
                  <span className="hidden text-xs text-muted-foreground sm:inline">Drafts are deleted automatically after 7 days.</span>
                  {draftOrders.length > 1 && (
                    <Button variant="ghost" size="sm" onClick={handleClearAllDrafts} className="h-7 text-destructive hover:text-destructive">
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      Clear all
                    </Button>
                  )}
                </div>
              }
            >
              {shownDrafts.length === 0 ? (
                <PortalEmpty icon={FileText} title={needle ? "No drafts match" : "No drafts in progress"}>
                  Drafts appear here while you're configuring an order.
                </PortalEmpty>
              ) : (
                <ul className="divide-y divide-border">
                  {shownDrafts.map((order: any) => {
                    const item = order.order_items?.[0];
                    const isDeleting = deletingIds.has(order.id);
                    const ageDays = differenceInDays(new Date(), new Date(order.created_at));
                    const daysLeft = Math.max(7 - ageDays, 0);
                    return (
                      <li key={order.id} className="flex items-center gap-3 px-4 py-2.5">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => navigate(tenantPath(`orders/${order.id}/files`))}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate text-sm font-medium text-foreground">{item?.title || "Untitled draft"}</p>
                          <p className="text-xs text-muted-foreground">
                            Started {format(new Date(order.created_at), "dd MMM")}
                            {order.branch?.name ? ` · ${order.branch.name}` : ""}
                            {" · "}
                            <span className={cn(daysLeft <= 2 && "font-medium text-amber-700")}>
                              {daysLeft === 0 ? "expires today" : `expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`}
                            </span>
                          </p>
                        </button>
                        <Button size="sm" variant="outline" className="h-8" disabled={isDeleting} onClick={() => navigate(tenantPath(`orders/${order.id}/files`))}>
                          Resume
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          aria-label={`Delete draft ${item?.title || ""}`.trim()}
                          disabled={isDeleting}
                          onClick={() => handleDeleteOrder(order.id)}
                        >
                          {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </PortalPanel>
          </TabsContent>

          <TabsContent value="templates" className="mt-4">
            <PortalPanel flush title="Saved templates">
              {shownTemplates.length === 0 ? (
                <PortalEmpty icon={Bookmark} title={needle ? "No templates match" : "No saved templates yet"}>
                  Open any placed order and choose "Save as template" to reorder it later in one click.
                </PortalEmpty>
              ) : (
                <ul className="divide-y divide-border">
                  {shownTemplates.map((tpl: any) => (
                    <li key={tpl.id} className="flex items-center gap-3 px-4 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">{tpl.name}</p>
                        <p className="text-xs text-muted-foreground">
                          Saved {format(new Date(tpl.created_at), "dd MMM yyyy")}
                          {tpl.snapshot?.order_number && ` · from ${tpl.snapshot.order_number}`}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8"
                        disabled={!tpl.source_order_id}
                        onClick={() => tpl.source_order_id && handleReorder(tpl.source_order_id)}
                      >
                        <Repeat className="mr-1.5 h-3.5 w-3.5" />
                        Reorder
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        aria-label={`Delete template ${tpl.name}`}
                        onClick={() => {
                          if (window.confirm(`Delete template "${tpl.name}"?`)) savedOrders.remove.mutate(tpl.id);
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </PortalPanel>
          </TabsContent>
        </Tabs>
      )}
      <ReorderReviewDialog
        sourceOrderId={reviewSourceId}
        onCancel={() => setReviewSourceId(null)}
        onPlaced={(res) => {
          setReviewSourceId(null);
          setReorderResult(res);
          queryClient.invalidateQueries({ queryKey: ["user-orders"] });
        }}
      />
      <ReorderPaymentDialog
        orderId={reorderResult?.id ?? null}
        orderNumber={reorderResult?.number}
        currency={reorderResult?.currency}
        onClose={() => setReorderResult(null)}
      />
    </div>
  );
};

export default CustomerOrders;
