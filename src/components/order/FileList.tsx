import type { Tables } from "@/integrations/supabase/types";
import { FileText, Loader2, AlertCircle, CheckCircle2, RefreshCw, Trash2, Eye, Wand2, Crop } from "lucide-react";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { useSignedThumbnailUrl } from "@/lib/thumbnailUtils";
import { useMeasurementUnit } from "@/hooks/useMeasurementUnit";
import { Checkbox } from "@/components/ui/checkbox";
import {
  FONT_SIGN_OFF_TEXT,
  describeFonts,
  fontGateState,
} from "../../../supabase/functions/order-engine/font-gate";

type Document = Tables<"documents">;

interface FileListProps {
  documents: Document[];
  selectedDocId: string | null;
  onSelect: (id: string) => void;
  onReprocess?: (doc: { id: string; file_path: string; file_name: string }) => Promise<void>;
  onRerenderGaps?: (doc: {
    id: string;
    backend_asset_id: string | null;
    preflight_data: unknown;
  }) => Promise<void>;
  onDelete?: (docId: string) => Promise<void>;
  /** Re-open the poster image crop editor for an existing image-backed doc. */
  onEditPosterImage?: (doc: { id: string; preflight_data: unknown }) => Promise<void> | void;
  /**
   * Doc IDs whose effective paper size differs from the rest of the print
   * job (or the session lock). Surfaced as an inline ⚠ warning chip.
   */
  mismatchDocIds?: Set<string>;
  /** Record (or withdraw) the customer's sign-off on a converted file. */
  onAcceptFonts?: (docId: string, accepted: boolean) => Promise<void>;
}

function ThumbnailImage({ storagePath, className }: { storagePath: string; className?: string }) {
  const url = useSignedThumbnailUrl(storagePath);
  if (!url) return <FileText className="h-4 w-4 text-muted-foreground" />;
  return <img src={url} alt="" className={cn("h-full w-full object-contain", className)} />;
}

