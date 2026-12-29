import type { CanvasSize, PdfSource, TrimCrop } from "@/components/preview/previewTypes";
import { getTargetDimensions } from "@/lib/paperSizes";
import { resolveJobSize } from "./jobSize";
import { hasStaleBoxes } from "./staleBoxes";

export interface PreviewSourceDocument {
  id?: string | null;
  order_item_id?: string | null;
  file_path?: string | null;
  storage_path?: string | null;
  page_count?: number | null;
  page_width_mm?: number | null;
  page_height_mm?: number | null;
  preflight_data?: unknown;
  thumbnail_urls?: unknown;
  sort_order?: number | null;
}

export interface PreviewFallback {
  thumbnails: string[];
  pdfSources: PdfSource[];
  pdfSizeMm?: { widthMm: number; heightMm: number };
  canvasSizeMm?: CanvasSize;
  pageAspectRatio?: number;
  trimCrop?: TrimCrop;
}

const PT_TO_MM = 25.4 / 72;

const asPreflight = (doc: PreviewSourceDocument): Record<string, any> =>
  (doc.preflight_data as Record<string, any> | null) ?? {};

const processedPathFor = (doc: PreviewSourceDocument) => {
  const processed = asPreflight(doc).processed_file_path as string | undefined;
  return processed || doc.file_path || doc.storage_path || null;
};

const getTrimBox = (doc: PreviewSourceDocument): number[] | undefined => {
  const preflight = asPreflight(doc);
  if (hasStaleBoxes(preflight, doc.page_width_mm, doc.page_height_mm)) return undefined;
  const trimBox = preflight.trim_box_pt as number[] | undefined;
  if (trimBox?.length === 4) return trimBox;
  const boxes = preflight.boxes as Record<string, number[]> | undefined;
  const boxed = boxes?.TrimBox ?? boxes?.CropBox;
  return boxed?.length === 4 ? boxed : undefined;
};

const trimSizeMm = (trimBox: number[]) => ({
  widthMm: Math.abs(trimBox[2] - trimBox[0]) * PT_TO_MM,
  heightMm: Math.abs(trimBox[3] - trimBox[1]) * PT_TO_MM,
});

const getPdfSizeMm = (doc: PreviewSourceDocument) => {
  const trimBox = getTrimBox(doc);
  if (trimBox) {
    const size = trimSizeMm(trimBox);
    if (size.widthMm > 0 && size.heightMm > 0) return size;
  }
  const widthMm = Number(doc.page_width_mm ?? 0);
  const heightMm = Number(doc.page_height_mm ?? 0);
  return widthMm > 0 && heightMm > 0 ? { widthMm, heightMm } : undefined;
};

const getTrimCrop = (doc: PreviewSourceDocument): TrimCrop | undefined => {
  const trimBox = getTrimBox(doc);
  if (!trimBox) return undefined;
  const boxes = asPreflight(doc).boxes as Record<string, number[]> | undefined;
  const mediaBox = boxes?.MediaBox;
  if (!mediaBox || mediaBox.length !== 4) return undefined;

  const mediaWmm = Math.abs(mediaBox[2] - mediaBox[0]) * PT_TO_MM;
  const mediaHmm = Math.abs(mediaBox[3] - mediaBox[1]) * PT_TO_MM;
  if (!mediaWmm || !mediaHmm) return undefined;

  const { widthMm: trimW, heightMm: trimH } = trimSizeMm(trimBox);
  if (mediaWmm - trimW < 1 && mediaHmm - trimH < 1) return undefined;

  // No page_width_mm-based "already trimmed" guard — that value is
  // preflight-derived from the TrimBox and does not describe the rendered
  // PDF's MediaBox. The `mediaBox - trim < 1mm` early-out above already
  // covers files that are genuinely at TrimBox size.

  const left = (Math.min(trimBox[0], trimBox[2]) * PT_TO_MM) / mediaWmm;
  const top = 1 - (Math.max(trimBox[1], trimBox[3]) * PT_TO_MM) / mediaHmm;
  return { left, top, width: trimW / mediaWmm, height: trimH / mediaHmm };
};

