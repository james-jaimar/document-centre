import CompanyApprovals from "@/pages/dashboard/CompanyApprovals";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import { useNavigate, useParams } from "react-router-dom";
import { useOrderDetail } from "@/hooks/useOrders";
import { useTenantContext } from "@/hooks/useTenantContext";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ArrowLeft,
  Package,
  MessageSquare,
  Send,
  Truck,
  CreditCard,
  FileText,
  Download,
  Calendar,
  Receipt,
  Eye,
} from "lucide-react";
import { format } from "date-fns";
import { useEffect, useState } from "react";
import { sendMessage } from "@/lib/orders/mutations";
import MessageAttachmentInput, { type SelectedAttachment } from "@/components/messages/MessageAttachmentInput";
import MessageAttachmentChips from "@/components/messages/MessageAttachmentChips";
import { uploadMessageAttachment } from "@/lib/messages/attachments";
import { OrderInvoicesList } from "@/components/orders/OrderInvoicesList";
import ReorderPaymentDialog from "@/components/customer/ReorderPaymentDialog";
import ReorderReviewDialog from "@/components/customer/ReorderReviewDialog";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { resolveDisplayPaymentStatus } from "@/lib/orders/status-maps";
import PreviewLightbox from "@/components/order/PreviewLightbox";
import { resolvePreviewType } from "@/lib/orders/inferPreviewType";
import { bindingArtFromSlug } from "@/lib/orders/selectedBindingArt";
import PhotoPrintsAdminGallery from "@/components/orders/detail/PhotoPrintsAdminGallery";
import ArtworkAdminProof from "@/components/orders/detail/ArtworkAdminProof";
import PlacedPerfectBoundPreview from "@/components/orders/detail/PlacedPerfectBoundPreview";
import BookshelfSaveButton from "@/components/customer/BookshelfSaveButton";
import { ConsignmentTracking } from "@/components/customer/ConsignmentTracking";
import { useOrderConsignments } from "@/hooks/useOrderConsignments";

import { useMarkOrderReadCustomer } from "@/hooks/useUnreadMessages";
import { useBranch } from "@/contexts/BranchContext";
import { useCustomerSavedOrders } from "@/hooks/useCustomerSavedOrders";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Repeat, Bookmark, ChevronDown } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { jobStatusPill, paymentPill, statusPill } from "@/lib/orders/customerStatus";
import { InfoRow, PortalHeader, PortalPanel, SpecRow, StatusPill } from "@/components/customer/portal/PortalUI";



import { formatPrice } from "@/lib/formatCurrency";
import { ManageOrderActions, ManageOrderNote } from "@/components/customer/ManageOrderActions";
import { buildPreviewFallback, chosenPageSizeMm, sourceDocumentsForJob } from "@/lib/orders/previewFallbacks";


const fmt = (amount: number, currency = "ZAR") => formatPrice(Number(amount ?? 0), currency);

