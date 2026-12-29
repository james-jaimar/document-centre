const PT_TO_MM = 25.4 / 72;

/**
 * Scaling an upload to the chosen size rewrites the PDF, but rows saved before the
 * boxes were refreshed still describe the original page. Then only the saved page
 * size is true, and reading the boxes would frame the preview at the old size.
 */
export function hasStaleBoxes(preflight: unknown, pageWidthMm: unknown, pageHeightMm: unknown): boolean {
  const pf = (preflight ?? {}) as Record<string, any>;
  if (typeof pf.size_action !== "string" || !pf.size_action.startsWith("scaled_to_")) return false;
  const boxes = (pf.boxes ?? {}) as Record<string, unknown>;
  const box = [pf.trim_box_pt, boxes.TrimBox, boxes.CropBox, boxes.MediaBox].find((b) => Array.isArray(b) && b.length === 4) as number[] | undefined;
  const w = Number(pageWidthMm), h = Number(pageHeightMm);
  if (!box || !(w > 0) || !(h > 0)) return false;
  const bw = Math.abs(Number(box[2]) - Number(box[0])) * PT_TO_MM;
  const bh = Math.abs(Number(box[3]) - Number(box[1])) * PT_TO_MM;
  const near = (a: number, b: number) => Math.abs(a - b) <= 1.5;
  return !((near(bw, w) && near(bh, h)) || (near(bw, h) && near(bh, w)));
}
