import { useBranch } from "@/contexts/BranchContext";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import {
  useOrderData,
  useCreateOrder,
  useAddSection,
  useUpdateSection,
  useDeleteSection,
} from "@/hooks/useOrderBuilder";
import { useDocumentUpload, recoverThumbnailGaps, reconcileStuckDocument } from "@/hooks/useDocumentUpload";
import { isPerfectBoundFamily, sectionPageCount } from "@/lib/perfectBinding/workflow";
import { checkPageLimits } from "@/lib/perfectBinding/spine";
import { moveSectionUpdates, nextSortOrder } from "@/lib/orders/sectionOrdering";
import FileUploader from "@/components/order/FileUploader";
import FileList from "@/components/order/FileList";
import SectionActions from "@/components/order/SectionActions";
import SectionList from "@/components/order/SectionList";
import { useSignedThumbnailUrl } from "@/lib/thumbnailUtils";
import { FileText, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import PreviewLightbox from "@/components/order/PreviewLightbox";
import UploadProgressModal from "@/components/order/UploadProgressModal";
import PaperSizeAdvisory from "@/components/order/PaperSizeAdvisory";
import BleedAdvisory from "@/components/order/BleedAdvisory";
import OrientationAdvisory from "@/components/order/OrientationAdvisory";
import ImageSizeDialog, { type ImageSizeSelection } from "@/components/order/ImageSizeDialog";
import PosterImageEditor, { type PosterEditorResult } from "@/components/order/PosterImageEditor";
import PageCountWarningDialog from "@/components/order/PageCountWarningDialog";
import CoverPageLimitDialog from "@/components/order/CoverPageLimitDialog";
import FlyerPageChoiceDialog, { type FlyerPageChoiceItem } from "@/components/order/FlyerPageChoiceDialog";
import BrochurePageChoiceDialog, { type BrochurePageChoiceItem } from "@/components/order/BrochurePageChoiceDialog";
import { isImageFile } from "@/lib/imageToPage";
import { imageToPosterPdf } from "@/lib/imageToPage";
import { getPageCountRule, validateDocumentPages, isCoverPageLimited, COVER_MAX_PAGES } from "@/lib/pageCountRules";
import { trimDocumentToFirstPages } from "@/lib/trimPdfPages";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowRight, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { FONT_SIGN_OFF_VERSION, fontBlocker } from "../../../supabase/functions/order-engine/font-gate";
import { supabase } from "@/integrations/supabase/client";
import { resize, rotate, pollJob, cropRasterize, getAsset, getDerivedFiles, ensureFreshAsset, inspectAsset, normalizeOrientation, printReady, prepareForProduct } from "@/lib/documentCentreApi";
import { copyS3Object } from "@/lib/s3Storage";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useAuth } from "@/hooks/useAuth";
import { invalidateUserOrderCaches } from "@/lib/queryInvalidation";
import { uploadToS3, getDownloadUrls } from "@/lib/s3Storage";
import { getPdfBlob } from "@/lib/pdfBlobCache";

import { toStorageKey, pickBestPerPage, clearSignedUrlCache } from "@/lib/thumbnailUtils";
import type { PaperSize, NearIsoMatch } from "@/lib/paperSizes";
import { isLandscape, ISO_SIZES, matchIsoSize, matchKnownSize, matchesAnySize, sizesMatch, resolveAllowedSizesFromSlugs } from "@/lib/paperSizes";
import { useResolvedProductOptions } from "@/hooks/useBranchProductOptionOverrides";
import { useResolvedAllowedSizeLabels, useResolvedAllowedCustomSizes } from "@/hooks/useResolvedCatalogOptions";
import { isStructuredValues, type StructuredOptionValue } from "@/lib/productOptionTypes";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, X as XIcon } from "lucide-react";
import {
  requiredOrientationFor,
  orientationOf,
  violatesOrientationPolicy,
  advisoryModeFor,
} from "@/lib/orders/orientationPolicy";