export default function FileList({
  documents,
  selectedDocId,
  onSelect,
  onReprocess,
  onRerenderGaps,
  onDelete,
  onEditPosterImage,
  mismatchDocIds,
  onAcceptFonts,
}: FileListProps) {
  const [signingIds, setSigningIds] = useState<Set<string>>(new Set());
  const handleAcceptFonts = async (docId: string, accepted: boolean) => {
    if (!onAcceptFonts || signingIds.has(docId)) return;
    setSigningIds((prev) => new Set(prev).add(docId));
    try {
      await onAcceptFonts(docId, accepted);
    } finally {
      setSigningIds((prev) => {
        const next = new Set(prev);
        next.delete(docId);
        return next;
      });
    }
  };
  const { fmtSize } = useMeasurementUnit();
  const [reprocessingIds, setReprocessingIds] = useState<Set<string>>(new Set());
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  const [recoveringIds, setRecoveringIds] = useState<Set<string>>(new Set());

  const handleDelete = async (doc: Document) => {
    if (!onDelete || deletingIds.has(doc.id)) return;
    if (!window.confirm(`Delete "${doc.file_name}"? This cannot be undone.`)) return;
    setDeletingIds((prev) => new Set(prev).add(doc.id));
    try {
      await onDelete(doc.id);
    } finally {
      setDeletingIds((prev) => {
        const next = new Set(prev);
        next.delete(doc.id);
        return next;
      });
    }
  };

  const handleReprocess = async (doc: Document) => {
    if (!onReprocess || reprocessingIds.has(doc.id)) return;
    setReprocessingIds((prev) => new Set(prev).add(doc.id));
    try {
      await onReprocess({ id: doc.id, file_path: doc.file_path, file_name: doc.file_name });
    } finally {
      setReprocessingIds((prev) => {
        const next = new Set(prev);
        next.delete(doc.id);
        return next;
      });
    }
  };

  const handleRerenderGaps = async (doc: Document) => {
    if (!onRerenderGaps || recoveringIds.has(doc.id)) return;
    setRecoveringIds((prev) => new Set(prev).add(doc.id));
    try {
      await onRerenderGaps({
        id: doc.id,
        backend_asset_id: doc.backend_asset_id,
        preflight_data: doc.preflight_data,
      });
    } finally {
      setRecoveringIds((prev) => {
        const next = new Set(prev);
        next.delete(doc.id);
        return next;
      });
    }
  };

  return (
    <div className="space-y-2">
      {documents.map((doc) => {
        const isReady = doc.document_status === "ready";
        const isError = doc.document_status === "error";
        const preflight = (doc.preflight_data as Record<string, any> | null) ?? null;
        const awaitingReview = !!preflight?.awaiting_review;
        const isProcessing = !isReady && !isError && !awaitingReview;
        const thumbnails = Array.isArray(doc.thumbnail_urls) ? (doc.thumbnail_urls as string[]) : [];
        const hasThumbnails = thumbnails.length > 0;
        const isReprocessing = reprocessingIds.has(doc.id);
        const isRecovering = recoveringIds.has(doc.id);
        const thumbnailGaps: number[] = Array.isArray(preflight?.thumbnail_gaps)
          ? (preflight.thumbnail_gaps as number[])
          : [];
        const hasGaps = thumbnailGaps.length > 0;
        const hasSizeMismatch = !!mismatchDocIds?.has(doc.id);
        const isPosterImage = !!preflight?.poster_image?.source_storage_path;
        const fontState = fontGateState(preflight);
        const fontNotice = describeFonts(preflight);
        const fontsRejected = fontState === "rejected";

        return (
          <div key={doc.id} className="space-y-1.5">
          <div
            onClick={() => isReady && onSelect(doc.id)}
            className={cn(
              "flex items-center gap-2 rounded-xl border p-2 transition-all",
              selectedDocId === doc.id
                ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                : "border-border/60 hover:border-primary/30 cursor-pointer",
              !isReady && "opacity-60 cursor-default"
            )}
          >
            <div className="h-9 w-7 bg-muted flex items-center justify-center shrink-0 overflow-hidden border border-border/40">
              {hasThumbnails ? (
                <ThumbnailImage storagePath={thumbnails[0]} />
              ) : (
                <FileText className="h-4 w-4 text-muted-foreground" />
              )}
            </div>

            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-foreground truncate">
                {doc.file_name}
              </p>
              <div className="flex items-center gap-2 mt-0.5">
                {doc.page_count && (
                  <span className="text-xs text-muted-foreground">
                    {doc.page_count} {doc.page_count === 1 ? "page" : "pages"}
                  </span>
                )}
                {doc.page_width_mm && doc.page_height_mm && (
                  <span className="text-xs text-muted-foreground">
                    {fmtSize(Number(doc.page_width_mm), Number(doc.page_height_mm))}
                  </span>
                )}
                {awaitingReview && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-warning bg-warning/10 px-1.5 py-0.5 rounded">
                    <Eye className="h-3 w-3" />
                    Review needed
                  </span>
                )}
                {hasGaps && (
                  <span
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-warning bg-warning/10 px-1.5 py-0.5 rounded"
                    title={`Missing pages: ${thumbnailGaps.join(", ")}`}
                  >
                    <AlertCircle className="h-3 w-3" />
                    {thumbnailGaps.length} page{thumbnailGaps.length === 1 ? "" : "s"} missing
                  </span>
                )}
                {hasSizeMismatch && (
                  <span
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-warning bg-warning/10 px-1.5 py-0.5 rounded"
                    title="This file's paper size differs from the rest of your print job"
                  >
                    <AlertCircle className="h-3 w-3" />
                    size mismatch
                  </span>
                )}
              </div>
            </div>

            <div className="shrink-0 flex items-center gap-1">
              {isPosterImage && onEditPosterImage && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void onEditPosterImage({ id: doc.id, preflight_data: doc.preflight_data });
                  }}
                  className="h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                  title="Re-crop image"
                >
                  <Crop className="h-3.5 w-3.5" />
                </button>
              )}
              {onDelete && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(doc);
                  }}
                  disabled={deletingIds.has(doc.id)}
                  className="h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
                  title="Delete file"
                >
                  <Trash2 className={cn("h-3.5 w-3.5", deletingIds.has(doc.id) && "animate-pulse")} />
                </button>
              )}
              {hasGaps && onRerenderGaps && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRerenderGaps(doc);
                  }}
                  disabled={isRecovering}
                  className="h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-warning hover:bg-warning/10 transition-colors disabled:opacity-50"
                  title="Re-render missing pages"
                >
                  <Wand2 className={cn("h-3.5 w-3.5", isRecovering && "animate-pulse")} />
                </button>
              )}
              {isReady && !hasThumbnails && onReprocess && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleReprocess(doc);
                  }}
                  disabled={isReprocessing}
                  className="h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                  title="Reprocess PDF"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", isReprocessing && "animate-spin")} />
                </button>
              )}
              {isProcessing || isReprocessing || isRecovering ? (
                <Loader2 className="h-4 w-4 text-muted-foreground animate-spin" />
              ) : isError || fontsRejected ? (
                <AlertCircle className="h-4 w-4 text-destructive" />
              ) : awaitingReview || fontState === "needs_acceptance" ? (
                <Eye className="h-4 w-4 text-warning" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-primary" />
              )}
            </div>
          </div>
          {fontNotice && (
            <div
              role={fontNotice.tone === "reject" ? "alert" : undefined}
              className={cn(
                "rounded-xl border p-2.5 text-xs space-y-1.5",
                fontNotice.tone === "reject"
                  ? "border-destructive/40 bg-destructive/5 text-foreground"
                  : "border-warning/40 bg-warning/10 text-foreground",
              )}
            >
              <p className="font-semibold flex items-center gap-1.5">
                {fontNotice.tone === "reject" ? (
                  <AlertCircle className="h-3.5 w-3.5 text-destructive shrink-0" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-warning shrink-0" />
                )}
                {fontNotice.title}
              </p>
              {fontNotice.lines.map((line) => (
                <p key={line} className="text-muted-foreground">{line}</p>
              ))}
              {fontNotice.tone === "confirm" && (
                <label className="flex items-start gap-2 pt-1 cursor-pointer">
                  <Checkbox
                    className="mt-0.5"
                    checked={fontState === "accepted"}
                    disabled={!onAcceptFonts || !isReady || signingIds.has(doc.id)}
                    onCheckedChange={(value) => void handleAcceptFonts(doc.id, value === true)}
                  />
                  <span className="font-medium">{FONT_SIGN_OFF_TEXT}</span>
                </label>
              )}
              {fontNotice.tone === "confirm" && !isReady && (
                <p className="text-muted-foreground">You can confirm once the preview has finished loading.</p>
              )}
            </div>
          )}
          </div>
        );
      })}

      {documents.length === 0 && (
        <div className="text-center py-6 text-muted-foreground">
          <FileText className="h-7 w-7 mx-auto mb-2 opacity-40" />
          <p className="text-sm">No files uploaded yet</p>
        </div>
      )}
    </div>
  );
}
