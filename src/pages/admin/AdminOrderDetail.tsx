import { useParams, useNavigate } from "react-router-dom";
import { useOrderDetail } from "@/hooks/useOrders";
import { useState, useEffect } from "react";
import { useTenantContext } from "@/hooks/useTenantContext";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowLeft, CheckCircle2, PencilLine, Receipt, XCircle } from "lucide-react";
import { OrderSummaryTab } from "@/components/orders/detail/OrderSummaryTab";
import { OrderPricingTab } from "@/components/orders/detail/OrderPricingTab";
import { OrderDeliveryTab } from "@/components/orders/detail/OrderDeliveryTab";
import { OrderedByTab } from "@/components/orders/detail/OrderedByTab";
import { JobDetailPanel } from "@/components/orders/detail/JobDetailPanel";
import { TimelinePanel } from "@/components/orders/detail/TimelinePanel";
import { RecordPaymentDialog } from "@/components/orders/RecordPaymentDialog";
import { RefundDialog } from "@/components/orders/RefundDialog";
import { CancelOrderDialog } from "@/components/orders/CancelOrderDialog";
import { ChangeQuantitiesDialog } from "@/components/orders/ChangeQuantitiesDialog";
import { OrderInvoicesList } from "@/components/orders/OrderInvoicesList";
import { recordPaymentEvent } from "@/lib/orders/mutations";
import { useQueryClient } from "@tanstack/react-query";
import { markOrderOpened } from "@/hooks/useUnopenedOrders";
import { toast } from "sonner";
import { buildAdminPath } from "@/lib/adminRouting";
import { ADMIN_STATUS_CONFIG, PAYMENT_STATUS_CONFIG, resolveDisplayPaymentStatus } from "@/lib/orders/status-maps";
import { StatusBadge } from "@/components/orders/StatusBadge";
import { Undo2 } from "lucide-react";
import { formatPrice } from "@/lib/formatCurrency";
import { useMarkOrderReadStaff } from "@/hooks/useUnreadMessages";
import { ImpersonateCustomerButton } from "@/components/admin/ImpersonateCustomer";
import { usePSPAccess } from "@/hooks/usePSPAccess";


