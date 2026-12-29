import { useState, useEffect, useCallback, useRef } from "react";
import { batchSignUrls, clearSignedUrlCache } from "@/lib/thumbnailUtils";
import type { ProductPreviewType } from "./previewTypes";
import { getBindingType } from "./previewTypes";
import FlipBook from "./FlipBook";
import RingBinderPreview from "./RingBinderOpenSpread";
import FoldPreview from "./FoldPreview";
import LooseSheetsPreview from "./LooseSheetsPreview";
import Sheet3DPreview from "./Sheet3DPreview";
import { Loader2 } from "lucide-react";

import type { PreviewEffects, TabPosition, PdfSource, CanvasSize, TrimCrop } from "./previewTypes";

export interface DocumentPreviewProps {
  thumbnailPaths: string[];
  productType?: ProductPreviewType;
  width: number;
  height: number;
  currentPage?: number;
  onPageChange?: (page: number) => void;
  colorFlags?: boolean[];
  pageAspectRatio?: number;
  effects?: PreviewEffects;
  sectionTypes?: string[];
  duplexFlags?: boolean[];
  pageRoles?: string[];
  bleedFlags?: boolean[];
  pageLabels?: string[];
  pageColors?: string[];
  tabPositions?: TabPosition[];
  displayPageNumbers?: number[];
  faceLabels?: string[];
  /** Binding edge: left (default) or top (for landscape presentations) */
  bindingEdge?: "left" | "top";
  /** Selected binding option's method + colour, drives spine artwork. */
  bindingArt?: { method: "spiral" | "comb" | "twin_loop"; color: string };
  /** Per-page PDF source for inline rendering (static types only) */
  pdfSources?: (PdfSource | null)[];
  /** Selected canvas/paper size in mm */
  canvasSizeMm?: CanvasSize;
  /** Native PDF page dimensions in mm */
  pdfSizeMm?: { widthMm: number; heightMm: number };
  /** How the PDF content is scaled within the canvas */
  scaleMode?: "fit" | "fill";
  /** TrimBox crop for clipping crop marks from inline PDF rendering */
  trimCrop?: TrimCrop;
  /** Ring binders only: storage path of the cover thumbnail painted in the
   * binder's transparent pocket. Signed alongside thumbnailPaths. */
  pocketCoverPath?: string;
  sheet3D?: "card" | "flyer";
  paperGsm?: number | null;
}

const BOUND_TYPES = new Set([
  "wire_bound", "comb_bound", "saddle_stitched", "perfect_bound", "ring_binder",
]);
const FOLD_TYPES = new Set(["bi_fold", "tri_fold", "z_fold", "gate_fold"]);