export default function OrderFiles() {
  const { id: orderId, familyId: routeFamilyId } = useParams<{ id: string; familyId: string }>();
  const { slug, tenantPath } = useTenantSlug();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const fromDocId = searchParams.get("fromDoc");
  const createOrder = useCreateOrder();
  const { tenantId: activeTenantId } = useTenantContext();
  const { activeBranch } = useBranch();
  const { user } = useAuth();
  const qc = useQueryClient();

  // Track whether we're in "new order" mode (no order created yet)
  const isNewMode = !orderId && !!routeFamilyId;
  const [createdOrderId, setCreatedOrderId] = useState<string | null>(null);
  const effectiveOrderId = orderId ?? createdOrderId ?? undefined;
  const [copyError, setCopyError] = useState<string | null>(null);

  const {
    order,
    orderItem,
    documents,
    sections,
    loading,
    refetchDocuments,
    refetchSections,
  } = useOrderData(effectiveOrderId);

  // Fetch product family slug for orientation checks (also feeds the upload
  // hook so it can run orientation normalisation on bound/ring-binder/etc.)
  const productFamilyId = orderItem?.product_family_id ?? routeFamilyId ?? null;
  const { data: productFamily } = useQuery({
    queryKey: ["product_family", productFamilyId],
    queryFn: async () => {
      if (!productFamilyId) return null;
      const { data, error } = await supabase
        .from("product_families")
        .select("name, slug, kind, color_output, cmyk_profile, render_intent, printing_rules")
        .eq("id", productFamilyId)
        .single();
      if (error) throw error;
      return data as { name: string; slug: string; kind: string; color_output: string; cmyk_profile: string; render_intent: string; printing_rules: { min_pages?: number; max_pages?: number; binding_method?: string } };
    },
    enabled: !!productFamilyId,
  });

  const savedBinding = (orderItem?.spec as unknown as { selected_options?: { Binding?: string }; perfect_bound_cover?: unknown })?.selected_options?.Binding;
  const isPerfectBound = isPerfectBoundFamily(productFamily, /perfect/i.test(savedBinding ?? "") ? "perfect" : null);

  // Specialised-builder redirect: canvas_wrap and photo_print orders must
  // never render in the generic sectioned uploader. If a customer lands on
  // /orders/:id/files for one of those, bounce them to the dedicated builder.
  useEffect(() => {
    if (!productFamily?.kind) return;
    const kind = productFamily.kind;
    if (kind !== "canvas_wrap" && kind !== "photo_print") return;
    const builder = kind === "canvas_wrap" ? "canvas-prints" : "photo-prints";
    if (effectiveOrderId) {
      navigate(tenantPath(`orders/${effectiveOrderId}/${builder}`), { replace: true });
    } else if (isNewMode) {
      navigate(tenantPath(`orders/new/${builder}`), { replace: true });
    }
  }, [effectiveOrderId, isNewMode, productFamily?.kind, navigate, tenantPath]);

  // Branch-resolved product options → restrict the size advisory to sizes
  // this branch actually sells for the current product family.
  //
  // Source of truth: the new master catalogue + branch overrides resolver
  // (`resolve_product_options`). We fall back to the legacy
  // `product_options.values` shape only when the family has not yet been
  // linked to the master catalogue.
  const { labels: catalogAllowedSizeLabels } = useResolvedAllowedSizeLabels(
    productFamilyId,
    activeBranch?.id ?? null,
  );
  const { sizes: allowedCustomSizes, isLoading: customSizesLoading } = useResolvedAllowedCustomSizes(
    productFamilyId,
    activeBranch?.id ?? null,
  );
  const { data: resolvedOptions } = useResolvedProductOptions(
    productFamilyId,
    activeBranch?.id ?? null,
  );
  const allowedSizeNames = useMemo<string[] | null>(() => {
    if (catalogAllowedSizeLabels && catalogAllowedSizeLabels.length > 0) {
      return catalogAllowedSizeLabels;
    }
    const opts = resolvedOptions ?? [];
    if (opts.length === 0) return null;
    const sizeOpt = opts.find((o) => {
      const name = (o.name ?? "").toLowerCase();
      return name.includes("size") && isStructuredValues(o.values);
    });
    if (!sizeOpt || !isStructuredValues(sizeOpt.values)) return null;
    const activeSlugs = (sizeOpt.values as StructuredOptionValue[])
      .filter((v) => v.is_active !== false)
      .map((v) => v.slug);
    const sizes = resolveAllowedSizesFromSlugs(activeSlugs);
    return sizes.length > 0 ? sizes.map((s) => s.name) : null;
  }, [catalogAllowedSizeLabels, resolvedOptions]);

  // Merged list of product-family-allowed sizes for the "Choose Output Size"
  // dialog: ISO/non-ISO names resolved from the catalogue plus catalogue-
  // defined custom sizes (real mm). When the family has none configured we
  // return undefined so the dialog falls back to the default ISO A-series.
  const dialogAllowedSizes = useMemo<PaperSize[] | undefined>(() => {
    const out: PaperSize[] = [];
    const seen = new Set<string>();
    const push = (s: PaperSize) => {
      if (seen.has(s.name)) return;
      seen.add(s.name);
      out.push(s);
    };
    if (allowedSizeNames && allowedSizeNames.length > 0) {
      for (const name of allowedSizeNames) {
        const iso = ISO_SIZES.find((s) => s.name === name);
        if (iso) push(iso);
      }
    }
    for (const s of allowedCustomSizes ?? []) push(s);
    return out.length > 0 ? out : undefined;
  }, [allowedSizeNames, allowedCustomSizes]);

  // Session size-lock (declared early so it can be passed into useDocumentUpload).
  type SessionSizeLock = {
    size: PaperSize;
    source: "user_chose" | "first_iso_upload";
    /** Original action so we can replay it for queued non-ISO docs */
    action: "keep" | "scale";
  };
  const [sessionSizeLock, setSessionSizeLock] = useState<SessionSizeLock | null>(null);

  const { uploads, uploadFiles, reprocessDocument, clearUploads, renderWithProgress, finalizeOrientationAndPrintReady, beginManualProgress, updateManualProgress } =
    useDocumentUpload(
      orderItem?.id,
      productFamily?.slug ?? null,
      productFamily ?? null,
      sessionSizeLock?.size ?? null,
      allowedCustomSizes,
    );
  const addSection = useAddSection();
  const updateSection = useUpdateSection();
  const deleteSection = useDeleteSection();

  // Self-heal stuck documents: if a previous upload session ended (modal
  // closed, page reloaded, etc.) before the document row was flipped to
  // 'ready', reconcile against backend state. Only patches docs where the
  // backend already has every page rendered AND the doc is not awaiting
  // user review. No-ops otherwise.
  const reconcileAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!documents || documents.length === 0) return;
    const stuck = documents.filter((d) => {
      if (d.document_status !== "processing") return false;
      if (!d.backend_asset_id) return false;
      const pf = (d.preflight_data as Record<string, unknown> | null) ?? {};
      if (pf.awaiting_review === true) return false;
      const key = `${d.id}:${d.backend_asset_id}`;
      if (reconcileAttemptedRef.current.has(key)) return false;
      return true;
    });
    if (stuck.length === 0) return;
    let cancelled = false;
    (async () => {
      let healedAny = false;
      for (const d of stuck) {
        const key = `${d.id}:${d.backend_asset_id}`;
        reconcileAttemptedRef.current.add(key);
        const healed = await reconcileStuckDocument({
          id: d.id,
          document_status: d.document_status,
          backend_asset_id: d.backend_asset_id,
          preflight_data: d.preflight_data,
          thumbnail_urls: d.thumbnail_urls,
        });
        if (healed) healedAny = true;
        if (cancelled) return;
      }
      if (healedAny) {
        await refetchDocuments?.();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [documents, refetchDocuments]);


  // Helper: ensure an order exists before uploading, returns the orderItemId
  // When skipNavigate is true the caller is responsible for navigating after
  // its own async work completes (used by the fromDoc clone flow).
  const ensureOrder = useCallback(async (opts?: { skipNavigate?: boolean }): Promise<string> => {
    // Already have an order
    if (orderItem?.id) return orderItem.id;

    if (!routeFamilyId) throw new Error("No product family selected");

    const order = await createOrder.mutateAsync({
      productFamilyId: routeFamilyId,
      branchId: activeBranch?.id ?? null,
    });
    setCreatedOrderId(order.id);

    // Fetch the order item that was just created
    const { data: newItem, error } = await supabase
      .from("order_items")
      .select("id")
      .eq("order_id", order.id)
      .limit(1)
      .single();
    if (error || !newItem) throw new Error("Failed to create order item");

    // Replace URL so browser shows the real order ID (no history push — use replace)
    if (!opts?.skipNavigate) {
      navigate(tenantPath(`orders/${order.id}/files`), { replace: true });
    }

    return newItem.id;
  }, [orderItem?.id, routeFamilyId, createOrder, slug, navigate]);

  // Auto-create order and copy a single document when arriving from "Recently Uploaded Files"
  // IMPORTANT: validate the source doc + its tenant BEFORE creating an order, so a
  // missing/cross-tenant file doesn't leave an orphan empty draft behind.
  const copyTriggeredRef = useRef(false);
  useEffect(() => {
    if (!fromDocId || !isNewMode || copyTriggeredRef.current) return;
    if (!activeTenantId) return; // wait for tenant context
    copyTriggeredRef.current = true;

    (async () => {
      try {
        // 1) Fetch source doc + parent order's tenant_id, BEFORE any mutations.
        const { data: sourceDoc, error: srcErr } = await supabase
          .from("documents")
          .select("*, order_items!inner(orders!inner(tenant_id))")
          .eq("id", fromDocId)
          .maybeSingle();

        if (srcErr || !sourceDoc) {
          setCopyError("That file is no longer available — please upload again.");
          toast.error("Source file not found", {
            description: "It may have been removed. Please upload again.",
          });
          // Refresh dashboard caches so the stale tile disappears
          invalidateUserOrderCaches(qc);
          return;
        }

        const sourceTenantId =
          (sourceDoc as any).order_items?.orders?.tenant_id ?? null;
        if (sourceTenantId && sourceTenantId !== activeTenantId) {
          setCopyError("That file belongs to a different store and can't be reused here.");
          toast.error("File not available in this store");
          return;
        }

        // 2) Source is valid — now create the order + item (WITHOUT navigating yet).
        const newItemId = await ensureOrder({ skipNavigate: true });

        // 3) Physically copy the S3 object to a new key keyed by the new order_item_id.
        const sourcePath: string = sourceDoc.file_path;
        const ext = sourcePath.includes(".") ? sourcePath.slice(sourcePath.lastIndexOf(".")) : "";
        const destPath = `order-items/${newItemId}/${crypto.randomUUID()}${ext}`;
        try {
          await copyS3Object(sourcePath, destPath);
        } catch (copyErr: any) {
          toast.error("Failed to copy file", { description: copyErr.message });
          setCopyError("Could not copy the source file. Please upload again.");
          return;
        }

        // 4) Insert the cloned document row pointing at the NEW path.
        const { error: insErr } = await supabase.from("documents").insert({
          order_item_id: newItemId,
          file_name: sourceDoc.file_name,
          file_path: destPath,
          file_size: sourceDoc.file_size,
          mime_type: sourceDoc.mime_type,
          page_count: sourceDoc.page_count,
          page_width_mm: sourceDoc.page_width_mm,
          page_height_mm: sourceDoc.page_height_mm,
          document_status: sourceDoc.document_status,
          preflight_data: sourceDoc.preflight_data,
          thumbnail_urls: sourceDoc.thumbnail_urls,
          backend_asset_id: sourceDoc.backend_asset_id,
          sort_order: sourceDoc.sort_order,
        });
        if (insErr) throw insErr;

        // 5) Invalidate caches so the file list and dashboard update.
        qc.invalidateQueries({ queryKey: ["documents", newItemId] });
        refetchDocuments();
        invalidateUserOrderCaches(qc);

        // 6) NOW navigate to the canonical order URL (clone is complete).
        const newOrderId = createdOrderId ?? orderId;
        if (newOrderId) {
          navigate(tenantPath(`orders/${newOrderId}/files`), { replace: true });
        }

        toast.success(`Copied "${sourceDoc.file_name}" into new order`);
      } catch (err: any) {
        toast.error("Failed to copy file", { description: err.message });
        setCopyError(err.message ?? "Unknown error");
      }
    })();
  }, [fromDocId, isNewMode, ensureOrder, refetchDocuments, activeTenantId, qc, createdOrderId, orderId, navigate, slug]);


  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [imageSizeDialogOpen, setImageSizeDialogOpen] = useState(false);
  const [pendingImageFile, setPendingImageFile] = useState<File | null>(null);
  const pendingFilesRef = useRef<File[]>([]);
  // Poster image editor (crop / scale flow for image uploads on poster orders).
  const [posterEditorOpen, setPosterEditorOpen] = useState(false);
  const [pendingPosterFile, setPendingPosterFile] = useState<File | null>(null);
  const [posterEditorInitialState, setPosterEditorInitialState] = useState<
    import("@/components/order/PosterImageEditor").PosterEditorInitialState | undefined
  >(undefined);
  const [posterEditorTitle, setPosterEditorTitle] = useState<string | undefined>(undefined);
  const pendingPosterQueueRef = useRef<File[]>([]);
  const pendingPosterPassthroughRef = useRef<File[]>([]);
  const resolvedDocIds = useRef<Set<string>>(new Set());
  const [advisoryDoc, setAdvisoryDoc] = useState<{
    id: string;
    fileName: string;
    detectedSize: string;
    widthMm: number;
    heightMm: number;
    backendAssetId: string | null;
    /** When set, the dialog renders the "follow-the-lock" variant. */
    lockedSize?: PaperSize | null;
  } | null>(null);

  // (SessionSizeLock state declared above so it can be passed into useDocumentUpload.)
  // Tracks docs we've already auto-resolved against the lock so the effect
  // doesn't re-fire while DB updates are in flight.
  const autoAppliedDocIds = useRef<Set<string>>(new Set());
  // Tracks resolved-but-not-rendered docs that we're finishing in the
  // background, so a refetch cannot start duplicate render jobs.
  const finalizingResolvedDocIds = useRef<Set<string>>(new Set());
  // Tracks docs whose ISO size has been recorded (or used to set the lock)
  // so the ISO-detection effect runs once per doc.
  const isoCheckedDocIds = useRef<Set<string>>(new Set());


  // Orientation advisory state.
  // - "to-landscape": presentations product, file is portrait → offer to rotate to landscape.
  // - "to-portrait":  bound documents product, file is landscape → offer to rotate to portrait.
  const [orientationDoc, setOrientationDoc] = useState<{
    id: string;
    fileName: string;
    widthMm: number;
    heightMm: number;
    backendAssetId: string | null;
    mode: "to-landscape" | "to-portrait";
  } | null>(null);
  const [isRotating, setIsRotating] = useState(false);

  // Bleed advisory state
  const [bleedDoc, setBleedDoc] = useState<{
    id: string;
    fileName: string;
    widthMm: number;
    heightMm: number;
    backendAssetId: string | null;
    nearMatch: NearIsoMatch;
  } | null>(null);
  const [isApplyingBleed, setIsApplyingBleed] = useState(false);

  // Page-count rule advisory (flyers / brochures / business cards)
  const [pageCountWarning, setPageCountWarning] = useState<{
    items: import("@/components/order/PageCountWarningDialog").PageCountWarningItem[];
  } | null>(null);
  const [pageCountBusy, setPageCountBusy] = useState(false);
  // Doc IDs the user has explicitly chosen to "keep anyway" — don't re-warn.
  const dismissedPageCountDocIds = useRef<Set<string>>(new Set());

  // Flyer multi-page choice dialog state
  const [flyerChoiceItem, setFlyerChoiceItem] = useState<FlyerPageChoiceItem | null>(null);
  const [flyerChoiceBusy, setFlyerChoiceBusy] = useState(false);
  const dismissedFlyerDocIds = useRef<Set<string>>(new Set());

  // Brochure multi-page choice dialog state
  const [brochureChoiceItem, setBrochureChoiceItem] = useState<BrochurePageChoiceItem | null>(null);
  const [brochureChoiceBusy, setBrochureChoiceBusy] = useState(false);
  const dismissedBrochureDocIds = useRef<Set<string>>(new Set());

  // Cover page-limit prompt (bound-style products: max 2 pages per cover)
  const [coverLimitPrompt, setCoverLimitPrompt] = useState<{
    type: "front_cover" | "back_cover";
    docId: string;
    pageCount: number;
    fileName: string;
  } | null>(null);
  const [coverLimitBusy, setCoverLimitBusy] = useState(false);


  // Check for near-ISO bleed documents after upload completes
  useEffect(() => {
    if (uploadModalOpen || advisoryDoc || bleedDoc || orientationDoc) return;
    const nearIsoDoc = documents.find((d) => {
      if (resolvedDocIds.current.has(d.id)) return false;
      const preflight = d.preflight_data as Record<string, any> | null;
      return preflight?.near_iso_match && !preflight?.bleed_resolved;
    });
    if (nearIsoDoc) {
      const preflight = nearIsoDoc.preflight_data as Record<string, any>;
      const matchedSize = ISO_SIZES.find((s) => s.name === preflight.near_iso_match);
      if (matchedSize) {
        setBleedDoc({
          id: nearIsoDoc.id,
          fileName: nearIsoDoc.file_name,
          widthMm: Number(nearIsoDoc.page_width_mm),
          heightMm: Number(nearIsoDoc.page_height_mm),
          backendAssetId: nearIsoDoc.backend_asset_id,
          nearMatch: {
            matchedSize,
            bleedW: preflight.estimated_bleed_w,
            bleedH: preflight.estimated_bleed_h,
            landscape: !!preflight.near_iso_landscape,
          },
        });
      }
    }
  }, [documents, uploadModalOpen, advisoryDoc, bleedDoc, orientationDoc]);

  // Page-count rule check (flyers / brochures / business cards).
  // Fires after preflight has set page_count and other advisories are clear.
  useEffect(() => {
    if (uploadModalOpen || advisoryDoc || bleedDoc || orientationDoc) return;
    if (pageCountWarning) return;
    const familySlug = productFamily?.slug;
    const rule = getPageCountRule(familySlug);
    if (!rule) return;

    const items: import("@/components/order/PageCountWarningDialog").PageCountWarningItem[] = [];
    for (const d of documents) {
      if (dismissedPageCountDocIds.current.has(d.id)) continue;
      if (d.document_status !== "ready") continue; // wait for preflight to finish
      const violation = validateDocumentPages(
        { id: d.id, file_name: d.file_name, page_count: d.page_count },
        familySlug,
      );
      if (violation) {
        items.push({ docId: d.id, fileName: d.file_name, violation });
      }
    }
    if (items.length > 0) {
      setPageCountWarning({ items });
    }
  }, [documents, productFamily?.slug, uploadModalOpen, advisoryDoc, bleedDoc, orientationDoc, pageCountWarning]);

  // Flyer multi-page detection: show smart choice dialog for 3+ page flyer uploads
  useEffect(() => {
    if (uploadModalOpen || advisoryDoc || bleedDoc || orientationDoc || pageCountWarning || flyerChoiceItem) return;
    const fSlug = productFamily?.slug;
    if (fSlug !== "flyers") return;

    const multiPageDoc = documents.find((d) => {
      if (dismissedFlyerDocIds.current.has(d.id)) return false;
      if (d.document_status !== "ready") return false;
      return (d.page_count ?? 0) >= 3;
    });
    if (multiPageDoc) {
      setFlyerChoiceItem({
        docId: multiPageDoc.id,
        fileName: multiPageDoc.file_name,
        pageCount: multiPageDoc.page_count ?? 0,
      });
    }
  }, [documents, productFamily?.slug, uploadModalOpen, advisoryDoc, bleedDoc, orientationDoc, pageCountWarning, flyerChoiceItem]);

  // Brochure multi-page detection: prompt for flat-sheet brochures with 3+ pages
  // (skip 4 and 6 — those are panel layouts handled by handleAutoAssignPanels).
  useEffect(() => {
    if (uploadModalOpen || advisoryDoc || bleedDoc || orientationDoc || pageCountWarning || brochureChoiceItem) return;
    const fSlug = productFamily?.slug;
    if (fSlug !== "brochures" && fSlug !== "folded-leaflets" && fSlug !== "leaflets") return;

    const multiPageDoc = documents.find((d) => {
      if (dismissedBrochureDocIds.current.has(d.id)) return false;
      if (d.document_status !== "ready") return false;
      const pc = d.page_count ?? 0;
      if (pc < 3) return false;
      // Let the panel auto-assign handle exact bi-fold/tri-fold layouts.
      if (pc === 4 || pc === 6) return false;
      return true;
    });
    if (multiPageDoc) {
      setBrochureChoiceItem({
        docId: multiPageDoc.id,
        fileName: multiPageDoc.file_name,
        pageCount: multiPageDoc.page_count ?? 0,
      });
    }
  }, [documents, productFamily?.slug, uploadModalOpen, advisoryDoc, bleedDoc, orientationDoc, pageCountWarning, brochureChoiceItem]);

  // Check for orientation mismatches via the shared policy module — single
  // source of truth for which products require which orientation.
  useEffect(() => {
    if (uploadModalOpen || advisoryDoc || orientationDoc || bleedDoc) return;
    const familySlug = productFamily?.slug;
    const required = requiredOrientationFor(familySlug);
    if (!required) return;
    const mode = advisoryModeFor(required);

    const mismatchDoc = documents.find((d) => {
      const preflight = d.preflight_data as Record<string, any> | null;
      if (preflight?.orientation_resolved) return false;

      // Preferred: persisted flag from Phase A — fires before thumbnails render.
      if (preflight?.orientation_mismatch === mode) return true;

      // Fallback: dimension-based detection. Only when the row has no
      // orientation signal either way (so we don't re-open the dialog while
      // a rotation is in flight).
      if (preflight && (preflight.orientation_resolved || preflight.orientation_mismatch !== undefined)) {
        return false;
      }
      return violatesOrientationPolicy(familySlug, d.page_width_mm, d.page_height_mm);
    });
    if (mismatchDoc) {
      setOrientationDoc({
        id: mismatchDoc.id,
        fileName: mismatchDoc.file_name,
        widthMm: Number(mismatchDoc.page_width_mm),
        heightMm: Number(mismatchDoc.page_height_mm),
        backendAssetId: mismatchDoc.backend_asset_id,
        mode,
      });
    }
  }, [documents, uploadModalOpen, advisoryDoc, orientationDoc, bleedDoc, productFamily?.slug]);

  /** Helper: fetch the asset's MediaBox (used as the default render box) */
  const getMediaBox = useCallback(async (assetId: string): Promise<[number, number, number, number]> => {
    const asset = await getAsset(assetId);
    const boxes = asset.boxes as Record<string, number[]> | null;
    const mb = boxes?.MediaBox ?? [0, 0, asset.width_pt ?? 595, asset.height_pt ?? 842];
    return [mb[0], mb[1], mb[2], mb[3]];
  }, []);

  type SizeDocPayload = {
    id: string;
    fileName: string;
    widthMm: number;
    heightMm: number;
    backendAssetId: string | null;
  };

  /** Core: keep the doc at its original size and finalise it. */
  const applyKeepOriginal = useCallback(async (
    doc: SizeDocPayload,
    opts?: { silent?: boolean; lockedSize?: PaperSize | null },
  ) => {
    const existing = documents.find((d) => d.id === doc.id);
    const preflight = (existing?.preflight_data as Record<string, any>) ?? {};

    if (doc.backendAssetId) {
      try {
        // ── Immediate UI feedback ──────────────────────────────────
        // Open the upload-progress modal and push a synthetic row right
        // away — finalize+render can take 30–60s on bleed PDFs and the
        // user otherwise sees nothing after clicking.
        setUploadModalOpen(true);
        beginManualProgress(doc.fileName, "Preparing your file…", 10);

        let workingAssetId = doc.backendAssetId;
        if (existing?.file_path) {
          updateManualProgress(doc.fileName, "Checking source file…", 18);
          const fresh = await ensureFreshAsset({
            assetId: doc.backendAssetId,
            sourceStoragePath: existing.file_path,
            originalFilename: existing.file_name ?? doc.fileName,
            mediaType: existing.mime_type ?? "application/pdf",
          });
          if (fresh.recreated) {
            workingAssetId = fresh.assetId;
            await supabase
              .from("documents")
              .update({ backend_asset_id: workingAssetId })
              .eq("id", doc.id);
          }
        }

        updateManualProgress(doc.fileName, "Finalising for print (this can take up to a minute)…", 30);

        // Always run finalization — even if print_ready_done was set earlier,
        // the server idempotently skips when already converted. Unconditional
        // ensures orientation normalization runs after any advisory resolution.
        await finalizeOrientationAndPrintReady(doc.id, workingAssetId, doc.fileName);
        // Persist boxes so the preview can resolve TrimBox for CSS cropping
        try {
          const asset = await getAsset(workingAssetId);
          const assetBoxes = asset.boxes as Record<string, number[]> | null;
          if (assetBoxes) {
            const { data: preDoc } = await supabase
              .from("documents")
              .select("preflight_data")
              .eq("id", doc.id)
              .maybeSingle();
            const pre = (preDoc?.preflight_data as Record<string, any>) ?? {};
            const trimBox = assetBoxes.TrimBox;
            await supabase
              .from("documents")
              .update({
                preflight_data: {
                  ...pre,
                  boxes: assetBoxes,
                  ...(trimBox && trimBox.length === 4 ? { trim_box_pt: trimBox } : {}),
                },
              })
              .eq("id", doc.id);
          }
        } catch {
          // Non-critical — preview will still work, just without trim cropping
        }
        await renderWithProgress(
          doc.id,
          workingAssetId,
          null,
          doc.fileName,
          "Rendering pages…",
        );
      } catch (err: any) {
        toast.error("Render failed", { description: err.message });
      }
    }

    // Re-read preflight AFTER rendering so we preserve processed_file_path
    // that renderDocumentThumbnails just wrote (instead of overwriting it
    // with the stale pre-render snapshot).
    const { data: freshDoc } = await supabase
      .from("documents")
      .select("preflight_data")
      .eq("id", doc.id)
      .maybeSingle();
    const freshPreflight = (freshDoc?.preflight_data as Record<string, any>) ?? {};
    const matchedOriginal = matchKnownSize(doc.widthMm, doc.heightMm) ?? matchesAnySize(doc.widthMm, doc.heightMm, allowedCustomSizes);
    await supabase
      .from("documents")
      .update({
        preflight_data: {
          ...freshPreflight,
          awaiting_review: false,
          size_resolved: true,
          size_action: "keep",
          locked_size_mismatch: false,
          ...(matchedOriginal ? { detected_size: matchedOriginal.name } : {}),
        },
      })
      .eq("id", doc.id);
    resolvedDocIds.current.add(doc.id);
    refetchDocuments();

    if (opts?.silent) {
      if (opts.lockedSize) toast.info(`Kept ${opts.lockedSize.name} size to match other files`);
    } else {
      toast.success("Keeping original size");
    }
  }, [documents, refetchDocuments, renderWithProgress, finalizeOrientationAndPrintReady, beginManualProgress, updateManualProgress, allowedCustomSizes]);

  // Self-heal rows that were already reclassified as a valid size but never
  // reached thumbnail rendering. This covers the broken intermediate state:
  // processing + size_resolved + awaiting_review=false + no thumbnails.
  useEffect(() => {
    if (uploadModalOpen || advisoryDoc || bleedDoc || orientationDoc) return;
    const doc = documents.find((d) => {
      if (d.document_status !== "processing") return false;
      if (!d.backend_asset_id) return false;
      if (finalizingResolvedDocIds.current.has(d.id)) return false;
      if (Array.isArray(d.thumbnail_urls) && d.thumbnail_urls.length > 0) return false;
      const preflight = (d.preflight_data as Record<string, any> | null) ?? {};
      if (preflight.awaiting_review === true) return false;
      return preflight.size_resolved === true;
    });
    if (!doc) return;
    const w = Number(doc.page_width_mm);
    const h = Number(doc.page_height_mm);
    if (!(w > 0 && h > 0)) return;
    const matched = matchKnownSize(w, h) ?? matchesAnySize(w, h, allowedCustomSizes) ?? {
      name: `${Math.round(w)}×${Math.round(h)}mm`,
      widthMm: w,
      heightMm: h,
    };
    finalizingResolvedDocIds.current.add(doc.id);
    void applyKeepOriginal(
      {
        id: doc.id,
        fileName: doc.file_name,
        widthMm: w,
        heightMm: h,
        backendAssetId: doc.backend_asset_id,
      },
      { silent: true, lockedSize: matched },
    ).finally(() => {
      finalizingResolvedDocIds.current.delete(doc.id);
    });
  }, [documents, uploadModalOpen, advisoryDoc, bleedDoc, orientationDoc, allowedCustomSizes, applyKeepOriginal]);

  /** Core: scale the doc to a target paper size and finalise it.
   *
   * Uses the single-shot `prepareForProduct` server endpoint that performs
   * CMYK → orientation → resize in one atomic pipeline. No more multi-job
   * sequencing where Ghostscript can undo pypdf-based page rotations.
   */
  const applyScaleTo = useCallback(async (
    doc: SizeDocPayload,
    target: PaperSize,
    opts?: { silent?: boolean },
  ) => {
    if (!doc.backendAssetId) {
      toast.error("Cannot scale — document has no backend asset");
      return;
    }
    resolvedDocIds.current.add(doc.id);

    try {
      // ── Immediate UI feedback ──────────────────────────────────
      // Open the modal and push a synthetic progress row BEFORE any
      // server work. The prepareForProduct pipeline (CMYK → orient →
      // resize) can take 30–60s on a heavy bleed PDF and the user
      // otherwise sees nothing after clicking "Scale to A4".
      setUploadModalOpen(true);
      beginManualProgress(
        doc.fileName,
        opts?.silent
          ? `Auto-scaling to ${target.name} to match your other files…`
          : `Scaling to ${target.name} — preparing file…`,
        10,
      );

      if (!opts?.silent) toast.info(`Scaling to ${target.name}…`);
      const requiredOrientation = requiredOrientationFor(productFamily?.slug);
      const landscape = isLandscape(doc.widthMm, doc.heightMm);
      const targetW = requiredOrientation === "portrait"
        ? Math.min(target.widthMm, target.heightMm)
        : requiredOrientation === "landscape"
          ? Math.max(target.widthMm, target.heightMm)
          : landscape ? target.heightMm : target.widthMm;
      const targetH = requiredOrientation === "portrait"
        ? Math.max(target.widthMm, target.heightMm)
        : requiredOrientation === "landscape"
          ? Math.min(target.widthMm, target.heightMm)
          : landscape ? target.widthMm : target.heightMm;

      let workingAssetId = doc.backendAssetId;
      const docForRecovery = documents.find((d) => d.id === doc.id);
      if (docForRecovery?.file_path) {
        updateManualProgress(doc.fileName, "Checking source file…", 18);
        const fresh = await ensureFreshAsset({
          assetId: doc.backendAssetId,
          sourceStoragePath: docForRecovery.file_path,
          originalFilename: docForRecovery.file_name ?? doc.fileName,
          mediaType: docForRecovery.mime_type ?? "application/pdf",
        });
        if (fresh.recreated) {
          workingAssetId = fresh.assetId;
          await supabase
            .from("documents")
            .update({ backend_asset_id: workingAssetId })
            .eq("id", doc.id);
        }
      }

      // Detect whether the source PDF carries bleed/crop marks — if so,
      // ask the server to preserve TrimBox geometry during the resize so
      // the trim area scales to the target (instead of the full media
      // box, which would shrink/stretch the bleed and leave the original
      // crop marks inside the visible canvas).
      const preflightForBleed = (docForRecovery?.preflight_data as Record<string, any>) ?? {};
      let respectTrimBox = !!(
        preflightForBleed.near_iso_match ||
        preflightForBleed.has_bleed ||
        preflightForBleed.trim_box_pt
      );
      // Fallback: inspect the live backend asset boxes — older docs may
      // not have `trim_box_pt` persisted in preflight_data yet.
      if (!respectTrimBox) {
        try {
          const liveAsset = await getAsset(workingAssetId);
          const liveBoxes = liveAsset.boxes as Record<string, number[]> | null;
          const trimBox = liveBoxes?.TrimBox;
          const mediaBox = liveBoxes?.MediaBox;
          if (
            trimBox && trimBox.length === 4 &&
            mediaBox && mediaBox.length === 4 &&
            (Math.abs(trimBox[0] - mediaBox[0]) > 0.5 ||
              Math.abs(trimBox[1] - mediaBox[1]) > 0.5 ||
              Math.abs(trimBox[2] - mediaBox[2]) > 0.5 ||
              Math.abs(trimBox[3] - mediaBox[3]) > 0.5)
          ) {
            respectTrimBox = true;
          }
        } catch (probeErr) {
          console.warn("[scale] asset box probe failed (non-fatal):", probeErr);
        }
      }

      // ── Single server call: CMYK → orient → resize ────────────────
      // The server performs all mutations in the correct deterministic
      // order. No more multi-job sequencing.
      const printPlan = (await import("@/lib/printIntent")).getPrintReadyPlan(productFamily ?? null);
      updateManualProgress(
        doc.fileName,
        `Scaling pages to ${target.name} on server (this can take up to a minute)…`,
        30,
      );
      const { job_id } = await prepareForProduct(workingAssetId, {
        dominantOrientation: requiredOrientation,
        targetWidthMm: targetW,
        targetHeightMm: targetH,
        fitMode: "fit",
        destProfile: printPlan?.destProfile ?? null,
        intent: printPlan?.intent,
        respectTrimBox,
      });

      // Trickle progress while we poll the long job. pollJob blocks until
      // completion; we run a parallel ticker that nudges the progress bar
      // from 30 → 75 % so the user has visible motion.
      let cancelTicker = false;
      (async () => {
        const start = Date.now();
        while (!cancelTicker) {
          await new Promise((r) => setTimeout(r, 2000));
          if (cancelTicker) break;
          const elapsed = (Date.now() - start) / 1000;
          // Asymptote toward 75 % over ~60s
          const pct = Math.min(75, 30 + Math.floor(elapsed * 0.75));
          updateManualProgress(doc.fileName, null, pct);
        }
      })();

      try {
        await pollJob(job_id);
      } finally {
        cancelTicker = true;
      }

      updateManualProgress(doc.fileName, "Rendering scaled pages…", 80);

      // Render previews from the final prepared PDF
      await renderWithProgress(
        doc.id,
        workingAssetId,
        null,
        doc.fileName,
        `Scaling to ${target.name} and rendering pages…`,
      );

      // Re-read preflight AFTER rendering so processed_file_path survives.
      const { data: freshDoc } = await supabase
        .from("documents")
        .select("preflight_data")
        .eq("id", doc.id)
        .maybeSingle();
      const freshPreflight = (freshDoc?.preflight_data as Record<string, any>) ?? {};
      // The page boxes saved at upload describe the file before scaling; drop the old trim with them.
      const { detected_size, trim_box_pt: _trimBeforeScaling, ...rest } = freshPreflight;

      // Persist the final processed file path
      const asset = await getAsset(workingAssetId);
      const processedPath = asset.normalized_storage_path ?? asset.source_storage_path;
      const scaledBoxes = (asset.boxes ?? null) as Record<string, number[]> | null;
      const scaledTrim = scaledBoxes?.TrimBox;
      const scaledMedia = scaledBoxes?.MediaBox;
      const scaledHasTrim = scaledTrim?.length === 4 && scaledMedia?.length === 4
        && scaledTrim.some((value, index) => Math.abs(value - scaledMedia[index]) > 0.5);

      await supabase
        .from("documents")
        .update({
          page_width_mm: targetW,
          page_height_mm: targetH,
          preflight_data: {
            ...rest,
            awaiting_review: false,
            size_resolved: true,
            size_action: `scaled_to_${target.name}`,
            locked_size_mismatch: false,
            original_width_mm: doc.widthMm,
            original_height_mm: doc.heightMm,
            effective_width_mm: targetW,
            effective_height_mm: targetH,
            print_ready_done: true,
            ...(scaledBoxes ? { boxes: scaledBoxes, width_pt: asset.width_pt, height_pt: asset.height_pt } : {}),
            ...(scaledHasTrim ? { trim_box_pt: scaledTrim } : {}),
            ...(processedPath ? { processed_file_path: processedPath } : {}),
          },
        })
        .eq("id", doc.id);

      refetchDocuments();
      if (opts?.silent) {
        toast.success(`Auto-scaled "${doc.fileName}" to ${target.name} to match other files`);
      } else {
        toast.success(`Scaled to ${target.name} successfully`);
      }
    } catch (err: any) {
      toast.error("Scaling failed", { description: err.message });
    }
  }, [documents, refetchDocuments, renderWithProgress, productFamily, beginManualProgress, updateManualProgress]);

  const handleKeepOriginal = useCallback(async () => {
    if (!advisoryDoc) return;
    const doc: SizeDocPayload = {
      id: advisoryDoc.id,
      fileName: advisoryDoc.fileName,
      widthMm: advisoryDoc.widthMm,
      heightMm: advisoryDoc.heightMm,
      backendAssetId: advisoryDoc.backendAssetId,
    };
    setAdvisoryDoc(null);

    // First-decision wins: if no lock yet, lock to the kept (original) size.
    // Use the matched known size if available so subsequent comparisons work
    // by name; otherwise synthesise a one-off PaperSize entry.
    if (!sessionSizeLock) {
      const matched = matchKnownSize(doc.widthMm, doc.heightMm);
      const lockedSize: PaperSize = matched ?? {
        name: `${Math.round(doc.widthMm)}×${Math.round(doc.heightMm)}mm`,
        widthMm: doc.widthMm,
        heightMm: doc.heightMm,
      };
      setSessionSizeLock({ size: lockedSize, source: "user_chose", action: "keep" });
    }

    await applyKeepOriginal(doc);
  }, [advisoryDoc, sessionSizeLock, applyKeepOriginal]);

  const handleScaleTo = useCallback(async (target: PaperSize) => {
    if (!advisoryDoc) return;
    const doc: SizeDocPayload = {
      id: advisoryDoc.id,
      fileName: advisoryDoc.fileName,
      widthMm: advisoryDoc.widthMm,
      heightMm: advisoryDoc.heightMm,
      backendAssetId: advisoryDoc.backendAssetId,
    };
    setAdvisoryDoc(null);

    // First-decision wins: lock the session to this target size unless the
    // user is explicitly overriding the existing lock by picking a different
    // size in the locked-variant modal.
    if (!sessionSizeLock) {
      setSessionSizeLock({ size: target, source: "user_chose", action: "scale" });
    } else if (sessionSizeLock.size.name !== target.name) {
      // User overrode the lock — replace it. The effects key off the new lock
      // for any future uploads.
      setSessionSizeLock({ size: target, source: "user_chose", action: "scale" });
    }

    await applyScaleTo(doc, target);
  }, [advisoryDoc, sessionSizeLock, applyScaleTo]);

  // ── Session size-lock effects ──────────────────────────────────
  // Non-ISO advisory: silent auto-apply when locked, prompt otherwise.
  useEffect(() => {
    if (uploadModalOpen) return;
    if (customSizesLoading) return;
    if (advisoryDoc) return;
    const nonIsoDoc = documents.find((d) => {
      if (resolvedDocIds.current.has(d.id)) return false;
      if (autoAppliedDocIds.current.has(d.id)) return false;
      const preflight = d.preflight_data as Record<string, any> | null;
      if (!(preflight?.detected_size && !preflight?.size_resolved)) return false;
      // Stale-classification guard: a doc may have been persisted as
      // "Custom size" before an ISO table update (e.g. DL added) or before
      // the product family had a custom size configured (e.g. Pull Up
      // Banner 850×2000mm). Re-check the current dimensions against ISO
      // sizes AND product-family custom sizes — if it matches, skip the
      // non-ISO branch so the ISO/custom-size effect below handles it.
      const w = Number(d.page_width_mm);
      const h = Number(d.page_height_mm);
      const matched = w > 0 && h > 0
        ? (matchIsoSize(w, h) ?? matchesAnySize(w, h, allowedCustomSizes))
        : null;
      if (matched) {
        // Stale non-ISO classification — the doc's dimensions now match an
        // ISO or product-family custom size (e.g. Pull Up Banner 850×2000mm
        // added to the catalogue after upload). Finish it through the normal
        // keep-original path so it cannot be left in processing with no
        // thumbnails.
        resolvedDocIds.current.add(d.id);
        if (!sessionSizeLock) {
          setSessionSizeLock({ size: matched, source: "first_iso_upload", action: "scale" });
        }
        void (async () => {
          await applyKeepOriginal(
            {
              id: d.id,
              fileName: d.file_name,
              widthMm: w,
              heightMm: h,
              backendAssetId: d.backend_asset_id,
            },
            { silent: true, lockedSize: matched },
          );
        })();
        return false;
      }
      return true;
    });
    if (!nonIsoDoc) return;
    const preflight = nonIsoDoc.preflight_data as Record<string, any>;
    const payload: SizeDocPayload = {
      id: nonIsoDoc.id,
      fileName: nonIsoDoc.file_name,
      widthMm: Number(nonIsoDoc.page_width_mm),
      heightMm: Number(nonIsoDoc.page_height_mm),
      backendAssetId: nonIsoDoc.backend_asset_id,
    };

    if (sessionSizeLock) {
      autoAppliedDocIds.current.add(nonIsoDoc.id);
      if (sessionSizeLock.action === "keep") {
        void applyKeepOriginal(payload, { silent: true, lockedSize: sessionSizeLock.size });
      } else {
        void applyScaleTo(payload, sessionSizeLock.size, { silent: true });
      }
      return;
    }

    setAdvisoryDoc({
      id: nonIsoDoc.id,
      fileName: nonIsoDoc.file_name,
      detectedSize: preflight.detected_size,
      widthMm: Number(nonIsoDoc.page_width_mm),
      heightMm: Number(nonIsoDoc.page_height_mm),
      backendAssetId: nonIsoDoc.backend_asset_id,
    });
  }, [documents, uploadModalOpen, customSizesLoading, advisoryDoc, sessionSizeLock, applyKeepOriginal, applyScaleTo, allowedCustomSizes]);

  // ISO uploads: set lock if none exists, otherwise prompt locked-variant
  // advisory if the doc's ISO size differs from the lock.
  useEffect(() => {
    if (uploadModalOpen) return;
    if (customSizesLoading) return;
    if (advisoryDoc || bleedDoc || orientationDoc) return;

    const candidate = documents.find((d) => {
      if (isoCheckedDocIds.current.has(d.id)) return false;
      if (resolvedDocIds.current.has(d.id)) return false;
      const preflight = d.preflight_data as Record<string, any> | null;
      const w = Number(d.page_width_mm);
      const h = Number(d.page_height_mm);
      if (!(w > 0 && h > 0)) return false;
      const currentMatch = matchIsoSize(w, h) ?? matchesAnySize(w, h, allowedCustomSizes);
      // If the doc's current dims match ISO or an allowed custom size,
      // let it through even when preflight still carries a stale
      // `detected_size` + unresolved flag (the non-ISO effect above
      // persists the fix asynchronously; this is a belt-and-braces guard).
      if (!currentMatch) {
        if (preflight?.detected_size && !preflight?.size_resolved) return false;
      }
      if (preflight?.near_iso_match && !preflight?.bleed_resolved) return false;
      // Allow docs flagged by the upload hook as locked-size-mismatch
      // through even though awaiting_review is true — that flag IS the
      // signal that the lock-mismatch dialog should open before render.
      if (preflight?.awaiting_review && !preflight?.locked_size_mismatch && !currentMatch) return false;
      return currentMatch !== null;
    });

    if (!candidate) return;
    const w = Number(candidate.page_width_mm);
    const h = Number(candidate.page_height_mm);
    const matched = matchIsoSize(w, h) ?? matchesAnySize(w, h, allowedCustomSizes)!;

    if (!sessionSizeLock) {
      isoCheckedDocIds.current.add(candidate.id);
      setSessionSizeLock({ size: matched, source: "first_iso_upload", action: "scale" });
      return;
    }

    if (sizesMatch(w, h, sessionSizeLock.size.widthMm, sessionSizeLock.size.heightMm)) {
      isoCheckedDocIds.current.add(candidate.id);
      return;
    }

    isoCheckedDocIds.current.add(candidate.id);
    setAdvisoryDoc({
      id: candidate.id,
      fileName: candidate.file_name,
      detectedSize: matched.name,
      widthMm: w,
      heightMm: h,
      backendAssetId: candidate.backend_asset_id,
      lockedSize: sessionSizeLock.size,
    });
  }, [documents, uploadModalOpen, customSizesLoading, advisoryDoc, bleedDoc, orientationDoc, sessionSizeLock, allowedCustomSizes]);

  // Orientation handlers — rotates 90° in the direction the advisory was opened for.
  const handleRotateOrientation = useCallback(async () => {
    if (!orientationDoc?.backendAssetId) {
      toast.error("Cannot rotate — document has no backend asset");
      setOrientationDoc(null);
      return;
    }
    const toPortrait = orientationDoc.mode === "to-portrait";
    const targetLabel = toPortrait ? "portrait" : "landscape";
    setIsRotating(true);
    try {
      // Use the explicit-target normalize-orientation pipeline. Unlike
      // `rotate(90)`, this guarantees the resulting PDF matches the requested
      // orientation: pages already in the right orientation are left alone,
      // and rotated pages are baked onto a swapped-dimension MediaBox so the
      // rasterizer can't disagree with the viewer.
      const target = toPortrait ? "portrait" : "landscape";
      toast.info(`Rotating to ${targetLabel}…`);

      const existing = documents.find((d) => d.id === orientationDoc.id);
      const oldPaths = Array.isArray(existing?.thumbnail_urls)
        ? (existing!.thumbnail_urls as string[]).filter(Boolean)
        : [];
      if (oldPaths.length) clearSignedUrlCache(oldPaths);

      const { job_id } = await normalizeOrientation(orientationDoc.backendAssetId, target);
      await pollJob(job_id);

      // Re-fetch authoritative dimensions from the asset. Prefer TrimBox →
      // CropBox → MediaBox so a PDF with bleed reports its FINISHED size,
      // not the oversized media canvas.
      const refreshed = await getAsset(orientationDoc.backendAssetId);
      const refBoxes = (refreshed.boxes ?? null) as Record<string, number[]> | null;
      const trimBox = refBoxes?.TrimBox;
      const cropBox = refBoxes?.CropBox;
      const mediaBox =
        refBoxes?.MediaBox ?? [0, 0, refreshed.width_pt ?? 0, refreshed.height_pt ?? 0];
      const reportingBox = (trimBox && trimBox.length === 4 ? trimBox
        : cropBox && cropBox.length === 4 ? cropBox
        : mediaBox) as number[];
      const widthPt = Math.abs(reportingBox[2] - reportingBox[0]);
      const heightPt = Math.abs(reportingBox[3] - reportingBox[1]);
      const widthMm = widthPt > 0 ? (widthPt * 25.4) / 72 : orientationDoc.heightMm;
      const heightMm = heightPt > 0 ? (heightPt * 25.4) / 72 : orientationDoc.widthMm;

      // VERIFY the result actually matches the target orientation.
      const resultOrientation = orientationOf(widthMm, heightMm);
      if (resultOrientation !== target) {
        throw new Error(
          `Rotation did not produce a ${target} document (got ${resultOrientation ?? "unknown"} ${Math.round(widthMm)}×${Math.round(heightMm)}mm). Please try again or use a different file.`,
        );
      }

      // Authoritative source of truth for previews is the rotated PDF on
      // the server. We DO NOT pass a client-derived render box — the
      // backend auto-derives the correct box (TrimBox → BleedBox →
      // MediaBox) from the rotated PDF it just promoted. Passing a
      // pre-rotation box from the document row was the cause of previews
      // rendering the full bleed/crop-mark canvas after rotation.
      const explicitTrim = !!(trimBox && trimBox.length === 4);
      const renderBoxForPreview: [number, number, number, number] | null = null;

      const preflight = (existing?.preflight_data as Record<string, any>) ?? {};
      const { orientation_mismatch: _om, ...preflightRest } = preflight;
      await supabase
        .from("documents")
        .update({
          page_width_mm: Math.round(widthMm * 10) / 10,
          page_height_mm: Math.round(heightMm * 10) / 10,
          thumbnail_urls: [],
          preflight_data: {
            ...preflightRest,
            awaiting_review: false,
            orientation_resolved: true,
            orientation_action: "rotated",
            effective_width_mm: widthMm,
            effective_height_mm: heightMm,
            // Persist the refreshed post-rotation boxes so the UI no
            // longer carries stale pre-rotation geometry.
            boxes: refBoxes ?? undefined,
            ...(explicitTrim ? { trim_box_pt: trimBox } : {}),
          },
        })
        .eq("id", orientationDoc.id);

      // Render the rotated document — backend auto-derives the render
      // box from the new PDF's own TrimBox.
      setUploadModalOpen(true);
      await renderWithProgress(
        orientationDoc.id,
        orientationDoc.backendAssetId,
        renderBoxForPreview,
        orientationDoc.fileName,
        `Rotating to ${targetLabel} and rendering pages…`,
      );

      // Re-read preflight AFTER rendering so processed_file_path survives.
      const { data: freshDoc2 } = await supabase
        .from("documents")
        .select("preflight_data")
        .eq("id", orientationDoc.id)
        .maybeSingle();
      const freshPreflight2 = (freshDoc2?.preflight_data as Record<string, any>) ?? {};
      const { orientation_mismatch: _om2, ...freshRest2 } = freshPreflight2;
      await supabase
        .from("documents")
        .update({
          preflight_data: {
            ...freshRest2,
            awaiting_review: false,
            orientation_resolved: true,
            orientation_action: "rotated",
            effective_width_mm: widthMm,
            effective_height_mm: heightMm,
            ...(explicitTrim ? { trim_box_pt: trimBox } : {}),
          },
        })
        .eq("id", orientationDoc.id);

      setOrientationDoc(null);
      refetchDocuments();
      toast.success(`Rotated to ${targetLabel}`);
    } catch (err: any) {
      toast.error("Rotation failed", { description: err.message });
    } finally {
      setIsRotating(false);
    }
  }, [orientationDoc, documents, refetchDocuments, renderWithProgress]);

  const handleSwitchProductFamily = useCallback(async () => {
    const toPortrait = orientationDoc?.mode === "to-portrait";
    const targetSlug = toPortrait ? "presentations" : "bound-documents";
    const targetLabel = toPortrait ? "Presentations" : "Bound Documents";
    setOrientationDoc(null);

    // If no order item exists yet, just route to the new family's start page.
    if (!orderItem?.id || !effectiveOrderId) {
      navigate(tenantPath("orders/new"));
      toast.info(`Please select ${targetLabel} for these files`);
      return;
    }

    try {
      // Resolve target family id by slug.
      const { data: targetFamily, error: famErr } = await supabase
        .from("product_families")
        .select("id, slug, name")
        .eq("slug", targetSlug)
        .maybeSingle();
      if (famErr || !targetFamily) throw famErr ?? new Error("Target product family not found");

      // Update the existing order item to the new family — reset spec to
      // defaults (options between families aren't compatible) but keep the
      // order, documents, and uploads attached as-is.
      const { error: itemErr } = await supabase
        .from("order_items")
        .update({
          product_family_id: targetFamily.id,
          spec: {
            page_count: 0,
            quantity: 1,
            is_color: true,
            is_duplex: true,
            selected_options: {},
          } as any,
        })
        .eq("id", orderItem.id);
      if (itemErr) throw itemErr;

      // Clear orientation_mismatch flags on documents for this item so the
      // new flow doesn't immediately re-prompt the customer.
      const { data: itemDocs } = await supabase
        .from("documents")
        .select("id, preflight_data")
        .eq("order_item_id", orderItem.id);
      if (itemDocs && itemDocs.length > 0) {
        await Promise.all(
          itemDocs.map((d: any) => {
            const pf = (d.preflight_data ?? {}) as Record<string, any>;
            const { orientation_mismatch: _om, ...rest } = pf;
            return supabase
              .from("documents")
              .update({
                preflight_data: {
                  ...rest,
                  awaiting_review: false,
                  orientation_resolved: true,
                  orientation_action: "switched_family",
                },
              })
              .eq("id", d.id);
          }),
        );
      }

      // Refresh caches and route to the same order under the new family.
      qc.invalidateQueries({ queryKey: ["order"] });
      qc.invalidateQueries({ queryKey: ["order_item"] });
      qc.invalidateQueries({ queryKey: ["documents"] });
      refetchDocuments();
      navigate(tenantPath(`orders/${effectiveOrderId}/files`));
      toast.success(`Switched to ${targetLabel} — your files are still here.`);
    } catch (err: any) {
      console.error("[switch product family] failed:", err);
      toast.error("Could not switch product", {
        description: err?.message ?? "Please start a new order in the target product.",
      });
      navigate(tenantPath("orders/new"));
    }
  }, [navigate, slug, orientationDoc, orderItem?.id, effectiveOrderId, tenantPath, qc, refetchDocuments]);

  /**
   * User dismissed the orientation advisory — keep the file as-is. We must
   * still trigger Phase B (thumbnail render), since it was deferred while
   * we waited for their decision. Mirrors the bleed/size "keep" branches.
   */
  const handleDismissOrientation = useCallback(async () => {
    if (!orientationDoc) return;
    const doc = orientationDoc;
    setOrientationDoc(null);

    const existing = documents.find((d) => d.id === doc.id);
    const preflight = (existing?.preflight_data as Record<string, any>) ?? {};
    const { orientation_mismatch: _om, ...preflightRest } = preflight;
    const needsRender = !Array.isArray(existing?.thumbnail_urls) || (existing?.thumbnail_urls as unknown[]).length === 0;

    try {
      if (needsRender && doc.backendAssetId) {
        setUploadModalOpen(true);
        await renderWithProgress(
          doc.id,
          doc.backendAssetId,
          null,
          doc.fileName,
          "Rendering pages…",
        );
      }
      // Re-read preflight AFTER rendering so processed_file_path survives.
      const { data: freshDoc } = await supabase
        .from("documents")
        .select("preflight_data")
        .eq("id", doc.id)
        .maybeSingle();
      const freshPreflight = (freshDoc?.preflight_data as Record<string, any>) ?? {};
      const { orientation_mismatch: _omFresh, ...freshRest } = freshPreflight;
      await supabase
        .from("documents")
        .update({
          preflight_data: { ...freshRest, awaiting_review: false, orientation_resolved: true, orientation_action: "kept" },
        })
        .eq("id", doc.id);
      refetchDocuments();
    } catch (err: any) {
      toast.error("Render failed", { description: err.message });
    }
  }, [orientationDoc, documents, renderWithProgress, refetchDocuments]);

  // Bleed advisory handler
  const handleBleedConfirm = useCallback(async (choice: "match" | "custom" | "keep", customBleedMm?: number) => {
    if (!bleedDoc) return;

    if (choice === "keep") {
      // Render full document, no global crop box.
      if (bleedDoc.backendAssetId) {
        try {
          setUploadModalOpen(true);
          await renderWithProgress(
            bleedDoc.id,
            bleedDoc.backendAssetId,
            null,
            bleedDoc.fileName,
            "Rendering pages…",
          );
        } catch (err: any) {
          toast.error("Render failed", { description: err.message });
        }
      }
      // Re-read preflight AFTER rendering so processed_file_path survives.
      const { data: freshDoc } = await supabase
        .from("documents")
        .select("preflight_data")
        .eq("id", bleedDoc.id)
        .maybeSingle();
      const freshPreflight = (freshDoc?.preflight_data as Record<string, any>) ?? {};
      await supabase
        .from("documents")
        .update({
          preflight_data: { ...freshPreflight, awaiting_review: false, bleed_resolved: true, bleed_action: "keep" },
        })
        .eq("id", bleedDoc.id);
      resolvedDocIds.current.add(bleedDoc.id);
      setBleedDoc(null);
      refetchDocuments();
      toast.success("Keeping full size");
      return;
    }

    if (!bleedDoc.backendAssetId) {
      toast.error("Cannot trim — document has no backend asset");
      setBleedDoc(null);
      return;
    }

    setIsApplyingBleed(true);
    try {
      const bleedMm = choice === "custom" && customBleedMm
        ? customBleedMm
        : (bleedDoc.nearMatch.bleedW + bleedDoc.nearMatch.bleedH) / 2;
      const bleedPt = bleedMm * (72 / 25.4);

      const mediaBox = await getMediaBox(bleedDoc.backendAssetId);

      // TrimBox = MediaBox inset by bleed on all sides
      const trimBox: [number, number, number, number] = [
        mediaBox[0] + bleedPt,
        mediaBox[1] + bleedPt,
        mediaBox[2] - bleedPt,
        mediaBox[3] - bleedPt,
      ];

      // Single render at the trimmed box — no separate cropRasterize+reThumbnail
      setUploadModalOpen(true);
      await renderWithProgress(
        bleedDoc.id,
        bleedDoc.backendAssetId,
        trimBox,
        bleedDoc.fileName,
        `Trimming to ${bleedDoc.nearMatch.matchedSize.name} and rendering pages…`,
      );

      const trimWidthPt = Math.abs(trimBox[2] - trimBox[0]);
      const trimHeightPt = Math.abs(trimBox[3] - trimBox[1]);
      const newWidthMm = (trimWidthPt * 25.4) / 72;
      const newHeightMm = (trimHeightPt * 25.4) / 72;

      // Re-read preflight AFTER rendering so processed_file_path survives.
      const { data: freshDoc2 } = await supabase
        .from("documents")
        .select("preflight_data")
        .eq("id", bleedDoc.id)
        .maybeSingle();
      const freshPreflight2 = (freshDoc2?.preflight_data as Record<string, any>) ?? {};
      await supabase
        .from("documents")
        .update({
          preflight_data: {
            ...freshPreflight2,
            awaiting_review: false,
            bleed_resolved: true,
            bleed_action: choice === "custom" ? `custom_${bleedMm}mm` : `trimmed_to_${bleedDoc.nearMatch.matchedSize.name}`,
            bleed_mm: bleedMm,
            original_width_mm: bleedDoc.widthMm,
            original_height_mm: bleedDoc.heightMm,
            trim_box_pt: trimBox,
          },
        })
        .eq("id", bleedDoc.id);

      resolvedDocIds.current.add(bleedDoc.id);
      setBleedDoc(null);
      refetchDocuments();
      toast.success(`Trimmed to ${Math.round(newWidthMm)} × ${Math.round(newHeightMm)}mm`);
    } catch (err: any) {
      toast.error("Trimming failed", { description: err.message });
    } finally {
      setIsApplyingBleed(false);
    }
  }, [bleedDoc, documents, refetchDocuments, getMediaBox]);

  // Determine which document to show in the middle preview
  const previewDoc = useMemo(() => {
    if (selectedDocId) return documents.find((d) => d.id === selectedDocId) ?? null;
    if (selectedSectionId) {
      const section = sections.find((s) => s.id === selectedSectionId);
      if (section?.document_id) return documents.find((d) => d.id === section.document_id) ?? null;
    }
    return null;
  }, [selectedDocId, selectedSectionId, documents, sections]);

  const lightboxThumbnails = useMemo(() => {
    if (!previewDoc) return [];
    return Array.isArray(previewDoc.thumbnail_urls) ? (previewDoc.thumbnail_urls as string[]) : [];
  }, [previewDoc]);

  // Resolve the TrimBox (preferred) → CropBox from preflight so the lightbox
  // can crop crop-marks/bleed for high-fidelity proofs (esp. business cards).
  const lightboxTrimBox = useMemo(() => {
    if (!previewDoc) return undefined;
    const preflight = previewDoc.preflight_data as Record<string, unknown> | null;
    let tb = preflight?.trim_box_pt as number[] | undefined;
    if (!tb || tb.length !== 4) {
      const boxes = preflight?.boxes as Record<string, number[]> | undefined;
      tb = boxes?.TrimBox ?? boxes?.CropBox;
    }
    return tb && tb.length === 4 ? tb : undefined;
  }, [previewDoc]);

  const lightboxPdfSizeMm = useMemo(() => {
    if (lightboxTrimBox) {
      const PT_TO_MM = 25.4 / 72;
      const w = Math.abs(lightboxTrimBox[2] - lightboxTrimBox[0]) * PT_TO_MM;
      const h = Math.abs(lightboxTrimBox[3] - lightboxTrimBox[1]) * PT_TO_MM;
      if (w > 0 && h > 0) return { widthMm: w, heightMm: h };
    }
    const w = Number(previewDoc?.page_width_mm);
    const h = Number(previewDoc?.page_height_mm);
    if (!w || !h || w <= 0 || h <= 0) return undefined;
    return { widthMm: w, heightMm: h };
  }, [previewDoc, lightboxTrimBox]);

  const lightboxAspect = lightboxPdfSizeMm
    ? lightboxPdfSizeMm.widthMm / lightboxPdfSizeMm.heightMm
    : undefined;

  // TrimBox-as-fraction-of-MediaBox crop, mirroring PreviewPanel's math so
  // the lightbox honours the same crop-mark clipping the inline panel does.
  const lightboxTrimCrop = useMemo(() => {
    if (!previewDoc || !lightboxTrimBox) return undefined;
    const preflight = previewDoc.preflight_data as Record<string, unknown> | null;
    const boxes = preflight?.boxes as Record<string, number[]> | undefined;
    const PT_TO_MM = 25.4 / 72;
    // Require an explicit MediaBox — page_width_mm often equals the TrimBox
    // dimensions on files that have already been server-cropped, and using
    // that as the denominator would over-crop the preview.
    if (!boxes?.MediaBox || boxes.MediaBox.length !== 4) return undefined;
    const mediaWmm = Math.abs(boxes.MediaBox[2] - boxes.MediaBox[0]) * PT_TO_MM;
    const mediaHmm = Math.abs(boxes.MediaBox[3] - boxes.MediaBox[1]) * PT_TO_MM;
    if (!mediaWmm || !mediaHmm) return undefined;
    const trimW = Math.abs(lightboxTrimBox[2] - lightboxTrimBox[0]) * PT_TO_MM;
    const trimH = Math.abs(lightboxTrimBox[3] - lightboxTrimBox[1]) * PT_TO_MM;
    if (mediaWmm - trimW < 1 && mediaHmm - trimH < 1) return undefined;
    // No page_width_mm-based "already trimmed" guard: that value is
    // preflight-derived from the TrimBox and does not reflect the actual
    // MediaBox of the rendered PDF. The mediaBox≈trim early-out above
    // already handles genuinely-trimmed files.
    const left = Math.min(lightboxTrimBox[0], lightboxTrimBox[2]) * PT_TO_MM / mediaWmm;
    const top = 1 - (Math.max(lightboxTrimBox[1], lightboxTrimBox[3]) * PT_TO_MM / mediaHmm);
    return { left, top, width: trimW / mediaWmm, height: trimH / mediaHmm };
  }, [previewDoc, lightboxTrimBox]);

  // Sign the processed PDF (fallback: original upload) so the lightbox can
  // render directly from the PDF instead of the low-res thumbnail rasters.
  const lightboxPdfPath = useMemo<string | null>(() => {
    if (!previewDoc) return null;
    const processed = (previewDoc.preflight_data as any)?.processed_file_path as string | undefined;
    return processed || previewDoc.file_path || null;
  }, [previewDoc]);

  const [lightboxSignedPdfUrl, setLightboxSignedPdfUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!lightboxOpen || !lightboxPdfPath) {
      setLightboxSignedPdfUrl(null);
      return;
    }
    let cancelled = false;
    getDownloadUrls([lightboxPdfPath]).then((map) => {
      if (!cancelled) setLightboxSignedPdfUrl(map[lightboxPdfPath] || null);
    }).catch(() => {
      if (!cancelled) setLightboxSignedPdfUrl(null);
    });
    return () => { cancelled = true; };
  }, [lightboxOpen, lightboxPdfPath]);

  const lightboxPdfSources = useMemo(() => {
    if (!lightboxSignedPdfUrl || !lightboxPdfPath) return undefined;
    const count = lightboxThumbnails.length || (previewDoc?.page_count ?? 0);
    if (count <= 0) return undefined;
    return Array.from({ length: count }, (_, i) => ({
      url: lightboxSignedPdfUrl,
      pageNumber: i + 1,
      cacheKey: lightboxPdfPath,
    }));
  }, [lightboxSignedPdfUrl, lightboxPdfPath, lightboxThumbnails.length, previewDoc?.page_count]);

  const lightboxPageCount = Math.max(lightboxThumbnails.length, lightboxPdfSources?.length ?? 0);

  const ensuredItemIdRef = useRef<string | null>(null);

  const handleFiles = useCallback(
    async (files: File[]) => {
      if (customSizesLoading) {
        toast.info("Product sizes are still loading. Please try again in a moment.");
        return;
      }

      // Ensure order exists before uploading — capture the ID directly
      let itemId: string;
      try {
        itemId = await ensureOrder();
        ensuredItemIdRef.current = itemId;
      } catch (err: any) {
        toast.error("Failed to create order", { description: err.message });
        return;
      }

      const slug = productFamily?.slug ?? null;

      // ── Posters: route image uploads through the crop/size editor so the
      // user can frame the image to the chosen poster size before we
      // rasterise it into a print-ready PDF. PDFs / Office files keep going
      // through the normal preflight path.
      if (slug === "posters") {
        const images = files.filter(isImageFile);
        const passthrough = files.filter((f) => !isImageFile(f));
        if (images.length > 0) {
          pendingPosterQueueRef.current = images.slice(1);
          pendingPosterPassthroughRef.current = passthrough;
          setPendingPosterFile(images[0]);
          setPosterEditorOpen(true);
          return;
        }
        // No images — fall through to the normal PDF/Office path.
      }

      const hasImages = files.some(isImageFile);
      if (hasImages) {
        // Stash files and show size picker
        pendingFilesRef.current = files;
        const firstImage = files.find(isImageFile) ?? null;
        setPendingImageFile(firstImage);
        setImageSizeDialogOpen(true);
        return;
      }
      // All PDFs — upload directly, passing the guaranteed itemId
      setUploadModalOpen(true);
      await uploadFiles(files, undefined, itemId);
    },
    [uploadFiles, ensureOrder, productFamily?.slug, customSizesLoading]
  );

  // Tracks the most-recently-uploaded poster_image source so we can stamp
  // its metadata onto the document row that uploadFiles creates.
  const pendingPosterMetaRef = useRef<{
    source_storage_path: string;
    source_file_name: string;
    source_mime: string;
    crop: { x: number; y: number };
    zoom: number;
    rotation: number;
    sizeSlug: string;
    orientation: "portrait" | "landscape";
    croppedAreaPixels: { x: number; y: number; width: number; height: number };
    print_size: { widthMm: number; heightMm: number };
    pdfFileName: string;
  } | null>(null);
  // When re-editing an existing doc, capture which doc we're replacing.
  const reeditDocIdRef = useRef<string | null>(null);
  const reeditExistingMetaRef = useRef<{ source_storage_path: string } | null>(null);

  const handlePosterEditorConfirm = useCallback(
    async (result: PosterEditorResult) => {
      const sourceFile = pendingPosterFile;
      setPosterEditorOpen(false);
      setPendingPosterFile(null);
      setPosterEditorInitialState(undefined);
      setPosterEditorTitle(undefined);
      if (!sourceFile) return;

      try {
        const pdf = await imageToPosterPdf(sourceFile, {
          widthMm: result.size.widthMm,
          heightMm: result.size.heightMm,
          croppedAreaPixels: result.croppedAreaPixels,
          rotation: result.rotation,
        });

        // ── Re-edit branch: replace the existing doc's PDF in place. ──
        const reeditDocId = reeditDocIdRef.current;
        if (reeditDocId) {
          reeditDocIdRef.current = null;
          const reusedSource = reeditExistingMetaRef.current?.source_storage_path ?? null;
          reeditExistingMetaRef.current = null;
          try {
            const { data: existingDoc } = await supabase
              .from("documents")
              .select("file_path, file_name, preflight_data")
              .eq("id", reeditDocId)
              .single();
            if (!existingDoc) throw new Error("Document not found");

            // Overwrite the PDF at the existing storage key — keeps the
            // backend asset id stable for downstream pipeline reuse via
            // ensureFreshAsset.
            await uploadToS3(existingDoc.file_path, pdf);

            const prevPreflight = (existingDoc.preflight_data as Record<string, any> | null) ?? {};
            const newPosterMeta = {
              ...(prevPreflight.poster_image ?? {}),
              source_storage_path: reusedSource ?? prevPreflight.poster_image?.source_storage_path,
              crop: result.crop,
              zoom: result.zoom,
              rotation: result.rotation,
              sizeSlug: (result.size as any).slug,
              orientation: result.orientation,
              croppedAreaPixels: result.croppedAreaPixels,
              print_size: { widthMm: result.size.widthMm, heightMm: result.size.heightMm },
            };

            // Reset preflight flags so the standard pipeline re-inspects + re-renders.
            await supabase
              .from("documents")
              .update({
                file_size: pdf.size,
                page_width_mm: result.size.widthMm,
                page_height_mm: result.size.heightMm,
                document_status: "processing",
                preflight_data: {
                  ...prevPreflight,
                  awaiting_review: false,
                  size_resolved: true,
                  print_ready_done: false,
                  poster_image: newPosterMeta,
                } as any,
              })
              .eq("id", reeditDocId);

            // Re-run inspect + render against the new PDF.
            await reprocessDocument({
              id: reeditDocId,
              file_path: existingDoc.file_path,
              file_name: existingDoc.file_name,
            });
            refetchDocuments();
            toast.success("Image updated");
          } catch (err: any) {
            toast.error("Couldn't update image", { description: err?.message });
          }
          return;
        }

        // ── Fresh upload branch ──
        const itemId = ensuredItemIdRef.current ?? undefined;

        // Stash the original image so re-edits can re-open the editor with it.
        let sourceStoragePath: string | null = null;
        try {
          if (user && activeTenantId && itemId) {
            const safeName = sourceFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
            sourceStoragePath = `tenants/${activeTenantId}/poster-sources/${user.id}/${itemId}/${crypto.randomUUID()}-${safeName}`;
            await uploadToS3(sourceStoragePath, sourceFile);
          }
        } catch (stashErr) {
          // Non-fatal — re-edit will simply not be available.
          console.warn("[posters] failed to stash source image:", stashErr);
          sourceStoragePath = null;
        }

        // Stash metadata to apply after uploadFiles creates the doc row.
        const passthrough = pendingPosterPassthroughRef.current;
        pendingPosterPassthroughRef.current = [];
        const batch: File[] = [pdf, ...passthrough];

        pendingPosterMetaRef.current = sourceStoragePath
          ? {
              source_storage_path: sourceStoragePath,
              source_file_name: sourceFile.name,
              source_mime: sourceFile.type,
              crop: result.crop,
              zoom: result.zoom,
              rotation: result.rotation,
              sizeSlug: (result.size as any).slug,
              orientation: result.orientation,
              croppedAreaPixels: result.croppedAreaPixels,
              print_size: { widthMm: result.size.widthMm, heightMm: result.size.heightMm },
              pdfFileName: pdf.name,
            }
          : null;

        setUploadModalOpen(true);
        const uploadResults = await uploadFiles(batch, undefined, itemId);

        // Stamp poster_image metadata onto the newly-created doc.
        const meta = pendingPosterMetaRef.current;
        pendingPosterMetaRef.current = null;
        if (meta && uploadResults && uploadResults[0]?.id) {
          try {
            const newDocId = uploadResults[0].id;
            const { data: existing } = await supabase
              .from("documents")
              .select("preflight_data")
              .eq("id", newDocId)
              .single();
            const prev = (existing?.preflight_data as Record<string, any> | null) ?? {};
            await supabase
              .from("documents")
              .update({
                preflight_data: {
                  ...prev,
                  poster_image: {
                    source_storage_path: meta.source_storage_path,
                    source_file_name: meta.source_file_name,
                    source_mime: meta.source_mime,
                    crop: meta.crop,
                    zoom: meta.zoom,
                    rotation: meta.rotation,
                    sizeSlug: meta.sizeSlug,
                    orientation: meta.orientation,
                    croppedAreaPixels: meta.croppedAreaPixels,
                    print_size: meta.print_size,
                  },
                } as any,
              })
              .eq("id", newDocId);
            refetchDocuments();
          } catch (metaErr) {
            console.warn("[posters] failed to stamp metadata:", metaErr);
          }
        }
      } catch (err: any) {
        toast.error("Couldn't process image", { description: err?.message });
      }

      // Continue queue — open editor for the next image, if any.
      const queue = pendingPosterQueueRef.current;
      if (queue.length > 0) {
        const [next, ...rest] = queue;
        pendingPosterQueueRef.current = rest;
        setPendingPosterFile(next);
        setPosterEditorOpen(true);
      }
    },
    [pendingPosterFile, uploadFiles, user, activeTenantId, reprocessDocument, refetchDocuments],
  );

  const handlePosterEditorCancel = useCallback(() => {
    setPosterEditorOpen(false);
    setPendingPosterFile(null);
    setPosterEditorInitialState(undefined);
    setPosterEditorTitle(undefined);
    pendingPosterQueueRef.current = [];
    pendingPosterPassthroughRef.current = [];
    reeditDocIdRef.current = null;
    reeditExistingMetaRef.current = null;
  }, []);

  // Re-open the poster editor against an existing document so the user can
  // re-crop / re-zoom / re-rotate the original image. We download the source
  // image from S3, seed the editor with the saved state, and replace the
  // existing PDF in place on save.
  const handleEditPosterImage = useCallback(
    async (doc: { id: string; preflight_data: unknown }) => {
      const preflight = (doc.preflight_data as Record<string, any> | null) ?? {};
      const meta = preflight.poster_image as Record<string, any> | undefined;
      if (!meta?.source_storage_path) {
        toast.error("Original image not available for this file");
        return;
      }
      try {
        const urls = await getDownloadUrls([meta.source_storage_path]);
        const signed = urls[meta.source_storage_path];
        if (!signed) throw new Error("Could not get download URL");
        const res = await fetch(signed);
        if (!res.ok) throw new Error(`Download failed (${res.status})`);
        const blob = await res.blob();
        const file = new File([blob], meta.source_file_name ?? "image", {
          type: meta.source_mime || blob.type || "image/jpeg",
        });

        reeditDocIdRef.current = doc.id;
        reeditExistingMetaRef.current = { source_storage_path: meta.source_storage_path };
        setPosterEditorInitialState({
          sizeSlug: meta.sizeSlug,
          orientation: meta.orientation,
          crop: meta.crop,
          zoom: meta.zoom,
          rotation: meta.rotation,
        });
        setPosterEditorTitle("Re-crop your poster image");
        setPendingPosterFile(file);
        setPosterEditorOpen(true);
      } catch (err: any) {
        toast.error("Couldn't load original image", { description: err?.message });
      }
    },
    [],
  );

  const handleImageSizeConfirm = useCallback(
    async (selection: ImageSizeSelection) => {
      setImageSizeDialogOpen(false);
      setPendingImageFile(null);
      const files = pendingFilesRef.current;
      pendingFilesRef.current = [];
      if (files.length === 0) return;

      const targetSize = selection.target
        ? { widthMm: selection.target.widthMm, heightMm: selection.target.heightMm }
        : undefined;

      setUploadModalOpen(true);
      await uploadFiles(files, targetSize, ensuredItemIdRef.current ?? undefined);
    },
    [uploadFiles]
  );

  const handleImageSizeCancel = useCallback(() => {
    setImageSizeDialogOpen(false);
    setPendingImageFile(null);
    pendingFilesRef.current = [];
  }, []);

  const handleUploadContinue = useCallback(() => {
    setUploadModalOpen(false);
    clearUploads();
    refetchDocuments();
  }, [clearUploads, refetchDocuments]);

  /**
   * Hard-cancel every still-processing upload in the current order item.
   *
   * Per product spec (#4) we *delete* the row entirely rather than leave a
   * "cancelled" ghost — this is a customer-side "I changed my mind" action
   * and a leftover row was confusing.
   *
   * Side effects:
   *   • Calls `cancel-document` edge fn for each in-flight doc. That fn
   *     in turn pings the Cloud Run worker to `revoke` any non-terminal
   *     celery jobs on the backend asset so we don't burn CPU on a render
   *     the user just abandoned.
   *   • Removes the source PDF from the `document-uploads` bucket.
   *   • Closes the modal and clears local upload state.
   */
  const handleUploadCancel = useCallback(async () => {
    const activeFileNames = new Set(
      Object.values(uploads)
        .filter((u) => u.status === "uploading" || u.status === "analyzing")
        .map((u) => u.fileName),
    );

    // Match against current documents by file_name. We deliberately ignore
    // already-`done`/`error` rows in the modal — those have either fully
    // landed or already errored, so the user can keep / retry them.
    const docsToCancel = documents.filter(
      (d) => activeFileNames.has(d.file_name) && d.document_status !== "ready",
    );

    // Close the modal immediately for snappy UX; cleanup happens in bg.
    setUploadModalOpen(false);
    clearUploads();
    pendingFilesRef.current = [];

    if (docsToCancel.length === 0) {
      refetchDocuments();
      return;
    }

    toast.info(
      docsToCancel.length === 1
        ? "Cancelling upload…"
        : `Cancelling ${docsToCancel.length} uploads…`,
    );

    await Promise.allSettled(
      docsToCancel.map((d) =>
        supabase.functions.invoke("cancel-document", {
          body: { document_id: d.id },
        }),
      ),
    );

    refetchDocuments();
  }, [uploads, documents, clearUploads, refetchDocuments]);

  const familySlug = productFamily?.slug ?? null;

  // ── Active print size (for mismatch guard) ─────────────────────
  // Returns the effective dimensions of a doc, preferring post-scale values
  // recorded in preflight_data.
  const getDocEffectiveSize = useCallback(
    (doc: { page_width_mm: number | null; page_height_mm: number | null; preflight_data: unknown } | undefined | null) => {
      if (!doc) return null;
      const pf = (doc.preflight_data as Record<string, any> | null) ?? null;
      const w = Number(pf?.effective_width_mm ?? doc.page_width_mm ?? 0);
      const h = Number(pf?.effective_height_mm ?? doc.page_height_mm ?? 0);
      if (!(w > 0 && h > 0)) return null;
      return { widthMm: w, heightMm: h };
    },
    [],
  );

  // The "active print size" is the dimensions of the first doc already
  // assigned to a section (i.e. the size the print job is committed to).
  const activePrintSize = useMemo(() => {
    for (const s of sections) {
      const doc = documents.find((d) => d.id === s.document_id);
      const sz = getDocEffectiveSize(doc);
      if (sz) return sz;
    }
    return null;
  }, [sections, documents, getDocEffectiveSize]);

  // Set of doc IDs whose effective size doesn't match the active print size
  // (or the session lock if no sections exist yet). Surfaces as a passive
  // ⚠ badge in the file list.
  const mismatchDocIds = useMemo(() => {
    const reference = activePrintSize ?? sessionSizeLock?.size ?? null;
    if (!reference) return new Set<string>();
    const out = new Set<string>();
    for (const d of documents) {
      const sz = getDocEffectiveSize(d);
      if (!sz) continue;
      if (!sizesMatch(sz.widthMm, sz.heightMm, reference.widthMm, reference.heightMm)) {
        out.add(d.id);
      }
    }
    return out;
  }, [documents, activePrintSize, sessionSizeLock, getDocEffectiveSize]);

  // Hard guard: refuse to add a doc to a section if its orientation violates
  // the product's mandatory orientation policy. The advisory dialog is the
  // ONLY way to resolve this — silent acceptance breaks every downstream step.
  const assertOrientationOk = useCallback((docId: string): boolean => {
    const required = requiredOrientationFor(productFamily?.slug);
    if (!required) return true;
    const candidate = documents.find((d) => d.id === docId);
    if (!candidate) return true;
    if (violatesOrientationPolicy(productFamily?.slug, candidate.page_width_mm, candidate.page_height_mm)) {
      toast.error(
        required === "portrait"
          ? "Landscape file can't be used in this product"
          : "Portrait file can't be used in this product",
        {
          description: required === "portrait"
            ? "Rotate this file to portrait first, or switch product."
            : "Rotate this file to landscape first, or switch product.",
        },
      );
      return false;
    }
    return true;
  }, [productFamily?.slug, documents]);

  const handleAddAs = useCallback(
    async (type: "front_cover" | "back_cover" | "body") => {
      if (!selectedDocId || !orderItem) return;
      if (isPerfectBound && type !== "body") return;
      if (isPerfectBound && sections.some((s) => s.document_id === selectedDocId && s.section_type === "body")) return;

      if (!assertOrientationOk(selectedDocId)) return;

      // ── Belt-and-braces mismatch guard ─────────────────────────
      // Refuse to assign a doc whose effective size doesn't match the
      // size the print job is already committed to.
      const candidate = documents.find((d) => d.id === selectedDocId);
      const candidateSize = getDocEffectiveSize(candidate);
      if (candidateSize && activePrintSize) {
        if (!sizesMatch(candidateSize.widthMm, candidateSize.heightMm, activePrintSize.widthMm, activePrintSize.heightMm)) {
          toast.error("Mixed paper sizes can't be printed together", {
            description: `Your other files are ${Math.round(activePrintSize.widthMm)}×${Math.round(activePrintSize.heightMm)}mm. Re-upload this file at that size, or remove the existing files first.`,
          });
          return;
        }
      }

      // Auto-set defaults per product family
      const extraFields: Record<string, boolean> = {};
      if (familySlug === "brochures") {
        extraFields.is_duplex = true;
        extraFields.is_color = true;
      } else if (familySlug === "posters") {
        extraFields.is_duplex = false;
        extraFields.is_color = true;
      }
      // Cover physics: a 1-page cover upload is ALWAYS simplex (the back of
      // that single sheet is a real blank — see merge rules). A 2+ page upload
      // becomes a duplex cover (face A = outside, face B = inside).
      if (type === "front_cover" || type === "back_cover") {
        const coverDoc = documents.find((d) => d.id === selectedDocId);
        const coverPages = coverDoc?.page_count ?? 1;
        const isRingBinderCover =
          (familySlug === "ring_binders" || familySlug === "ring-binders") &&
          type === "front_cover";
        extraFields.is_duplex = isRingBinderCover ? false : coverPages >= 2;
      }
      // Cover page-limit guard: physical covers are one sheet (max 2 pages).
      // If the user picked a multi-page doc as a cover, prompt to use only the
      // first two pages. Abort the immediate assignment — the dialog will
      // re-invoke via commitCoverAssignment on confirm.
      if (
        (type === "front_cover" || type === "back_cover") &&
        isCoverPageLimited(familySlug)
      ) {
        const coverDoc = documents.find((d) => d.id === selectedDocId);
        const coverPages = coverDoc?.page_count ?? 0;
        if (coverPages > COVER_MAX_PAGES) {
          setCoverLimitPrompt({
            type,
            docId: selectedDocId,
            pageCount: coverPages,
            fileName: coverDoc?.file_name ?? "this file",
          });
          return;
        }
      }
      try {
        await addSection.mutateAsync({
          order_item_id: orderItem.id,
          document_id: selectedDocId,
          section_type: type,
          sort_order: nextSortOrder(sections),
          ...extraFields,
        });
        const labelMap: Record<string, string> = {
          front_cover: familySlug === "posters" ? "Print" : familySlug === "brochures" ? "Outside" : familySlug === "flyers" ? "Front" : "Front Cover",
          back_cover: familySlug === "brochures" ? "Inside" : familySlug === "flyers" ? "Back" : "Back Cover",
          body: "Body Pages",
        };
        toast.success(`Added as ${labelMap[type] ?? type.replace("_", " ")}`);
      } catch (err: any) {
        toast.error("Failed to add section", { description: err.message });
      }
    },
    [selectedDocId, orderItem, sections, addSection, familySlug, documents, activePrintSize, getDocEffectiveSize, assertOrientationOk, isPerfectBound]
  );

  // Confirm handler for the cover page-limit prompt — adds the section with
  // page_range trimmed to the first 2 pages.
  const commitCoverAssignment = useCallback(async () => {
    if (!coverLimitPrompt || !orderItem) return;
    setCoverLimitBusy(true);
    try {
      await addSection.mutateAsync({
        order_item_id: orderItem.id,
        document_id: coverLimitPrompt.docId,
        section_type: coverLimitPrompt.type,
        sort_order: nextSortOrder(sections),
        page_range_start: 0,
        page_range_end: 1,
        is_duplex: true,
      } as any);
      toast.success(
        `Added as ${coverLimitPrompt.type === "front_cover" ? "Front Cover" : "Back Cover"} (first 2 pages)`,
      );
      setCoverLimitPrompt(null);
    } catch (err: any) {
      toast.error("Failed to add section", { description: err.message });
    } finally {
      setCoverLimitBusy(false);
    }
  }, [coverLimitPrompt, orderItem, addSection, sections]);


  // Auto-assign a 2-3 page document as Outside (page 1) + Inside (page 2) for brochures
  // Shared mismatch check used by all assignment paths.
  const assertSizeMatchesActive = useCallback((docId: string): boolean => {
    if (!activePrintSize) return true;
    const candidate = documents.find((d) => d.id === docId);
    const sz = getDocEffectiveSize(candidate);
    if (!sz) return true;
    if (sizesMatch(sz.widthMm, sz.heightMm, activePrintSize.widthMm, activePrintSize.heightMm)) return true;
    toast.error("Mixed paper sizes can't be printed together", {
      description: `Your other files are ${Math.round(activePrintSize.widthMm)}×${Math.round(activePrintSize.heightMm)}mm. Re-upload this file at that size, or remove the existing files first.`,
    });
    return false;
  }, [activePrintSize, documents, getDocEffectiveSize]);

  const handleAutoAssignBrochure = useCallback(async () => {
    if (!selectedDocId || !orderItem) return;
    if (!assertOrientationOk(selectedDocId)) return;
    if (!assertSizeMatchesActive(selectedDocId)) return;
    const doc = documents.find((d) => d.id === selectedDocId);
    if (!doc || (doc.page_count ?? 0) < 2) return;
    try {
      await addSection.mutateAsync({
        order_item_id: orderItem.id,
        document_id: selectedDocId,
        section_type: "front_cover" as any,
        sort_order: nextSortOrder(sections),
        page_range_start: 0,
        is_duplex: true,
        is_color: true,
      });
      await addSection.mutateAsync({
        order_item_id: orderItem.id,
        document_id: selectedDocId,
        section_type: "back_cover" as any,
        sort_order: nextSortOrder(sections) + 1,
        page_range_start: 1,
        is_duplex: true,
        is_color: true,
      });
      toast.success("Auto-assigned Outside + Inside from pages 1 & 2");
    } catch (err: any) {
      toast.error("Failed to auto-assign", { description: err.message });
    }
  }, [selectedDocId, orderItem, documents, sections, addSection, assertSizeMatchesActive, assertOrientationOk]);

  // Auto-assign a 4+ page PDF where each page is a panel
  // Bi-fold (4 pages): Outside = pages [0, 3], Inside = pages [1, 2]
  // Tri-fold (6 pages): Outside = pages [0, 1, 2], Inside = pages [3, 4, 5]
  const handleAutoAssignPanels = useCallback(async () => {
    if (!selectedDocId || !orderItem) return;
    if (!assertOrientationOk(selectedDocId)) return;
    if (!assertSizeMatchesActive(selectedDocId)) return;
    const doc = documents.find((d) => d.id === selectedDocId);
    const pageCount = doc?.page_count ?? 0;
    if (!doc || pageCount < 4) return;

    try {
      // For 4-page bi-fold: outside = pages 0,3; inside = pages 1,2
      // For 6-page tri-fold: outside = pages 0,1,2; inside = pages 3,4,5
      const half = Math.floor(pageCount / 2);
      // Outside section covers the first half of panels
      // For bi-fold (4pg): page_range_start=0, page_range_end=3 (pages 0 and 3)
      // For tri-fold (6pg): page_range_start=0, page_range_end=2 (pages 0,1,2)
      const isNonContiguous = pageCount === 4; // bi-fold has non-contiguous outside pages

      await addSection.mutateAsync({
        order_item_id: orderItem.id,
        document_id: selectedDocId,
        section_type: "front_cover" as any,
        sort_order: nextSortOrder(sections),
        page_range_start: 0,
        page_range_end: isNonContiguous ? pageCount - 1 : half - 1,
        is_duplex: true,
        is_color: true,
      });
      await addSection.mutateAsync({
        order_item_id: orderItem.id,
        document_id: selectedDocId,
        section_type: "back_cover" as any,
        sort_order: nextSortOrder(sections) + 1,
        page_range_start: isNonContiguous ? 1 : half,
        page_range_end: isNonContiguous ? pageCount - 2 : pageCount - 1,
        is_duplex: true,
        is_color: true,
      });
      toast.success(`Auto-assigned ${pageCount}-page panel layout`);
    } catch (err: any) {
      toast.error("Failed to auto-assign panels", { description: err.message });
    }
  }, [selectedDocId, orderItem, documents, sections, addSection, assertSizeMatchesActive, assertOrientationOk]);

  // Auto-assign Front + Back for flyers with a 2-page document
  const handleAutoAssignFlyer = useCallback(async () => {
    if (!selectedDocId || !orderItem) return;
    if (!assertOrientationOk(selectedDocId)) return;
    if (!assertSizeMatchesActive(selectedDocId)) return;
    const doc = documents.find((d) => d.id === selectedDocId);
    if (!doc || (doc.page_count ?? 0) < 2) return;
    try {
      await addSection.mutateAsync({
        order_item_id: orderItem.id,
        document_id: selectedDocId,
        section_type: "front_cover" as any,
        sort_order: nextSortOrder(sections),
        page_range_start: 0,
        page_range_end: 0,
        is_color: true,
      });
      await addSection.mutateAsync({
        order_item_id: orderItem.id,
        document_id: selectedDocId,
        section_type: "back_cover" as any,
        sort_order: nextSortOrder(sections) + 1,
        page_range_start: 1,
        page_range_end: 1,
        is_color: true,
      });
      toast.success("Auto-assigned Front + Back from pages 1 & 2");
    } catch (err: any) {
      toast.error("Failed to auto-assign", { description: err.message });
    }
  }, [selectedDocId, orderItem, documents, sections, addSection, assertSizeMatchesActive, assertOrientationOk]);

  // Auto-assign Front + Back for business cards with a 2-page document
  const handleAutoAssignBusinessCard = useCallback(async () => {
    if (!selectedDocId || !orderItem) return;
    if (!assertOrientationOk(selectedDocId)) return;
    if (!assertSizeMatchesActive(selectedDocId)) return;
    const doc = documents.find((d) => d.id === selectedDocId);
    if (!doc || (doc.page_count ?? 0) < 2) return;
    try {
      await addSection.mutateAsync({
        order_item_id: orderItem.id,
        document_id: selectedDocId,
        section_type: "front_cover" as any,
        sort_order: nextSortOrder(sections),
        page_range_start: 0,
        page_range_end: 0,
        is_color: true,
      });
      await addSection.mutateAsync({
        order_item_id: orderItem.id,
        document_id: selectedDocId,
        section_type: "back_cover" as any,
        sort_order: nextSortOrder(sections) + 1,
        page_range_start: 1,
        page_range_end: 1,
        is_color: true,
      });
      toast.success("Auto-assigned Front + Back from pages 1 & 2");
    } catch (err: any) {
      toast.error("Failed to auto-assign", { description: err.message });
    }
  }, [selectedDocId, orderItem, documents, sections, addSection, assertSizeMatchesActive, assertOrientationOk]);

  const handleRemoveSection = useCallback(async () => {
    if (!selectedSectionId || !orderItem) return;
    try {
      await deleteSection.mutateAsync({
        id: selectedSectionId,
        orderItemId: orderItem.id,
      });
      setSelectedSectionId(null);
      toast.success("Section removed");
    } catch (err: any) {
      toast.error("Failed to remove", { description: err.message });
    }
  }, [selectedSectionId, orderItem, deleteSection]);

  const handleDeleteDocument = useCallback(
    async (docId: string) => {
      try {
        const doc = documents.find((d) => d.id === docId);
        // 1. Delete associated sections
        await supabase.from("document_sections").delete().eq("document_id", docId);
        // 2. Delete the document row
        await supabase.from("documents").delete().eq("id", docId);
        // 3. Remove file from storage
        if (doc?.file_path) {
          const { deleteFromS3 } = await import("@/lib/s3Storage");
          await deleteFromS3([doc.file_path]);
        }
        // 4. Clear selection if this doc was selected
        if (selectedDocId === docId) setSelectedDocId(null);
        // 5. Refresh
        refetchDocuments();
        refetchSections();
        toast.success("File deleted");
      } catch (err: any) {
        toast.error("Failed to delete file", { description: err.message });
      }
    },
    [documents, selectedDocId, refetchDocuments, refetchSections]
  );

  // ── Page-count rule handlers ──────────────────────────────────────
  const handlePageCountTrim = useCallback(
    async (
      items: import("@/components/order/PageCountWarningDialog").PageCountWarningItem[],
    ) => {
      const rule = getPageCountRule(productFamily?.slug);
      if (!rule || rule.max == null) return;
      setPageCountBusy(true);
      try {
        for (const item of items) {
          const doc = documents.find((d) => d.id === item.docId);
          if (!doc) continue;
          await trimDocumentToFirstPages(doc.id, doc.file_path, doc.file_name, rule.max);
          await reprocessDocument({
            id: doc.id,
            file_path: doc.file_path,
            file_name: doc.file_name,
          });
          dismissedPageCountDocIds.current.add(doc.id); // don't re-fire
        }
        refetchDocuments();
        toast.success(
          items.length === 1
            ? `Trimmed to first ${rule.max} ${rule.max === 1 ? "page" : "pages"}`
            : `Trimmed ${items.length} files`,
        );
        setPageCountWarning(null);
      } catch (err: any) {
        toast.error("Couldn't trim file", { description: err?.message });
      } finally {
        setPageCountBusy(false);
      }
    },
    [productFamily?.slug, documents, reprocessDocument, refetchDocuments],
  );

  const handlePageCountReplace = useCallback(
    async (
      items: import("@/components/order/PageCountWarningDialog").PageCountWarningItem[],
    ) => {
      setPageCountBusy(true);
      try {
        for (const item of items) {
          await handleDeleteDocument(item.docId);
        }
        setPageCountWarning(null);
        toast.info("File removed — please upload a replacement.");
      } finally {
        setPageCountBusy(false);
      }
    },
    [handleDeleteDocument],
  );

  const handlePageCountKeep = useCallback(() => {
    if (pageCountWarning) {
      for (const item of pageCountWarning.items) {
        dismissedPageCountDocIds.current.add(item.docId);
      }
    }
    setPageCountWarning(null);
  }, [pageCountWarning]);

  // ── Flyer multi-page choice handlers ──────────────────────────────
  const handleFlyerDoubleSided = useCallback(
    async (item: FlyerPageChoiceItem) => {
      setFlyerChoiceBusy(true);
      try {
        const doc = documents.find((d) => d.id === item.docId);
        if (!doc) return;
        // Trim to first 2 pages
        await trimDocumentToFirstPages(doc.id, doc.file_path, doc.file_name, 2);
        await reprocessDocument({ id: doc.id, file_path: doc.file_path, file_name: doc.file_name });
        dismissedFlyerDocIds.current.add(doc.id);
        await refetchDocuments();
        // Auto-assign Front + Back
        if (orderItem) {
          await addSection.mutateAsync({
            order_item_id: orderItem.id,
            document_id: doc.id,
            section_type: "front_cover" as any,
            sort_order: nextSortOrder(sections),
            page_range_start: 0,
            page_range_end: 0,
            is_color: true,
          });
          await addSection.mutateAsync({
            order_item_id: orderItem.id,
            document_id: doc.id,
            section_type: "back_cover" as any,
            sort_order: nextSortOrder(sections) + 1,
            page_range_start: 1,
            page_range_end: 1,
            is_color: true,
          });
        }
        toast.success("Trimmed to 2 pages and assigned as Front + Back");
        setFlyerChoiceItem(null);
      } catch (err: any) {
        toast.error("Failed to process", { description: err?.message });
      } finally {
        setFlyerChoiceBusy(false);
      }
    },
    [documents, reprocessDocument, refetchDocuments, orderItem, addSection, sections],
  );

  const handleFlyerSingleSided = useCallback(
    async (item: FlyerPageChoiceItem) => {
      setFlyerChoiceBusy(true);
      try {
        const doc = documents.find((d) => d.id === item.docId);
        if (!doc) return;
        // Trim to first page
        await trimDocumentToFirstPages(doc.id, doc.file_path, doc.file_name, 1);
        await reprocessDocument({ id: doc.id, file_path: doc.file_path, file_name: doc.file_name });
        dismissedFlyerDocIds.current.add(doc.id);
        await refetchDocuments();
        // Auto-assign as Front only
        if (orderItem) {
          await addSection.mutateAsync({
            order_item_id: orderItem.id,
            document_id: doc.id,
            section_type: "front_cover" as any,
            sort_order: nextSortOrder(sections),
            page_range_start: 0,
            page_range_end: 0,
            is_color: true,
          });
        }
        toast.success("Trimmed to 1 page and assigned as Front");
        setFlyerChoiceItem(null);
      } catch (err: any) {
        toast.error("Failed to process", { description: err?.message });
      } finally {
        setFlyerChoiceBusy(false);
      }
    },
    [documents, reprocessDocument, refetchDocuments, orderItem, addSection, sections],
  );

  // ── Brochure multi-page choice handlers ───────────────────────────
  const handleBrochureDoubleSided = useCallback(
    async (item: BrochurePageChoiceItem) => {
      setBrochureChoiceBusy(true);
      try {
        const doc = documents.find((d) => d.id === item.docId);
        if (!doc) return;
        await trimDocumentToFirstPages(doc.id, doc.file_path, doc.file_name, 2);
        await reprocessDocument({ id: doc.id, file_path: doc.file_path, file_name: doc.file_name });
        dismissedBrochureDocIds.current.add(doc.id);
        await refetchDocuments();
        if (orderItem) {
          await addSection.mutateAsync({
            order_item_id: orderItem.id,
            document_id: doc.id,
            section_type: "front_cover" as any,
            sort_order: nextSortOrder(sections),
            page_range_start: 0,
            page_range_end: 0,
            is_duplex: true,
            is_color: true,
          });
          await addSection.mutateAsync({
            order_item_id: orderItem.id,
            document_id: doc.id,
            section_type: "back_cover" as any,
            sort_order: nextSortOrder(sections) + 1,
            page_range_start: 1,
            page_range_end: 1,
            is_duplex: true,
            is_color: true,
          });
        }
        toast.success("Trimmed to 2 pages and assigned as Outside + Inside");
        setBrochureChoiceItem(null);
      } catch (err: any) {
        toast.error("Failed to process", { description: err?.message });
      } finally {
        setBrochureChoiceBusy(false);
      }
    },
    [documents, reprocessDocument, refetchDocuments, orderItem, addSection, sections],
  );

  const handleBrochureSingleSided = useCallback(
    async (item: BrochurePageChoiceItem) => {
      setBrochureChoiceBusy(true);
      try {
        const doc = documents.find((d) => d.id === item.docId);
        if (!doc) return;
        await trimDocumentToFirstPages(doc.id, doc.file_path, doc.file_name, 1);
        await reprocessDocument({ id: doc.id, file_path: doc.file_path, file_name: doc.file_name });
        dismissedBrochureDocIds.current.add(doc.id);
        await refetchDocuments();
        if (orderItem) {
          await addSection.mutateAsync({
            order_item_id: orderItem.id,
            document_id: doc.id,
            section_type: "front_cover" as any,
            sort_order: nextSortOrder(sections),
            page_range_start: 0,
            page_range_end: 0,
            is_duplex: false,
            is_color: true,
          });
        }
        toast.success("Trimmed to 1 page and assigned as Outside");
        setBrochureChoiceItem(null);
      } catch (err: any) {
        toast.error("Failed to process", { description: err?.message });
      } finally {
        setBrochureChoiceBusy(false);
      }
    },
    [documents, reprocessDocument, refetchDocuments, orderItem, addSection, sections],
  );

  const handleRerenderGaps = useCallback(
    async (doc: { id: string; backend_asset_id: string | null; preflight_data: unknown }) => {
      if (!doc.backend_asset_id) {
        toast.error("Can't re-render: this file has no backend asset reference.");
        return;
      }
      const preflight = (doc.preflight_data as Record<string, unknown> | null) ?? {};
      const gaps = Array.isArray(preflight.thumbnail_gaps)
        ? (preflight.thumbnail_gaps as number[])
        : [];
      const toastId = toast.loading(
        gaps.length > 0
          ? `Re-rendering ${gaps.length} missing page${gaps.length === 1 ? "" : "s"}…`
          : "Checking for missing pages…",
      );
      try {
        // Surgical re-render — server returns 404 if the asset has been
        // evicted, in which case the user should use the full Reprocess action.
        const { remainingGaps } = await recoverThumbnailGaps(
          doc.id,
          doc.backend_asset_id,
          gaps,
        );

        await refetchDocuments();
        qc.invalidateQueries({ queryKey: ["documents", orderItem?.id] });

        if (remainingGaps.length === 0) {
          toast.success("All pages re-rendered.", { id: toastId });
        } else {
          toast.warning(
            `${remainingGaps.length} page${remainingGaps.length === 1 ? "" : "s"} still failed to render. Try again or use Reprocess.`,
            { id: toastId },
          );
        }
      } catch (err: any) {
        toast.error("Re-render failed", { id: toastId, description: err?.message });
      }
    },
    [qc, orderItem?.id, refetchDocuments],
  );

  const handleToggleColor = useCallback(
    async (section: (typeof sections)[0]) => {
      await updateSection.mutateAsync({
        id: section.id,
        is_color: !section.is_color,
      });
    },
    [updateSection]
  );

  const handleToggleDuplex = useCallback(
    async (section: (typeof sections)[0]) => {
      await updateSection.mutateAsync({
        id: section.id,
        is_duplex: !section.is_duplex,
      });
    },
    [updateSection]
  );

  const handleMoveSection = useCallback(
    async (sectionId: string, direction: "up" | "down") => {
      const updates = moveSectionUpdates(sections, sectionId, direction);
      if (updates.length === 0) return;
      try {
        await Promise.all(updates.map((u) => updateSection.mutateAsync(u)));
      } catch (error) {
        toast.error("Could not move that file", { description: error instanceof Error ? error.message : "Please try again." });
      }
    },
    [sections, updateSection]
  );

  // Hard guard for Configure Options: every assigned doc must satisfy the
  // product's mandatory orientation policy. We refuse to navigate downstream
  // if any section is wired to a doc that would render the wrong way up.
  const orientationViolations = useMemo(() => {
    if (!requiredOrientationFor(productFamily?.slug)) return new Set<string>();
    const out = new Set<string>();
    for (const s of sections) {
      const doc = documents.find((d) => d.id === s.document_id);
      if (!doc) continue;
      if (violatesOrientationPolicy(productFamily?.slug, doc.page_width_mm, doc.page_height_mm)) {
        out.add(doc.id);
      }
    }
    return out;
  }, [sections, documents, productFamily?.slug]);
  const bodyAssignmentBusy = useRef(false);
  const autoAssigned = useRef(new Set<string>());
  useEffect(() => {
    if (!isPerfectBound || !orderItem || bodyAssignmentBusy.current) return;
    const cover = (orderItem.spec as unknown as { perfect_bound_cover?: { front?: { document_id: string }; back?: { document_id: string }; wrap?: { document_id: string } } })?.perfect_bound_cover;
    const coverIds = new Set([cover?.front?.document_id, cover?.back?.document_id, cover?.wrap?.document_id]);
    const pending = documents.filter((d) => ["ready", "analyzed"].includes(d.document_status) && !coverIds.has(d.id) && !autoAssigned.current.has(d.id) && !sections.some((s) => s.document_id === d.id));
    if (!pending.length) return;
    bodyAssignmentBusy.current = true;
    void (async () => {
      try {
        for (const [index, d] of pending.entries()) {
          if (orientationViolations.has(d.id) || !assertOrientationOk(d.id)) continue;
          autoAssigned.current.add(d.id);
          await addSection.mutateAsync({ order_item_id: orderItem.id, document_id: d.id, section_type: "body", sort_order: nextSortOrder(sections) + index, is_duplex: true, is_color: true });
        }
      } catch (error) {
        toast.error("Could not assign inner pages", { description: error instanceof Error ? error.message : "Please assign the file as Body Pages." });
      } finally { bodyAssignmentBusy.current = false; }
    })();
  }, [isPerfectBound, orderItem, documents, sections, addSection, orientationViolations, assertOrientationOk]);
  const innerPages = sections.filter((s) => s.section_type === "body").reduce((n, s) => n + sectionPageCount(s, documents), 0);
  const bodyLimit = checkPageLimits(innerPages, productFamily?.printing_rules ?? {}, { perfectBound: isPerfectBound });
  // Fonts: a rejected file, or a converted one the customer has not signed
  // off, cannot go further (order-engine applies the same rule).
  const fontBlockMessage = fontBlocker(documents ?? []);
  const canContinue = sections.length > 0 && orientationViolations.size === 0 && !fontBlockMessage && (!isPerfectBound || (innerPages > 0 && bodyLimit.ok));
  const handleAcceptFonts = async (docId: string, accepted: boolean) => {
    const { data: fresh, error: readError } = await supabase.from("documents").select("preflight_data").eq("id", docId).maybeSingle();
    if (readError) { toast.error("Could not save your confirmation", { description: readError.message }); return; }
    const next = { ...((fresh?.preflight_data as Record<string, unknown> | null) ?? {}) };
    if (accepted) next.fonts_acceptance = { accepted_at: new Date().toISOString(), version: FONT_SIGN_OFF_VERSION };
    else delete next.fonts_acceptance;
    const { error } = await supabase.from("documents").update({ preflight_data: next as any }).eq("id", docId);
    if (error) { toast.error("Could not save your confirmation", { description: error.message }); return; }
    refetchDocuments();
  };

  if (loading && !isNewMode) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-3 gap-4">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Header */}
      <div className="glass-card p-4 md:p-6">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-lg md:text-2xl font-bold text-foreground">
              {productFamily?.name ? `${productFamily.name} — ` : ""}{isPerfectBound ? "Inner Pages" : "Upload & Organise Files"}
            </h1>
            <p className="text-muted-foreground mt-1 text-xs md:text-sm">
              {isPerfectBound ? `Inner pages · ${innerPages} pages · minimum ${productFamily?.printing_rules?.min_pages ?? 40}` : "Step 1 of 2 — Upload your PDFs and assign them to document sections"}
            </p>
          </div>
          <div className="flex items-center gap-2 md:gap-3">
            <button
              onClick={() => navigate(tenantPath("orders/new"))}
              className="soft-button flex items-center gap-1.5 text-sm flex-1 md:flex-none justify-center"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            <button
              disabled={!canContinue || !effectiveOrderId}
              onClick={() => navigate(tenantPath(`orders/${effectiveOrderId}/build`))}
              className="soft-button soft-button-primary flex items-center gap-1.5 text-sm rounded-xl disabled:opacity-40 disabled:cursor-not-allowed flex-1 md:flex-none justify-center"
            >
              {isPerfectBound ? "Paper & Cover" : "Configure Options"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {fontBlockMessage && <p role="status" className="text-sm font-medium text-destructive">{fontBlockMessage}</p>}
      {isPerfectBound && <p className="text-sm text-muted-foreground">Upload your inner pages first. Choose paper next, then add your cover.</p>}
      {isPerfectBound && innerPages > 0 && !bodyLimit.ok && <p role="alert" className="text-sm text-destructive">{"message" in bodyLimit ? bodyLimit.message : null}</p>}

      {/* Three-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_auto_1fr] gap-4 md:gap-5 items-start">
        {/* Left: Uploaded Files */}
        <div className="glass-card p-4 md:p-5 space-y-4">

          <div className="flex items-center justify-between gap-2">
            <h2 className="section-header">Uploaded Files</h2>
            {sessionSizeLock && (
              <div
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-primary bg-primary/10 px-2 py-1 rounded-full"
                title={
                  sessionSizeLock.source === "user_chose"
                    ? "All new files in this session will be aligned to this size"
                    : "Auto-detected from your first file. New files will be aligned to this size."
                }
              >
                <Lock className="h-3 w-3" />
                <span>Locked to {sessionSizeLock.size.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSessionSizeLock(null);
                    autoAppliedDocIds.current = new Set();
                    isoCheckedDocIds.current = new Set();
                    toast.info("Size lock reset — next upload will set a new lock");
                  }}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-primary/20 transition-colors"
                  title="Reset size lock"
                  aria-label="Reset size lock"
                >
                  <XIcon className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
          <FileUploader onFiles={handleFiles} disabled={customSizesLoading} />
          <FileList
            documents={documents}
            selectedDocId={selectedDocId}
            onSelect={setSelectedDocId}
            onReprocess={reprocessDocument}
            onRerenderGaps={handleRerenderGaps}
            onDelete={handleDeleteDocument}
            onEditPosterImage={handleEditPosterImage}
            mismatchDocIds={mismatchDocIds}
            onAcceptFonts={handleAcceptFonts}
          />
        </div>

        {/* Middle: Preview + Actions */}
        <div className="hidden lg:block">
          <div className="glass-card p-4 sticky top-24 space-y-4">
            <InlinePreviewThumb
              document={previewDoc}
              onClick={() => {
                if (lightboxThumbnails.length === 0) return;
                // Pre-warm the PDF blob cache the moment the user signals
                // intent — by the time the lightbox mounts and pdf.js asks
                // for bytes, they're already local. Best-effort; the
                // lightbox has its own signed-URL fallback path.
                if (lightboxPdfPath) {
                  getDownloadUrls([lightboxPdfPath])
                    .then((map) => {
                      const signed = map[lightboxPdfPath];
                      if (signed) {
                        void getPdfBlob(lightboxPdfPath, signed).catch(() => {});
                      }
                    })
                    .catch(() => {});
                }
                setLightboxOpen(true);
              }}
            />
            <div className="border-t border-border/60" />
            <SectionActions
              hasSelectedFile={!!selectedDocId}
              onAddAs={handleAddAs}
              hasSelectedSection={!!selectedSectionId}
              onRemoveSection={handleRemoveSection}
              familySlug={familySlug}
              bodyOnly={isPerfectBound}
              selectedFilePageCount={selectedDocId ? (documents.find(d => d.id === selectedDocId)?.page_count ?? 0) : 0}
               onAutoAssignBrochure={handleAutoAssignBrochure}
               onAutoAssignPanels={handleAutoAssignPanels}
               onAutoAssignFlyer={handleAutoAssignFlyer}
               onAutoAssignBusinessCard={handleAutoAssignBusinessCard}
            />
          </div>
        </div>

        {/* Right: Document Sections */}
        <div className="section-card p-5 space-y-4">
          <h2 className="section-header">Your Document</h2>
          <SectionList
            sections={sections}
            documents={documents}
            selectedSectionId={selectedSectionId}
            onSelect={setSelectedSectionId}
            onToggleColor={handleToggleColor}
            onToggleDuplex={handleToggleDuplex}
            onMove={handleMoveSection}
            familySlug={familySlug}
            perfectBound={isPerfectBound}
            onToggleStartOnRight={(section) => updateSection.mutate({ id: section.id, start_on_right: !(isPerfectBound ? section.start_on_right !== false : section.start_on_right === true) })}
          />
        </div>
      </div>

      {/* Mobile actions */}
      <div className="lg:hidden glass-card p-4">
        <SectionActions
          hasSelectedFile={!!selectedDocId}
          onAddAs={handleAddAs}
          hasSelectedSection={!!selectedSectionId}
          onRemoveSection={handleRemoveSection}
          familySlug={familySlug}
          bodyOnly={isPerfectBound}
          selectedFilePageCount={selectedDocId ? (documents.find(d => d.id === selectedDocId)?.page_count ?? 0) : 0}
           onAutoAssignBrochure={handleAutoAssignBrochure}
           onAutoAssignPanels={handleAutoAssignPanels}
           onAutoAssignFlyer={handleAutoAssignFlyer}
           onAutoAssignBusinessCard={handleAutoAssignBusinessCard}
        />
      </div>

      {/* Lightbox */}
      {lightboxOpen && lightboxPageCount > 0 && (
        <PreviewLightbox
          thumbnailPaths={lightboxThumbnails}
          productType={familySlug === "business-cards" || familySlug === "business_cards" ? "business_cards" : "loose_sheets"}
          pageAspectRatio={lightboxAspect}
          pdfSizeMm={lightboxPdfSizeMm}
          canvasSizeMm={lightboxPdfSizeMm}
          pdfSources={lightboxPdfSources}
          trimCrop={lightboxTrimCrop}
          onClose={() => setLightboxOpen(false)}
        />
      )}

      {/* Image Size Selector Dialog */}
      <ImageSizeDialog
        open={imageSizeDialogOpen}
        imageFile={pendingImageFile}
        allowedSizes={dialogAllowedSizes}
        onConfirm={handleImageSizeConfirm}
        onCancel={handleImageSizeCancel}
      />

      {/* Poster Image Crop Editor (image uploads on poster orders) */}
      <PosterImageEditor
        open={posterEditorOpen}
        file={pendingPosterFile}
        initialState={posterEditorInitialState}
        title={posterEditorTitle}
        onConfirm={handlePosterEditorConfirm}
        onCancel={handlePosterEditorCancel}
      />

      {/* Upload Progress Modal */}
      <UploadProgressModal
        open={uploadModalOpen}
        uploads={uploads}
        onContinue={handleUploadContinue}
        onCancel={handleUploadCancel}
      />

      {/* Paper Size Advisory Dialog */}
      {advisoryDoc && (
        <PaperSizeAdvisory
          open={!!advisoryDoc}
          onOpenChange={(open) => { if (!open) setAdvisoryDoc(null); }}
          detectedSize={advisoryDoc.detectedSize}
          widthMm={advisoryDoc.widthMm}
          heightMm={advisoryDoc.heightMm}
          fileName={advisoryDoc.fileName}
          documentId={advisoryDoc.id}
          lockedSize={advisoryDoc.lockedSize ?? null}
          productFamilySlug={familySlug}
          allowedSizeNames={allowedSizeNames}
          allowedCustomSizes={allowedCustomSizes}
          onKeepOriginal={handleKeepOriginal}
          onScaleTo={handleScaleTo}
        />
      )}

      {/* Orientation Advisory Dialog (presentations only) */}
      {orientationDoc && (
        <OrientationAdvisory
          open={!!orientationDoc}
          onOpenChange={(open) => { if (!open) handleDismissOrientation(); }}
          fileName={orientationDoc.fileName}
          widthMm={orientationDoc.widthMm}
          heightMm={orientationDoc.heightMm}
          onRotate={handleRotateOrientation}
          onSwitchProduct={handleSwitchProductFamily}
          mode={orientationDoc.mode}
          isRotating={isRotating}
        />
      )}

      {/* Bleed Advisory Dialog */}
      {bleedDoc && (
        <BleedAdvisory
          open={!!bleedDoc}
          onOpenChange={(open) => { if (!open) setBleedDoc(null); }}
          fileName={bleedDoc.fileName}
          widthMm={bleedDoc.widthMm}
          heightMm={bleedDoc.heightMm}
          nearMatch={bleedDoc.nearMatch}
          isApplying={isApplyingBleed}
          onConfirm={handleBleedConfirm}
        />
      )}

      {/* Page-count rule advisory (flyers / brochures / business cards) */}
      <PageCountWarningDialog
        open={!!pageCountWarning}
        rule={getPageCountRule(productFamily?.slug)}
        items={pageCountWarning?.items ?? []}
        busy={pageCountBusy}
        onTrim={handlePageCountTrim}
        onReplace={handlePageCountReplace}
        onKeep={handlePageCountKeep}
      />

      {/* Cover page-limit prompt — bound-style products: covers max 2 pages */}
      <CoverPageLimitDialog
        open={!!coverLimitPrompt}
        type={coverLimitPrompt?.type ?? null}
        fileName={coverLimitPrompt?.fileName ?? null}
        pageCount={coverLimitPrompt?.pageCount ?? 0}
        busy={coverLimitBusy}
        onConfirm={commitCoverAssignment}
        onCancel={() => { if (!coverLimitBusy) setCoverLimitPrompt(null); }}
      />

      {/* Flyer multi-page choice dialog */}
      <FlyerPageChoiceDialog
        open={!!flyerChoiceItem}
        item={flyerChoiceItem}
        busy={flyerChoiceBusy}
        onDoubleSided={handleFlyerDoubleSided}
        onSingleSided={handleFlyerSingleSided}
      />

      {/* Brochure multi-page choice dialog */}
      <BrochurePageChoiceDialog
        open={!!brochureChoiceItem}
        item={brochureChoiceItem}
        busy={brochureChoiceBusy}
        onDoubleSided={handleBrochureDoubleSided}
        onSingleSided={handleBrochureSingleSided}
      />
    </div>
  );
}