export function sourceDocumentsForJob(job: any, sourceDocuments: PreviewSourceDocument[] = []) {
  const sourceOrderItemId = job?.configuration?.source_order_item_id as string | undefined;
  const matches = sourceOrderItemId
    ? sourceDocuments.filter((doc) => doc.order_item_id === sourceOrderItemId)
    : [];

  if (matches.length > 0) {
    return matches
      .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));
  }

  const sourceAssets = job?.configuration?.source_assets;
  if (!Array.isArray(sourceAssets)) return [];
  const snapshotDocs = Array.isArray(job?.product_snapshot?.documents)
    ? job.product_snapshot.documents
    : [];
  return sourceAssets
    .filter((asset: any) => typeof asset?.storage_path === "string" && asset.storage_path.length > 0)
    .map((asset: any, index: number) => ({
      file_path: asset.storage_path,
      storage_path: asset.storage_path,
      page_count: Number(asset.page_count ?? 0),
      page_width_mm: Number(snapshotDocs[index]?.page_width_mm ?? 0) || null,
      page_height_mm: Number(snapshotDocs[index]?.page_height_mm ?? 0) || null,
      sort_order: index,
    }))
    .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));
}

export function buildPreviewFallback(sourceDocuments: PreviewSourceDocument[] = []): PreviewFallback {
  const thumbnails: string[] = [];
  const pdfSources: PdfSource[] = [];

  sourceDocuments.forEach((doc) => {
    const pageCount = Math.max(0, Number(doc.page_count ?? 0));
    const thumbs = Array.isArray(doc.thumbnail_urls) ? (doc.thumbnail_urls as string[]) : [];
    thumbnails.push(...thumbs);

    const path = processedPathFor(doc);
    if (!path || pageCount <= 0) return;
    for (let page = 1; page <= pageCount; page += 1) {
      pdfSources.push({ url: path, pageNumber: page, cacheKey: path });
    }
  });

  const firstDoc = sourceDocuments[0];
  const pdfSizeMm = firstDoc ? getPdfSizeMm(firstDoc) : undefined;
  return {
    thumbnails,
    pdfSources,
    pdfSizeMm,
    canvasSizeMm: pdfSizeMm,
    pageAspectRatio: pdfSizeMm ? pdfSizeMm.widthMm / pdfSizeMm.heightMm : undefined,
    trimCrop: firstDoc ? getTrimCrop(firstDoc) : undefined,
  };
}
const BOUND_PREVIEWS = new Set(["wire_bound", "comb_bound", "saddle_stitched", "perfect_bound", "ring_binder"]);

/**
 * A bound document is produced at its chosen size, so its pages are framed with that
 * size (turned to match the artwork) rather than with one PDF's own page boxes.
 */
export function chosenPageSizeMm(job: any, previewType: string, pdfSizeMm?: CanvasSize | null): CanvasSize | undefined {
  if (!BOUND_PREVIEWS.has(previewType)) return undefined;
  const resolved = resolveJobSize(job, job?.configuration ?? {});
  let w = Number(resolved?.width_mm) || 0, h = Number(resolved?.height_mm) || 0;
  if (!(w > 0 && h > 0)) {
    const chosen = Array.isArray(job?.product_snapshot?.selected_options)
      ? job.product_snapshot.selected_options.find((o: any) => /size/i.test(String(o?.name ?? "")))
      : null;
    const known = [chosen?.slug, chosen?.label, resolved?.label]
      .map((v) => (typeof v === "string" && v.trim() ? getTargetDimensions(v.trim()) : null))
      .find(Boolean);
    if (!known) return undefined;
    w = known.widthMm; h = known.heightMm;
  }
  const artworkLandscape = pdfSizeMm ? pdfSizeMm.widthMm > pdfSizeMm.heightMm : w > h;
  return (w > h) === artworkLandscape ? { widthMm: w, heightMm: h } : { widthMm: h, heightMm: w };
}