export default function DocumentPreview({
  thumbnailPaths,
  productType = "loose_sheets",
  width,
  height,
  currentPage: controlledPage,
  onPageChange: controlledOnPageChange,
  colorFlags,
  pageAspectRatio,
  effects,
  sectionTypes,
  duplexFlags,
  pageRoles,
  bleedFlags,
  pageLabels,
  pageColors,
  tabPositions,
  displayPageNumbers,
  faceLabels,
  bindingEdge,
  bindingArt,
  pdfSources,
  canvasSizeMm,
  pdfSizeMm,
  scaleMode,
  trimCrop,
  pocketCoverPath,
  sheet3D,
  paperGsm,
}: DocumentPreviewProps) {
  const [internalPage, setInternalPage] = useState(0);
  const [urls, setUrls] = useState<string[]>([]);
  const [resolvedPdfSources, setResolvedPdfSources] = useState<(PdfSource | null)[] | undefined>(undefined);
  const [pocketCoverUrl, setPocketCoverUrl] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const retryRef = useRef(false);

  const page = controlledPage ?? internalPage;
  const setPage = controlledOnPageChange ?? setInternalPage;

  // Batch sign all URLs on mount / when paths change
  // Data URLs (from canvas composition) and already-signed https URLs are passed through directly.
  useEffect(() => {
    const resolveDirect = (p: string | undefined): string | null => {
      if (!p) return "";
      if (p.startsWith("data:") || p.startsWith("http://") || p.startsWith("https://")) return p;
      return null; // needs signing
    };

    if (thumbnailPaths.length === 0 && !pocketCoverPath) {
      setUrls([]);
      setPocketCoverUrl("");
      setLoading(false);
      return;
    }

    const needsSigning: string[] = [];
    const directUrls = new Map<number, string>();

    thumbnailPaths.forEach((p, i) => {
      const direct = resolveDirect(p);
      if (direct !== null) directUrls.set(i, direct);
      else needsSigning.push(p);
    });

    const pocketDirect = resolveDirect(pocketCoverPath);
    if (pocketDirect === null && pocketCoverPath) needsSigning.push(pocketCoverPath);

    if (needsSigning.length === 0) {
      setUrls(thumbnailPaths.map((p, i) => directUrls.get(i) || ""));
      setPocketCoverUrl(pocketDirect ?? "");
      setLoading(false);
      return;
    }

    let cancelled = false;
    retryRef.current = false;
    setLoading(true);

    const signAndResolve = (isRetry: boolean) => {
      batchSignUrls(needsSigning).then((map) => {
        if (cancelled) return;
        const resolved = thumbnailPaths.map((p, i) => {
          if (directUrls.has(i)) return directUrls.get(i)!;
          return map.get(p) || "";
        });

        // Check for failed signings (non-empty path → empty URL)
        const failedPaths = thumbnailPaths.filter(
          (p, i) => p && !directUrls.has(i) && !resolved[i]
        );
        if (pocketCoverPath && pocketDirect === null && !map.get(pocketCoverPath)) {
          failedPaths.push(pocketCoverPath);
        }

        if (failedPaths.length > 0 && !isRetry) {
          // Clear cache for failed paths and retry once
          console.warn("[DocumentPreview] Failed to sign", failedPaths.length, "paths, retrying…");
          clearSignedUrlCache(failedPaths);
          retryRef.current = true;
          signAndResolve(true);
          return;
        }

        setUrls(resolved);
        setPocketCoverUrl(
          pocketDirect ?? (pocketCoverPath ? map.get(pocketCoverPath) || "" : "")
        );
        setLoading(false);
      });
    };

    signAndResolve(false);
    return () => { cancelled = true; };
  }, [thumbnailPaths, pocketCoverPath]);

  // `pdfSources` can arrive either with already-signed URLs (live builder) or
  // persisted storage paths (placed-order snapshot). Resolve storage paths here
  // so saved customer/admin previews can render from the original PDF, not only
  // the thumbnail rasters.
  useEffect(() => {
    if (!pdfSources) {
      setResolvedPdfSources(undefined);
      return;
    }

    const resolveDirect = (p: string | undefined): string | null => {
      if (!p) return "";
      if (p.startsWith("data:") || p.startsWith("http://") || p.startsWith("https://")) return p;
      return null;
    };

    const uniquePaths = Array.from(new Set(
      pdfSources
        .map((source) => source?.url)
        .filter((url): url is string => !!url && resolveDirect(url) === null)
    ));

    if (uniquePaths.length === 0) {
      setResolvedPdfSources(pdfSources);
      return;
    }

    let cancelled = false;
    batchSignUrls(uniquePaths).then((map) => {
      if (cancelled) return;
      setResolvedPdfSources(
        pdfSources.map((source) => {
          if (!source) return null;
          const direct = resolveDirect(source.url);
          const signedUrl = direct ?? map.get(source.url);
          return signedUrl ? { ...source, url: signedUrl } : null;
        })
      );
    }).catch(() => {
      if (!cancelled) setResolvedPdfSources(pdfSources.map(() => null));
    });

    return () => { cancelled = true; };
  }, [pdfSources]);

  const handlePageChange = useCallback(
    (p: number) => setPage(Math.max(0, Math.min(p, thumbnailPaths.length - 1))),
    [setPage, thumbnailPaths.length]
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center" style={{ width, height }}>
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground/50" />
      </div>
    );
  }

  const commonProps = {
    urls,
    currentPage: page,
    onPageChange: handlePageChange,
    width,
    height,
    colorFlags,
    pageAspectRatio,
    effects,
    sectionTypes,
    duplexFlags,
    pageRoles,
    bleedFlags,
    pageLabels,
    pageColors,
    tabPositions,
  };

  // Ring binders use a completely separate renderer — never route through FlipBook
  if (productType === "ring_binder") {
    return (
      <RingBinderPreview
        {...commonProps}
        tabPositions={tabPositions}
        rawPaths={thumbnailPaths}
        pocketCoverUrl={pocketCoverUrl}
      />
    );
  }

  if (BOUND_TYPES.has(productType)) {
    return <FlipBook {...commonProps} bindingType={getBindingType(productType)} tabPositions={tabPositions} displayPageNumbers={displayPageNumbers} faceLabels={faceLabels} bindingEdge={bindingEdge} bindingArt={bindingArt} rawPaths={thumbnailPaths} pdfSources={resolvedPdfSources} />;
  }

  if (sheet3D) {
    return <Sheet3DPreview {...commonProps} kind={sheet3D} paperGsm={paperGsm} pdfSources={resolvedPdfSources} canvasSizeMm={canvasSizeMm} pdfSizeMm={pdfSizeMm} scaleMode={scaleMode} trimCrop={trimCrop} />;
  }

  // Business cards use the same LooseSheetsPreview renderer
  if (productType === "business_cards") {
    return <LooseSheetsPreview {...commonProps} pdfSources={resolvedPdfSources} canvasSizeMm={canvasSizeMm} pdfSizeMm={pdfSizeMm} scaleMode={scaleMode} trimCrop={trimCrop} />;
  }

  if (FOLD_TYPES.has(productType)) {
    return (
      <FoldPreview
        {...commonProps}
        foldType={productType as "bi_fold" | "tri_fold" | "z_fold" | "gate_fold"}
      />
    );
  }

  return <LooseSheetsPreview {...commonProps} pdfSources={resolvedPdfSources} canvasSizeMm={canvasSizeMm} pdfSizeMm={pdfSizeMm} scaleMode={scaleMode} trimCrop={trimCrop} />;
}
