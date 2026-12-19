/** What the print server reports when it builds a press sheet from artwork
 *  that arrived without bleed (pdf-server/app/services/mirror_bleed.py). */
export interface AutoBleedReport {
  applied?: boolean;
  mode?: string | null;
  bleed_mm?: number | null;
  pages?: number | null;
  pages_mirrored?: number | null;
  pages_with_bleed?: number | null;
  pages_skipped?: number | null;
  error?: string | null;
}

export interface AutoBleedNote {
  tone: "info" | "warning";
  text: string;
}

const mm = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)} mm`;
const pages = (n: number) => `${n} page${n === 1 ? "" : "s"}`;

/** One operator-facing line about bleed on an imposed sheet, or null when
 *  there is nothing worth saying (artwork had its own bleed, or the layout
 *  has no bleed at all). Display only. */
export function describeAutoBleed(report: AutoBleedReport | null | undefined): AutoBleedNote | null {
  if (!report) return null;
  if (report.error) {
    return {
      tone: "warning",
      text: "Bleed could not be added automatically, so this sheet uses the artwork as supplied. Check the edges before cutting.",
    };
  }
  const mirrored = Number(report.pages_mirrored ?? 0);
  const skipped = Number(report.pages_skipped ?? 0);
  if (!report.applied || mirrored < 1) {
    return skipped > 0
      ? { tone: "warning", text: `${pages(skipped)} had no bleed and could not be mirrored. Check the edges before cutting.` }
      : null;
  }
  const total = Number(report.pages ?? mirrored);
  const size = mm(Number(report.bleed_mm ?? 3));
  const scope = mirrored >= total ? "" : ` on ${mirrored} of ${pages(total)}`;
  const text = `Artwork had no bleed: ${size} mirrored bleed added${scope}. Trim size and artwork are unchanged.`;
  return skipped > 0
    ? { tone: "warning", text: `${text} ${pages(skipped)} could not be mirrored.` }
    : { tone: "info", text };
}
