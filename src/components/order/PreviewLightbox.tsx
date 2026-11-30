import { useEffect, useState, useCallback } from "react";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import DocumentPreview from "@/components/preview/DocumentPreview";
import type { DocumentPreviewProps } from "@/components/preview/DocumentPreview";
import type { ProductPreviewType } from "@/components/preview/previewTypes";
import { ringTotalViews, stepRingView } from "@/lib/preview/ringBinderModel";

type ExtraProps = Omit<DocumentPreviewProps, "thumbnailPaths" | "productType" | "width" | "height" | "currentPage" | "onPageChange">;

interface PreviewLightboxProps extends Partial<ExtraProps> {
  thumbnailPaths: string[];
  initialPage?: number;
  productType?: ProductPreviewType;
  onClose: (page: number) => void;
}

const BOUND_TYPES = new Set([
  "wire_bound", "comb_bound", "saddle_stitched", "perfect_bound",
]);

export default function PreviewLightbox({
  thumbnailPaths,
  initialPage = 0,
  productType = "loose_sheets",
  onClose,
  ...extraProps
}: PreviewLightboxProps) {
  const [page, setPage] = useState(initialPage);
  // Track the window so fullscreen follows browser resizes and zoom.
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const isRingBinder = productType === "ring_binder";
  const pdfSources = (extraProps as any).pdfSources as unknown[] | undefined;
  const pdfPageCount = pdfSources?.length ?? 0;
  const pageCount = Math.max(thumbnailPaths.length, pdfPageCount);
  const safeThumbnailPaths =
    thumbnailPaths.length >= pageCount
      ? thumbnailPaths
      : Array.from({ length: pageCount }, (_, i) => thumbnailPaths[i] ?? "");

  // Ring binder uses the shared sheet-flip view model: total navigable views
  // depend on the physical sequence length (closed + open turns).
  const total = isRingBinder
    ? ringTotalViews(pageCount)
    : pageCount;

  // Customer-facing counter: ignore synthetic blank-back / tab / insert faces
  // (those have a null entry in displayPageNumbers). Falls back to the raw
  // total when no displayPageNumbers were supplied.
  const displayPageNumbers = (extraProps as any).displayPageNumbers as
    | (number | null)[]
    | undefined;
  const faceLabels = (extraProps as any).faceLabels as string[] | undefined;
  const contentTotal =
    displayPageNumbers && !isRingBinder
      ? displayPageNumbers.filter((n) => n !== null).length
      : total;
  const currentDisplayNum =
    displayPageNumbers && !isRingBinder ? displayPageNumbers[page] ?? null : null;
  const currentFaceLabel =
    faceLabels && !isRingBinder ? faceLabels[page] : undefined;

  const step = BOUND_TYPES.has(productType) ? 2 : 1;
  // Folded leaflets are one interactive 3D sheet: no page arrows or counter.
  const isFold = ["bi_fold", "tri_fold", "z_fold", "gate_fold"].includes(productType);
  const is3DSheet = !!extraProps.sheet3D;
  const showPager = total > 1 && !isFold && !is3DSheet;

  const goNext = useCallback(() => {
    if (isRingBinder) {
      setPage((p) => stepRingView(p, pageCount, 1));
    } else {
      setPage((p) => Math.min(p + step, total - 1));
    }
  }, [isRingBinder, pageCount, step, total]);

  const goPrev = useCallback(() => {
    if (isRingBinder) {
      setPage((p) => stepRingView(p, pageCount, -1));
    } else {
      setPage((p) => Math.max(p - step, 0));
    }
  }, [isRingBinder, pageCount, step]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose(page);
      if (!is3DSheet && e.key === "ArrowRight") goNext();
      if (!is3DSheet && e.key === "ArrowLeft") goPrev();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose, goNext, goPrev, page, is3DSheet]);

  if (total === 0 && !isFold) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/70 backdrop-blur-sm"
      onClick={() => onClose(page)}
    >
      <Button variant="outline" size="icon"
        onClick={() => onClose(page)}
        className="absolute top-4 right-4 z-10 h-10 w-10"
        aria-label="Close fullscreen preview"
      >
        <X className="h-5 w-5" />
      </Button>

      {showPager && (
        <button
          onClick={(e) => { e.stopPropagation(); goPrev(); }}
          disabled={page === 0}
          className={cn(
            "absolute left-4 h-12 w-12 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10",
            page === 0 && "opacity-30 cursor-not-allowed"
          )}
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
      )}

      <div onClick={(e) => e.stopPropagation()} className={cn("flex items-center justify-center", (isFold || is3DSheet) && "bg-background")}>
        <DocumentPreview
          thumbnailPaths={safeThumbnailPaths}
          productType={productType}
          width={viewport.w * (isFold ? 0.9 : 0.95)}
          height={viewport.h * (isFold ? 0.88 : 0.92)}
          currentPage={page}
          onPageChange={setPage}
          {...extraProps}
        />
      </div>

      {showPager && (
        <button
          onClick={(e) => { e.stopPropagation(); goNext(); }}
          disabled={page === total - 1}
          className={cn(
            "absolute right-4 h-12 w-12 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10",
            page === total - 1 && "opacity-30 cursor-not-allowed"
          )}
        >
          <ChevronRight className="h-6 w-6" />
        </button>
      )}

      {showPager && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 bg-black/50 text-white text-sm px-4 py-1.5 rounded-full">
          {currentDisplayNum !== null
            ? `${currentDisplayNum} / ${contentTotal}`
            : currentFaceLabel
              ? `${currentFaceLabel} · ${contentTotal} pages`
              : `${contentTotal} pages`}
        </div>
      )}
    </div>
  );
}
