// Font sign-off rules, shared by the storefront and order-engine so the
// screen and the server refuse the same files. Pure: no imports.
//
// The print server writes `fonts` (pdf-server/app/services/font_check.py);
// the customer's sign-off is stored beside it as `fonts_acceptance`.

export interface FontReport {
  checked?: boolean;
  source?: "pdf" | "office";
  status?: "ok" | "needs_acceptance" | "rejected";
  total?: number;
  /** Fonts with no usable match: the file is rejected. */
  missing?: string[];
  /** Fonts replaced by a look-alike: the customer must sign off. */
  converted?: Array<{ font: string; to: string }>;
  /** Fonts we held (or an exact-fit twin) and embedded quietly. */
  embedded_by_us?: string[];
  /** True for Word, Excel and PowerPoint uploads. */
  converted_document?: boolean;
}

export interface FontAcceptance {
  accepted_at: string;
  version: number;
}

/** Bump when the wording below changes, so earlier sign-offs are asked again. */
export const FONT_SIGN_OFF_VERSION = 1;

export const FONT_SIGN_OFF_TEXT =
  "I have checked every page of the preview. What I see on screen is exactly what will be printed, including any changed fonts, shifted text or moved pages.";

export type FontGateState = "ok" | "needs_acceptance" | "accepted" | "rejected";

type Preflight = Record<string, unknown> | null | undefined;

export function fontReportOf(preflight: Preflight): FontReport | null {
  const fonts = (preflight as { fonts?: unknown } | null | undefined)?.fonts;
  return fonts && typeof fonts === "object" ? (fonts as FontReport) : null;
}

/** Where one file stands. A file with no font report (images, files uploaded
 *  before font checking existed) passes. */
export function fontGateState(preflight: Preflight): FontGateState {
  const report = fontReportOf(preflight);
  if (!report) return "ok";
  if (report.status === "rejected") return "rejected";
  if (report.status !== "needs_acceptance") return "ok";
  const acceptance = (preflight as { fonts_acceptance?: FontAcceptance | null }).fonts_acceptance;
  const signed =
    !!acceptance && typeof acceptance.accepted_at === "string" && acceptance.accepted_at.length > 0 &&
    acceptance.version === FONT_SIGN_OFF_VERSION;
  return signed ? "accepted" : "needs_acceptance";
}

export interface FontGateDoc {
  file_name?: string | null;
  preflight_data?: unknown;
}

/** The reason these files cannot be ordered yet, or null when they can. */
export function fontBlocker(docs: FontGateDoc[]): string | null {
  const named = (list: FontGateDoc[]) => list.map((d) => d.file_name || "a file").join(", ");
  const states = docs.map((d) => ({ d, state: fontGateState(d.preflight_data as Preflight) }));
  const rejected = states.filter((s) => s.state === "rejected").map((s) => s.d);
  if (rejected.length) {
    return `${named(rejected)} cannot be printed because of missing fonts. Remove it and upload a PDF with the fonts embedded.`;
  }
  const waiting = states.filter((s) => s.state === "needs_acceptance").map((s) => s.d);
  if (waiting.length) {
    return `Please check the preview of ${named(waiting)} and tick the confirmation before ordering.`;
  }
  return null;
}

const list = (names: string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

export interface FontNotice {
  tone: "reject" | "confirm";
  title: string;
  lines: string[];
}

/** What to tell the customer about one file, or null when there is nothing
 *  to say. Display only. */
export function describeFonts(preflight: Preflight): FontNotice | null {
  const report = fontReportOf(preflight);
  if (!report) return null;
  const office = report.source === "office";

  if (report.status === "rejected") {
    const fonts = report.missing ?? [];
    const plural = fonts.length !== 1;
    if (report.checked === false) return {
      tone: "reject", title: "We couldn't check this file's fonts",
      lines: ["Open the document on your computer, save it as a PDF with fonts embedded and upload that PDF instead. We can't print it safely until its fonts have been checked."],
    };
    return {
      tone: "reject",
      title: "This file can't be printed as it is",
      lines: office
        ? [
            `It uses ${plural ? "the fonts" : "the font"} ${list(fonts)}, which we don't have and can't match, so the text would change when printed.`,
            "Open it on your computer, save it as a PDF (this includes your fonts) and upload the PDF instead.",
          ]
        : [
            `${plural ? "The fonts" : "The font"} ${list(fonts)} ${plural ? "are" : "is"} not included in this PDF and we can't match ${plural ? "them" : "it"}, so the text would change when printed.`,
            "Save the PDF again with fonts embedded and upload it again.",
          ],
    };
  }

  if (report.status !== "needs_acceptance") return null;
  const swaps = (report.converted ?? []).map((c) => `${c.font} → ${c.to}`);
  const lines: string[] = [];
  if (office) {
    lines.push("We converted this document to a print file. Line breaks and page breaks can move during conversion.");
  }
  if (swaps.length) {
    lines.push(
      office
        ? `We don't have ${swaps.length === 1 ? "this font" : "these fonts"}, so we used the closest match: ${swaps.join("; ")}.`
        : `${swaps.length === 1 ? "This font was" : "These fonts were"} not included in your PDF, so we used the closest match: ${swaps.join("; ")}. Letter shapes will look a little different.`,
    );
  }
  return {
    tone: "confirm",
    title: swaps.length ? "Fonts changed — please check the preview" : "Converted — please check the preview",
    lines,
  };
}