export default function AdminOrderDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { tenantId } = useTenantContext();
  const isPSP = usePSPAccess();
  const { data, isLoading, error } = useOrderDetail(id);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [refundDialogOpen, setRefundDialogOpen] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [changeQtyOpen, setChangeQtyOpen] = useState(false);
  const [markingPaid, setMarkingPaid] = useState(false);
  const queryClient = useQueryClient();

  // Auto-select first job once data is loaded.
  useEffect(() => {
    if (!selectedJobId && data?.jobs?.[0]) {
      setSelectedJobId(data.jobs[0].id);
    }
  }, [data?.jobs, selectedJobId]);

  // Mark customer messages as read whenever admin opens an order.
  useMarkOrderReadStaff(id);

  // Clear the "new order" highlight for the whole team the first time anyone opens it.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    markOrderOpened(id).then(() => {
      if (cancelled) return;
      queryClient.invalidateQueries({ queryKey: ["unopened-orders"] });
      queryClient.invalidateQueries({ queryKey: ["new-orders-count"] });
      queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
    });
    return () => {
      cancelled = true;
    };
  }, [id, queryClient]);


  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (error || !data?.order) {
    return (
      <div className="space-y-4">
        <Button variant="outline" onClick={() => navigate(buildAdminPath("/admin/orders", tenantId))}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to Order Manager
        </Button>
        <p className="text-destructive">Order not found</p>
      </div>
    );
  }

  const { order, jobs, addresses, timeline, messages, payments, documents, sourceDocuments, orderedByProfile, adjustments } = data as any;
  const selectedJob = selectedJobId
    ? jobs.find((j: any) => j.id === selectedJobId)
    : jobs[0] || null;

  const handleMarkAsPaid = async () => {
    if (!order || order.amount_due <= 0) return;
    if (!window.confirm(`Mark order ${order.order_number} as fully paid (${formatPrice(Number(order.amount_due), order.currency)})?`)) return;
    setMarkingPaid(true);
    try {
      await recordPaymentEvent({
        order_id: order.id,
        provider: "manual",
        status: "paid",
        amount: Number(order.amount_due),
        currency: order.currency,
        payment_reference: "Marked paid by admin",
      });
      toast.success("Order marked as paid");
      queryClient.invalidateQueries({ queryKey: ["order-detail", order.id] });
      queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
    } catch (err: any) {
      toast.error(err.message || "Failed to mark as paid");
    } finally {
      setMarkingPaid(false);
    }
  };

  const orderMeta = ((order as any).metadata ?? {}) as Record<string, any>;
  const onAccount = orderMeta.payment_method === "account";
  const accountTermsDays = Number(orderMeta.payment_terms_days ?? 30);
  const displayPaymentStatus = resolveDisplayPaymentStatus({
    payment_status: order.payment_status,
    metadata: orderMeta,
  });
  const paymentConfig = PAYMENT_STATUS_CONFIG[displayPaymentStatus];
  const adminConfig = ADMIN_STATUS_CONFIG[order.admin_status as keyof typeof ADMIN_STATUS_CONFIG];
  const isCancelled = order.admin_status === "cancelled";

  return (
    <div className="min-w-0 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => navigate(buildAdminPath("/admin/orders", tenantId))}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Order Manager
          </Button>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-sm font-semibold">{order.order_number || order.id.slice(0, 8)}</span>
            {adminConfig && <StatusBadge {...adminConfig} />}
            {!isPSP && paymentConfig && (
              <StatusBadge
                {...paymentConfig}
                label={onAccount ? `On Account · ${accountTermsDays}d terms` : paymentConfig.label}
              />
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {!isPSP && orderedByProfile?.id && (
            <ImpersonateCustomerButton
              profileId={orderedByProfile.id}
              email={orderedByProfile.email ?? order.customer_email ?? null}
              name={
                [orderedByProfile.first_name, orderedByProfile.last_name].filter(Boolean).join(" ") ||
                orderedByProfile.display_name ||
                null
              }
              branchId={(order as any).branch_id ?? null}
              rest={`/orders/${order.id}`}
              label="Open as customer"
            />
          )}
          {!isPSP && !isCancelled && !["dispatched", "completed"].includes(order.admin_status) && (
            <Button size="sm" variant="outline" onClick={() => setChangeQtyOpen(true)}>
              <PencilLine className="mr-2 h-4 w-4" /> Change quantities
            </Button>
          )}
          {!isPSP && !isCancelled && Number(order.amount_paid) > 0 && (
            <Button size="sm" variant="outline" onClick={() => setRefundDialogOpen(true)}>
              <Undo2 className="mr-2 h-4 w-4" /> Refund
            </Button>
          )}
          {!isPSP && !isCancelled && order.amount_due > 0 && (
            <>
              <Button size="sm" variant="outline" onClick={() => setPaymentDialogOpen(true)}>
                <Receipt className="mr-2 h-4 w-4" /> Record Payment
              </Button>
              <Button size="sm" onClick={handleMarkAsPaid} disabled={markingPaid}>
                <CheckCircle2 className="mr-2 h-4 w-4" />
                {markingPaid ? "Marking..." : "Mark as Paid"}
              </Button>
            </>
          )}
          {!isPSP && !isCancelled && order.admin_status !== "completed" && (
            <Button
              size="sm"
              variant="outline"
              className="text-destructive hover:text-destructive"
              onClick={() => setCancelDialogOpen(true)}
            >
              <XCircle className="mr-2 h-4 w-4" /> Cancel order
            </Button>
          )}
        </div>
      </div>

      {!isPSP && <><RecordPaymentDialog
        open={paymentDialogOpen}
        onOpenChange={setPaymentDialogOpen}
        orderId={order.id}
        amountDue={Number(order.amount_due)}
        currency={order.currency}
      />
      <ChangeQuantitiesDialog
        open={changeQtyOpen}
        onOpenChange={setChangeQtyOpen}
        orderId={order.id}
        jobs={jobs}
        currency={order.currency}
        amountPaid={Number(order.amount_paid)}
        totalAmount={Number(order.total_amount)}
      />
      <RefundDialog
        open={refundDialogOpen}
        onOpenChange={setRefundDialogOpen}
        orderId={order.id}
        amountPaid={Number(order.amount_paid)}
        currency={order.currency}
      />
      <CancelOrderDialog
        open={cancelDialogOpen}
        onOpenChange={setCancelDialogOpen}
        orderId={order.id}
        orderNumber={order.order_number || order.id.slice(0, 8)}
        amountPaid={Number(order.amount_paid)}
        currency={order.currency}
      />

      {/* 3-column layout */}
      </>}
      <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-[320px_minmax(0,1fr)_360px]">
        {/* LEFT: Order details + job list */}
        <div className="min-w-0 space-y-4">
          <div className="text-sm font-medium text-primary">Order Details</div>
          <Tabs defaultValue="summary" className="w-full">
            <TabsList className={`w-full grid ${isPSP ? "grid-cols-3" : "grid-cols-4"} h-8`}>
              <TabsTrigger value="summary" className="text-xs">Summary</TabsTrigger>
              {!isPSP && <TabsTrigger value="pricing" className="text-xs">Pricing</TabsTrigger>}
              <TabsTrigger value="delivery" className="text-xs">Delivery</TabsTrigger>
              <TabsTrigger value="ordered_by" className="text-xs">Ordered by</TabsTrigger>
            </TabsList>

            <TabsContent value="summary" className="mt-3">
              <OrderSummaryTab
                order={order}
                jobs={jobs}
                selectedJobId={selectedJobId}
                onSelectJob={setSelectedJobId}
              />
            </TabsContent>

            {!isPSP && <TabsContent value="pricing" className="mt-3 space-y-3">
              <OrderPricingTab order={order} jobs={jobs} payments={payments} addresses={addresses} adjustments={adjustments} editable />
              <OrderInvoicesList orderId={order.id} staff />
            </TabsContent>}

            <TabsContent value="delivery" className="mt-3">
              <OrderDeliveryTab addresses={addresses} order={order} editable={!isPSP} />
            </TabsContent>

            <TabsContent value="ordered_by" className="mt-3">
              <OrderedByTab order={order} orderedByProfile={orderedByProfile} />
            </TabsContent>
          </Tabs>
        </div>

        {/* CENTER: Job detail */}
        <div className="min-w-0">
          <div className="text-sm font-medium text-primary mb-4">Job Details</div>
          {selectedJob ? (
            <JobDetailPanel job={selectedJob} documents={documents} sourceDocuments={sourceDocuments} currency={order.currency} orderNumber={order.order_number} />
          ) : (
            <div className="rounded-lg border bg-card p-8 text-center text-muted-foreground">
              No jobs in this order
            </div>
          )}
        </div>

        {/* RIGHT: Timeline + messaging */}
        <div className="min-w-0">
          <TimelinePanel
            orderId={order.id}
            timeline={timeline}
            messages={messages}
            appId={order.app_id}
            tenantId={order.tenant_id}
            branchId={order.branch_id}
          />
        </div>
      </div>
    </div>
  );
}
