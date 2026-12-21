/**
 * Per-copy weights read from the customer's chosen option slugs
 * (`spec.selected_options`). Pure so it can be unit-tested.
 * Values are for an A4 copy and scale by trim area.
 */
import { gsmFromSlug, sheetWeightGrams } from "@/lib/weightCalculation";

const A4_AREA = 210 * 297;

function opt(selected: Record<string, unknown> | null | undefined, ...keys: string[]): string {
  for (const k of keys) {
    const v = selected?.[k];
    if (typeof v === "string" && v.trim()) return v.trim().toLowerCase();
  }
  return "";
}

/** Body paper gsm from the "Paper Stock" option, or null when not chosen. */
export function paperGsmFromOptions(selected: Record<string, unknown> | null | undefined): number | null {
  const slug = opt(selected, "Paper Stock", "paper_stock", "paper");
  return slug ? gsmFromSlug(slug) : null;
}

/** Binding element weight per copy, grams. */
export function bindingGramsFromOptions(
  selected: Record<string, unknown> | null | undefined,
  widthMm: number,
  heightMm: number,
): number {
  const slug = opt(selected, "Binding", "binding");
  if (!slug || slug.includes("none")) return 0;
  const scale = (widthMm * heightMm) / A4_AREA;
  const ring = slug.match(/ring-binder-(\d+)/);
  if (ring) return 300 + Number(ring[1]) * 2; // board binder + mechanism
  if (slug.startsWith("wire")) return 8 * scale;
  if (slug.startsWith("spiral")) return 18 * scale;
  if (slug.startsWith("comb")) return 15 * scale;
  if (slug.startsWith("perf")) return 4 * scale; // hot-melt glue
  if (slug.includes("saddle") || slug.includes("staple")) return 1;
  return 10 * scale;
}

/** Non-body cover weight per copy, grams (front + back where the option implies both). */
export function coverGramsFromOptions(
  selected: Record<string, unknown> | null | undefined,
  widthMm: number,
  heightMm: number,
): number {
  const sheet = (gsm: number) => sheetWeightGrams(widthMm, heightMm, gsm);
  const PVC_GSM = 280; // ~200 micron PVC/acetate
  const BOARD_GSM = 300; // leatherboard / card backing

  // Perfect-bound wrap: one sheet ≈ two trim panels (+ spine, ignored).
  const coverStock = opt(selected, "Cover Stock");
  let grams = coverStock ? 2 * sheet(gsmFromSlug(coverStock)) : 0;

  const covers = opt(selected, "Covers", "covers");
  const hasFront = /(front|acetate|pvc)/.test(covers);
  // Clear front sheet add-on, unless the cover already has a clear front.
  const frontSheet = opt(selected, "Clear Front Sheet", "clear_front_sheet");
  if (frontSheet && !frontSheet.includes("none") && !hasFront) grams += sheet(PVC_GSM);
  if (!covers || covers === "cover-none" || covers === "printed-cover-body") return grams;

  const hasBack = /back/.test(covers);
  if (hasFront || hasBack) {
    // PVC/acetate front (if any) always ships with a board back.
    if (hasFront) grams += sheet(PVC_GSM);
    return grams + sheet(BOARD_GSM);
  }
  // Card / printed covers: front and back sheets at the named gsm.
  return grams + 2 * sheet(gsmFromSlug(covers));
}