const formatBytes = (bytes?: number | null) => {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const CustomerOrderDetail = () => {
  const { id } = useParams<{ id: string }>();
  const { data: consignments = [] } = useOrderConsignments(id);
  const isSplitDelivery = consignments.length > 0;
  const { tenantPath } = useTenantSlug();
  const navigate = useNavigate();
  const { tenantId } = useTenantContext();
  const { data, isLoading, error } = useOrderDetail(id);
  const queryClient = useQueryClient();

  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [previewJob, setPreviewJob] = useState<any | null>(null);
  /** Perfect-bound jobs open on the cover; "pages" switches to the inside-pages flip book. */
  const [previewMode, setPreviewMode] = useState<"cover" | "pages">("cover");

  const order = data?.order;
  const jobs = data?.jobs ?? [];
  const addresses = data?.addresses ?? [];
  const timeline = data?.timeline ?? [];
  const messages = data?.messages ?? [];
  const payments = data?.payments ?? [];
  const documents = data?.documents ?? [];
  const sourceDocuments = (data as any)?.sourceDocuments ?? [];

  // Mark staff→customer messages as read whenever this order is opened.
  useMarkOrderReadCustomer(id);

  // Auto-resolve the branch from the order itself, so customers arriving
  // from an emailed order link don't get blocked by the branch picker.
  const { allBranches, activeBranch, selectBranch } = useBranch();
  useEffect(() => {
    const branchId = (order as any)?.branch_id;
    if (!branchId) return;
    if (activeBranch?.id === branchId) return;
    const match = allBranches.find((b) => b.id === branchId);
    if (match) selectBranch(match);
  }, [order, allBranches, activeBranch?.id, selectBranch]);





  const handleSendMessage = async () => {
    if ((!messageText.trim() && pendingFiles.length === 0) || !id) return;
    setSending(true);
    try {
      let attachments: Awaited<ReturnType<typeof uploadMessageAttachment>>[] = [];
      if (pendingFiles.length > 0) {
        if (!order?.tenant_id) throw new Error("Could not attach files to this order");
        attachments = [];
        for (const pf of pendingFiles) {
          attachments.push(
            await uploadMessageAttachment(pf.file, {
              tenantId: order.tenant_id,
              branchId: order.branch_id,
              orderId: id,
            }),
          );
        }
      }
      const body =
        messageText.trim() ||
        `Sent ${attachments.length} attachment${attachments.length === 1 ? "" : "s"}`;
      await sendMessage({
        order_id: id,
        message_body: body,
        sender_type: "customer",
        is_internal: false,
        attachments: attachments.length > 0 ? attachments : undefined,
      });
      setMessageText("");
      setPendingFiles([]);
      queryClient.invalidateQueries({ queryKey: ["order-detail", id] });
      toast.success("Message sent");
    } catch (err: any) {
      toast.error(err.message || "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  const [pendingFiles, setPendingFiles] = useState<SelectedAttachment[]>([]);
  const [reviewSourceId, setReviewSourceId] = useState<string | null>(null);
  const [reorderResult, setReorderResult] = useState<{ id: string; number: string; currency?: string } | null>(null);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const savedOrders = useCustomerSavedOrders();

  const handleReorder = () => {
    if (!id) return;
    setReviewSourceId(id);
  };


  const handlePayNow = async () => {
    if (!order) return;
    try {
      const { listOrderOnlineProviders, startHostedPayment } = await import(
        "@/lib/payments/redirectToHostedPayment"
      );
      const providers = await listOrderOnlineProviders(order.id);
      if (!providers.length) {
        toast.info("Online payments not available", {
          description: "Please pay via EFT; your store will mark the order paid once received.",
        });
        return;
      }
      // Prefer PayFast for ZAR orders, otherwise first available.
      const preferred =
        providers.find((p) => p.provider === "payfast" && (order.currency || "ZAR") === "ZAR") ??
        providers[0];
      const origin = window.location.origin;
      const returnUrl = `${origin}${tenantPath(`orders/${order.id}`)}`;
      const cancelUrl = `${origin}${tenantPath(`orders/${order.id}`)}?payment=cancelled`;
      await startHostedPayment({
        orderId: order.id,
        provider: preferred.provider,
        returnUrl,
        cancelUrl,
      });
    } catch (e: any) {
      toast.error("Failed to start payment", { description: e?.message });
    }
  };

  const handleSaveTemplate = async () => {
    if (!order || !templateName.trim()) return;
    await savedOrders.create.mutateAsync({
      name: templateName.trim(),
      app_id: (order as any).app_id,
      branch_id: (order as any).branch_id ?? null,
      source_order_id: order.id,
      snapshot: { order_number: order.order_number, total_amount: order.total_amount },
    });
    setSaveTemplateOpen(false);
    setTemplateName("");
  };


  const getTimeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground">Order not found</p>
        <Button variant="outline" className="mt-4" onClick={() => navigate(tenantPath("orders"))}>
          Back to Orders
        </Button>
      </div>
    );
  }

  if (tenantId && order.tenant_id && order.tenant_id !== tenantId) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground">This order doesn't belong to this storefront</p>
        <Button variant="outline" className="mt-4" onClick={() => navigate(tenantPath("orders"))}>
          Back to Orders
        </Button>
      </div>
    );
  }

  if ((order as any).approval_company_id && order.payment_status !== "paid") return <CompanyApprovals/>;
  const delivery = addresses.find((a: any) => a.address_type === "delivery");
  const billing = addresses.find((a: any) => a.address_type === "billing");
  const visibleDocs = documents.filter((d: any) => d.is_customer_visible);

  // Merge timeline + messages for feed
  const feed = [
    ...timeline.filter((t: any) => t.visibility !== "admin").map((t: any) => ({ ...t, _type: "timeline" as const })),
    ...messages.filter((m: any) => !m.is_internal).map((m: any) => ({ ...m, _type: "message" as const })),
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const branch = (order as any).branch;
  const isCollection = order.fulfillment_type === "collection" || (!delivery && !!branch);
  const fulfilmentMethod = isCollection ? "Collection" : delivery ? "Delivery" : billing ? "Collection" : "—";

  const currency = (order.currency as string | undefined) ?? "ZAR";
  const payKey = resolveDisplayPaymentStatus(order);
  const onAccount = payKey === "on_account";
  const canPay = order.amount_due > 0 && !onAccount;
  const placedAt = new Date(order.submitted_at || order.created_at);
  const purgeDate = order.submitted_at ? new Date(order.submitted_at) : null;
  if (purgeDate) purgeDate.setMonth(purgeDate.getMonth() + 12);
  const addressBlock = "rounded-lg border border-border bg-muted/30 p-3 text-sm";

  return (
    <div className="space-y-5">
      {/* One slim bar: where you are, what state it's in, what you can do */}
      <PortalHeader
        leading={
          <Button variant="outline" size="icon" className="h-9 w-9" aria-label="Back to orders" onClick={() => navigate(tenantPath("orders"))}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
        }
        title={<>Order <span className="font-mono">{order.order_number || order.id.slice(0, 8)}</span></>}
        meta={
          <>
            <StatusPill {...statusPill(order.customer_status)} />
            <StatusPill {...paymentPill(payKey)} />
          </>
        }
        description={`Placed ${format(placedAt, "dd MMM yyyy 'at' HH:mm")}`}
        actions={
          <>
            {canPay && (
              <Button size="sm" onClick={handlePayNow}>
                <CreditCard className="mr-1.5 h-3.5 w-3.5" />
                Pay now
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={handleReorder}>
              <Repeat className="mr-1.5 h-3.5 w-3.5" />
              Reorder
            </Button>
            <Button size="sm" variant="outline" onClick={() => setSaveTemplateOpen(true)}>
              <Bookmark className="mr-1.5 h-3.5 w-3.5" />
              Save as template
            </Button>
            <ManageOrderActions
              order={order}
              jobs={jobs as any}
              onAfterChange={() => queryClient.invalidateQueries({ queryKey: ["order-detail", id] })}
            />
          </>
        }
      />

      <ManageOrderNote order={order} jobs={jobs as any} />

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[300px_minmax(0,1fr)_340px]">
        {/* Middle: what was ordered */}
        <div className="min-w-0 xl:col-start-2 xl:row-start-1">
          <PortalPanel flush icon={Package} title={`Your items (${jobs.length})`}>
            <div className="divide-y divide-border">
              {jobs.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground">No items in this order</p>
              ) : (
                jobs.map((job: any) => {
                  const config = (job.configuration as any) || {};
                  const summary = config.summary || {};
                  const sections = (config.sections as any[]) || [];
                  const jobDocs = visibleDocs.filter((d: any) => d.job_id === job.id);
                  const isPhotoPrints = !!config.photo_prints || job.product_category === "photo-prints";

                  const summarySpecs: { label: string; value: string }[] = [];
                  for (let i = 1; i <= 6; i++) {
                    const label = summary[`primary_spec_${i}_label`];
                    const value = summary[`primary_spec_${i}_value`];
                    if (label && value) summarySpecs.push({ label, value });
                  }
                  const hasPreview = (config.preview?.thumbnails ?? []).some((t: string) => !!t) || config.perfect_bound_cover;
                  const canSaveToShelf = Array.isArray(config.merge_directives) && config.merge_directives.length > 0 && job.customer_job_status !== "cancelled";

                  return (
                    <article key={job.id} className="space-y-3 px-4 py-4">
                      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-foreground">{job.job_name || job.product_name}</h3>
                          {job.job_name && <p className="text-xs text-muted-foreground">{job.product_name}</p>}
                        </div>
                        <div className="flex items-center gap-3">
                          <StatusPill {...jobStatusPill(job.customer_job_status)} />
                          <p className="text-sm font-semibold tabular-nums text-foreground">{fmt(job.gross_price, currency)}</p>
                        </div>
                      </div>

                      <dl className="grid gap-x-8 sm:grid-cols-2">
                        <SpecRow label="Quantity">
                          {job.quantity}
                          {job.unit_label ? ` ${job.unit_label}` : ""}
                        </SpecRow>
                        {summarySpecs.map((spec, i) => (
                          <SpecRow key={i} label={spec.label}>{spec.value}</SpecRow>
                        ))}
                      </dl>

                      {(hasPreview || canSaveToShelf) && (
                        <div className="flex flex-wrap items-center gap-2">
                          {hasPreview && (
                            <Button variant="outline" size="sm" className="h-8" onClick={() => { setPreviewMode("cover"); setPreviewJob(job); }}>
                              <Eye className="mr-1.5 h-3.5 w-3.5" />
                              {config.perfect_bound_cover ? "View book" : "View preview"}
                            </Button>
                          )}
                          {canSaveToShelf && (
                            <BookshelfSaveButton orderJobId={job.id} name={job.job_name || job.product_name} className="h-8 gap-1.5 px-3 text-sm" />
                          )}
                        </div>
                      )}

                      {sections.length > 0 && (
                        <Collapsible>
                          <CollapsibleTrigger className="group inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            Full specification
                            <ChevronDown className="h-4 w-4 transition-transform group-data-[state=open]:rotate-180" />
                          </CollapsibleTrigger>
                          <CollapsibleContent className="mt-2 space-y-3 border-t border-border pt-3">
                            {sections.map((sec: any, idx: number) => (
                              <div key={idx}>
                                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{sec.title}</p>
                                <dl className="grid gap-x-8 sm:grid-cols-2">
                                  {(sec.items || []).map((item: any, i: number) => (
                                    <SpecRow key={i} label={item.label}>{item.value}</SpecRow>
                                  ))}
                                </dl>
                              </div>
                            ))}
                          </CollapsibleContent>
                        </Collapsible>
                      )}

                      {/* Templated / supplied artwork — same proof the admin sees */}
                      {(config.templated_artwork || config.uploaded_artwork) && (
                        <ArtworkAdminProof
                          templatedArtwork={config.templated_artwork}
                          uploadedArtwork={config.uploaded_artwork}
                          heading="Your artwork proof"
                        />
                      )}

                      {isPhotoPrints && <PhotoPrintsAdminGallery photoPrints={config.photo_prints} />}

                      {jobDocs.length > 0 && !isPhotoPrints && (
                        <div>
                          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Files</p>
                          <ul className="divide-y divide-border rounded-lg border border-border">
                            {jobDocs.map((doc: any) => (
                              <li key={doc.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                                <div className="flex min-w-0 items-center gap-2">
                                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                                  <span className="truncate">{doc.file_name}</span>
                                  {doc.file_size_bytes && (
                                    <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(doc.file_size_bytes)}</span>
                                  )}
                                </div>
                                {doc.storage_bucket && doc.storage_path && (
                                  <button
                                    onClick={async () => {
                                      const { downloadDocument } = await import("@/lib/orders/mutations");
                                      try {
                                        await downloadDocument(doc.id, doc.file_name);
                                      } catch (e: any) {
                                        toast.error(e.message);
                                      }
                                    }}
                                    className="flex shrink-0 items-center gap-1 text-sm text-primary hover:underline"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    Download
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </PortalPanel>
        </div>

        {/* Left: the order at a glance */}
        <div className="min-w-0 space-y-4 xl:col-start-1 xl:row-start-1">
          <PortalPanel icon={Receipt} title="Order summary" bodyClassName="py-2.5">
            <dl className="divide-y divide-border/60">
              <InfoRow label="Order number"><span className="font-mono">{order.order_number || order.id.slice(0, 8)}</span></InfoRow>
              <InfoRow label="Placed">{format(placedAt, "dd MMM yyyy, HH:mm")}</InfoRow>
              <InfoRow label="Fulfilment">{fulfilmentMethod}</InfoRow>
              {order.date_required && (
                <InfoRow label={<span className="inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />Required by</span>}>
                  {format(new Date(order.date_required), "dd MMM yyyy")}
                </InfoRow>
              )}
              {order.turnaround_time_text && <InfoRow label="Turnaround">{order.turnaround_time_text}</InfoRow>}
              {order.po_number && <InfoRow label="PO number">{order.po_number}</InfoRow>}
              {order.cost_centre && <InfoRow label="Cost centre">{order.cost_centre}</InfoRow>}
              {branch?.name && <InfoRow label="Branch">{branch.name}</InfoRow>}
              {purgeDate && <InfoRow label="Files kept until">{format(purgeDate, "dd MMM yyyy")}</InfoRow>}
            </dl>
          </PortalPanel>

          <PortalPanel icon={CreditCard} title="Payment" bodyClassName="py-2.5">
            <dl>
              <InfoRow label="Subtotal"><span className="font-normal tabular-nums">{fmt(order.subtotal, currency)}</span></InfoRow>
              {order.delivery_amount > 0 && (
                <InfoRow label="Delivery"><span className="font-normal tabular-nums">{fmt(order.delivery_amount, currency)}</span></InfoRow>
              )}
              {order.discount_amount > 0 && (
                <InfoRow label="Discount"><span className="font-normal tabular-nums text-emerald-700">-{fmt(order.discount_amount, currency)}</span></InfoRow>
              )}
              {Number(order.vat_amount) > 0 && (
                <InfoRow label="VAT"><span className="font-normal tabular-nums">{fmt(order.vat_amount, currency)}</span></InfoRow>
              )}
              <InfoRow label={<span className="font-semibold text-foreground">Total</span>} className="mt-1 border-t border-border pt-2.5">
                <span className="text-base font-semibold tabular-nums">{fmt(order.total_amount, currency)}</span>
              </InfoRow>
              {payments.map((p: any) => (
                <InfoRow key={p.id} label={<>Paid ({p.provider}){p.paid_at ? ` · ${format(new Date(p.paid_at), "dd MMM")}` : ""}</>} className="text-xs">
                  <span className="font-normal tabular-nums text-emerald-700">{fmt(p.amount, currency)}</span>
                </InfoRow>
              ))}
              <InfoRow label={<span className="font-semibold text-foreground">{onAccount ? "Charged to account" : "Amount due"}</span>}>
                <span className={cn("font-semibold tabular-nums", onAccount ? "text-sky-700" : order.amount_due > 0 ? "text-destructive" : "text-emerald-700")}>
                  {fmt(order.amount_due, currency)}
                </span>
              </InfoRow>
            </dl>
            {onAccount && (
              <p className="pb-1.5 pt-2 text-xs text-muted-foreground">
                Charged to your trade account on 30-day terms — it will appear on your monthly statement. No payment needed now.
              </p>
            )}
            {canPay && (
              <Button size="sm" onClick={handlePayNow} className="mb-1.5 mt-2 w-full">
                <CreditCard className="mr-1.5 h-3.5 w-3.5" />
                Pay now
              </Button>
            )}
          </PortalPanel>

          <PortalPanel icon={Truck} title={isCollection ? "Collection" : "Delivery"} bodyClassName="space-y-3">
            {isSplitDelivery && <ConsignmentTracking orderId={order.id} />}

            {delivery && !isSplitDelivery && (
              <div className={addressBlock}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ship to</p>
                {delivery.contact_name && <p className="font-medium">{delivery.contact_name}</p>}
                {delivery.company_name && <p>{delivery.company_name}</p>}
                {delivery.line1 && <p>{delivery.line1}</p>}
                {delivery.line2 && <p>{delivery.line2}</p>}
                {(delivery.suburb || delivery.city) && <p>{[delivery.suburb, delivery.city].filter(Boolean).join(", ")}</p>}
                {(delivery.postal_code || delivery.province) && <p>{[delivery.postal_code, delivery.province].filter(Boolean).join(" ")}</p>}
                {delivery.phone && <p className="mt-1 text-muted-foreground">{delivery.phone}</p>}
                {delivery.instructions && <p className="mt-1 italic text-muted-foreground">Instructions: {delivery.instructions}</p>}
              </div>
            )}

            {isCollection && branch && (
              <div className={addressBlock}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Collect from</p>
                <p className="font-medium">{branch.name}</p>
                {branch.address && <p>{branch.address}</p>}
                {branch.city && <p>{branch.city}</p>}
                {(branch.postal_code || branch.province) && <p>{[branch.postal_code, branch.province].filter(Boolean).join(" ")}</p>}
                {branch.phone && <p className="mt-1 text-muted-foreground">{branch.phone}</p>}
                {branch.email && <p className="text-muted-foreground">{branch.email}</p>}
                <p className="mt-2 text-xs text-muted-foreground">Your store will contact you when this order is ready for collection.</p>
              </div>
            )}

            {isCollection && !branch && (
              <p className="text-sm text-muted-foreground">Your store will contact you when this order is ready for collection.</p>
            )}

            {isSplitDelivery ? null : (order as any).tracking_number ? (
              <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
                <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide">Tracking</p>
                <p>
                  {(order as any).tracking_carrier && <span className="font-medium">{(order as any).tracking_carrier} · </span>}
                  <span className="font-mono">{(order as any).tracking_number}</span>
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {order.fulfilment_status === "ready" ? "Ready for collection / dispatch" : "Tracking will appear here once dispatched."}
              </p>
            )}
          </PortalPanel>

          <OrderInvoicesList orderId={order.id} />
        </div>

        {/* Right: messages and timeline, always in view on a laptop */}
        <div className="min-w-0 lg:sticky lg:top-[104px] lg:col-start-2 lg:row-span-2 lg:row-start-1 xl:col-start-3 xl:row-span-1">
          <PortalPanel icon={MessageSquare} title="Messages & timeline" bodyClassName="space-y-3">
            <div className="space-y-2">
              <textarea
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                aria-label="Message to the branch"
                placeholder="Ask a question about your order..."
                className="min-h-[64px] w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/30"
              />
              <div className="flex items-end justify-between gap-2">
                <MessageAttachmentInput files={pendingFiles} onChange={setPendingFiles} uploading={sending} />
                <Button
                  size="sm"
                  disabled={(!messageText.trim() && pendingFiles.length === 0) || sending}
                  onClick={handleSendMessage}
                  className="h-8 shrink-0"
                >
                  <Send className="mr-1.5 h-3.5 w-3.5" />
                  {sending ? "Sending..." : "Send"}
                </Button>
              </div>
            </div>

            <div className="max-h-[460px] overflow-y-auto border-t border-border pt-3">
              {feed.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No activity yet</p>
              ) : (
                feed.map((item) => (
                  <div key={item.id} className="relative ml-1 border-l border-border pb-4 pl-4 last:pb-0">
                    <div className={cn("absolute -left-[4.5px] top-1.5 h-2 w-2 rounded-full", item._type === "message" ? "bg-primary" : "bg-border")} />
                    {item._type === "message" ? (
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold">{item.sender_type === "customer" ? "You" : "Support"}</span>
                          <span className="text-xs text-muted-foreground">{getTimeAgo(item.created_at)}</span>
                        </div>
                        <div
                          className={cn(
                            "whitespace-pre-wrap break-words rounded-lg border px-3 py-2 text-sm",
                            item.sender_type === "customer" ? "border-primary/20 bg-primary/5 text-foreground" : "border-amber-200 bg-amber-50 text-amber-900",
                          )}
                        >
                          {item.message_body}
                        </div>
                        <MessageAttachmentChips attachments={item.message_attachments} />
                      </div>
                    ) : (
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-sm text-muted-foreground">{item.description}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{getTimeAgo(item.created_at)}</span>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </PortalPanel>
        </div>
      </div>

      {previewJob && previewMode === "cover" && (previewJob.configuration as any)?.perfect_bound_cover && (
        <PlacedPerfectBoundPreview
          cover={(previewJob.configuration as any).perfect_bound_cover}
          insidePages={() => setPreviewMode("pages")}
          onClose={() => setPreviewJob(null)}
        />
      )}

      {previewJob && (previewMode === "pages" || !(previewJob.configuration as any)?.perfect_bound_cover) && (() => {
        const snap = (previewJob.configuration?.preview ?? {}) as any;
        const fallbackPreview = buildPreviewFallback(sourceDocumentsForJob(previewJob, sourceDocuments));
        const savedThumbs = (snap.thumbnails ?? []) as string[];
        const previewPdfSources = Array.isArray(snap.pdfSources) && snap.pdfSources.length > 0
          ? snap.pdfSources
          : fallbackPreview.pdfSources;
        const chosenSize = chosenPageSizeMm(previewJob, resolvePreviewType(previewJob), snap.pdfSizeMm ?? fallbackPreview.pdfSizeMm);
        return (
          <PreviewLightbox
            thumbnailPaths={savedThumbs.length > 0 ? savedThumbs : fallbackPreview.thumbnails}
            productType={resolvePreviewType(previewJob)}
            effects={snap.effects}
            colorFlags={snap.colorFlags}
            bleedFlags={snap.bleedFlags}
            pageRoles={snap.pageRoles}
            sectionTypes={snap.sectionTypes}
            pageLabels={snap.pageLabels}
            pageColors={snap.pageColors}
            tabPositions={snap.tabPositions}
            displayPageNumbers={snap.displayPageNumbers}
            faceLabels={snap.faceLabels}
            bindingEdge={snap.bindingEdge}
            bindingArt={snap.bindingArt ?? bindingArtFromSlug((previewJob.configuration as any)?.raw_spec?.selected_options?.Binding)}
            pageAspectRatio={chosenSize ? chosenSize.widthMm / chosenSize.heightMm : snap.pageAspectRatio ?? fallbackPreview.pageAspectRatio ?? undefined}
            pdfSources={previewPdfSources}
            canvasSizeMm={chosenSize ?? snap.canvasSizeMm ?? fallbackPreview.canvasSizeMm}
            pdfSizeMm={snap.pdfSizeMm ?? fallbackPreview.pdfSizeMm}
            scaleMode={snap.scaleMode}
            trimCrop={snap.trimCrop ?? fallbackPreview.trimCrop}
            pocketCoverPath={snap.pocketCoverThumbnail}
            onClose={() => setPreviewJob(null)}
          />
        );
      })()}

      <Dialog open={saveTemplateOpen} onOpenChange={setSaveTemplateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save order as template</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="tpl-name">Template name</Label>
            <Input
              id="tpl-name"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder={`e.g. ${order.order_number ?? "Monthly reprint"}`}
              autoFocus
            />
            <p className="text-xs text-muted-foreground">
              You'll be able to re-order this from the Templates tab in My Orders.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveTemplateOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveTemplate} disabled={!templateName.trim() || savedOrders.create.isPending}>
              {savedOrders.create.isPending ? "Saving…" : "Save template"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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

export default CustomerOrderDetail;
