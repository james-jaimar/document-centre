import { pdfjs } from "react-pdf";
import { applyPdfWorker } from "@/lib/pdfWorkerSetup";
import { getPdfBlob } from "@/lib/pdfBlobCache";
import { artworkRect } from "./sheet3d";
import type { PdfSource, TrimCrop, CanvasSize } from "@/components/preview/previewTypes";

applyPdfWorker(pdfjs);

/** Paint the printed face, not its bleed/crop marks, onto the selected sheet. */
export async function sheetTextureCanvas({ url, pdf, crop, size, mode, mono, paper, inset }: {
  url?: string; pdf?: PdfSource | null; crop?: TrimCrop; size: CanvasSize;
  mode: "fit" | "fill"; mono: boolean; paper: string; inset: boolean;
}) {
  const canvas = document.createElement("canvas");
  const scale = 1600 / Math.max(size.widthMm, size.heightMm);
  canvas.width = Math.round(size.widthMm * scale);
  canvas.height = Math.round(size.heightMm * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Unable to render artwork");
  ctx.fillStyle = paper; ctx.fillRect(0, 0, canvas.width, canvas.height);
  let source: HTMLCanvasElement | HTMLImageElement | undefined;
  let sourceCrop: TrimCrop | undefined;
  if (pdf) {
    const bytes = await getPdfBlob(pdf.cacheKey ?? pdf.url, pdf.url);
    const task = pdfjs.getDocument({ data: bytes.slice(0) });
    const doc = await task.promise;
    try {
      const page = await doc.getPage(pdf.pageNumber);
      const unit = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(4, 2000 / Math.max(unit.width, unit.height)) });
      const raster = document.createElement("canvas");
      raster.width = Math.round(viewport.width); raster.height = Math.round(viewport.height);
      const context = raster.getContext("2d");
      if (!context) throw new Error("Unable to render PDF");
      await page.render({ canvas: raster, canvasContext: context, viewport }).promise;
      source = raster; sourceCrop = crop;
    } finally { await doc.destroy(); }
  } else if (url) {
    const img = new Image(); img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("Artwork image unavailable")); img.src = url; });
    source = img; // Server thumbnails already use the artwork box; never crop twice.
  }
  if (source) {
    const c = sourceCrop ?? { left: 0, top: 0, width: 1, height: 1 };
    const sw = source.width * c.width, sh = source.height * c.height;
    const margin = inset ? canvas.width * 0.03 : 0;
    const r = artworkRect(sw, sh, canvas.width - margin * 2, canvas.height - margin * 2, mode);
    ctx.filter = mono ? "grayscale(1)" : "none";
    ctx.save(); ctx.beginPath(); ctx.rect(margin, margin, canvas.width - margin * 2, canvas.height - margin * 2); ctx.clip();
    ctx.drawImage(source, c.left * source.width, c.top * source.height, sw, sh, r.x + margin, r.y + margin, r.width, r.height);
    ctx.restore();
  }
  return canvas;
}