/* Inline preview thumbnail replacing the old DocumentPreviewThumb component */
function ThumbImage({ storagePath }: { storagePath: string }) {
  const url = useSignedThumbnailUrl(storagePath);
  if (!url) return <FileText className="h-8 w-8 text-muted-foreground/30" />;
  return <img src={url} alt="Page preview" className="h-full w-full object-contain" />;
}


function InlinePreviewThumb({
  document,
  onClick,
}: {
  document: { file_name: string; page_count: number | null; page_width_mm: number | null; page_height_mm: number | null; thumbnail_urls: unknown } | null;
  onClick: () => void;
}) {
  const thumbnails = document
    ? Array.isArray(document.thumbnail_urls)
      ? (document.thumbnail_urls as string[])
      : []
    : [];
  const firstThumb = thumbnails.length > 0 ? thumbnails[0] : null;

  if (!document) {
    return (
      <div className="flex flex-col items-center justify-center py-6 text-muted-foreground/50">
        <FileText className="h-10 w-10 mb-2 opacity-30" />
        <p className="text-xs text-center">Select a file to preview</p>
      </div>
    );
  }

  // Derive aspect ratio from document dimensions, fallback to portrait A4
  const w = document.page_width_mm ? Number(document.page_width_mm) : 210;
  const h = document.page_height_mm ? Number(document.page_height_mm) : 297;
  const isLandscape = w > h;
  const thumbWidth = isLandscape ? 180 : 140;

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        onClick={onClick}
        style={{ width: thumbWidth, aspectRatio: `${w} / ${h}` }}
        className={cn(
          "relative group bg-muted/30 border border-border/60",
          "flex items-center justify-center overflow-hidden",
          "hover:border-primary/40 hover:shadow-md transition-all cursor-pointer"
        )}
      >
        {firstThumb ? (
          <ThumbImage storagePath={firstThumb} />
        ) : (
          <FileText className="h-8 w-8 text-muted-foreground/30" />
        )}
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
          <Search className="h-5 w-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
        </div>
      </button>
      <div className="text-center space-y-0.5">
        <p className="text-xs font-medium text-foreground truncate max-w-[160px]">
          {document.file_name}
        </p>
        <div className="flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
          {document.page_count && (
            <span>{document.page_count} {document.page_count === 1 ? "page" : "pages"}</span>
          )}
          {document.page_width_mm && document.page_height_mm && (
            <span>
              {Math.round(Number(document.page_width_mm))}×{Math.round(Number(document.page_height_mm))}mm
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
