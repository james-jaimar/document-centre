import { useState, useMemo, useRef, useEffect } from "react";
import type { Tables } from "@/integrations/supabase/types";
import { Button } from "@/components/ui/button";
import { composePanelImages, resolveUrls } from "@/lib/thumbnailUtils";
import { getDownloadUrls } from "@/lib/s3Storage";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import {
  ChevronsLeft,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  FileText,
  Maximize2,
  Box,
} from "lucide-react";
import PreviewLightbox from "@/components/order/PreviewLightbox";
import DocumentPreview from "@/components/preview/DocumentPreview";
import ScaleModeToggle from "@/components/preview/ScaleModeToggle";
import type { ProductPreviewType, PreviewEffects, TabPosition } from "@/components/preview/previewTypes";
import { TAB_COLORS } from "@/components/preview/previewTypes";
import { ringTotalViews, resolveRingView, stepRingView } from "@/lib/preview/ringBinderModel";
import { sortSectionsByRole } from "@/lib/orders/sectionOrdering";
import PerfectBoundBook3D from "@/components/preview/PerfectBoundBook3D";
import { calculateSpine } from "@/lib/perfectBinding/spine";
import { perfectBodyLayout } from "@/lib/perfectBinding/bodyLayout";
import { rightHandStartBlanks } from "@/lib/orders/rightHandStarts";

type Document = Tables<"documents">;
type DocumentSection = Tables<"document_sections">;

interface PreviewPanelProps {
  documents: Document[];
  sections: DocumentSection[];
  productType?: ProductPreviewType;
  effects?: PreviewEffects;
  bindingEdge?: "left" | "top";
  /** Selected binding option's method + colour, drives spine artwork. */
  bindingArt?: { method: "spiral" | "comb" | "twin_loop"; color: string };
  /** Selected paper/canvas size in mm (from Document Size option) */
  canvasSizeMm?: { widthMm: number; heightMm: number };
  /** Fit/fill scale mode for the PDF-on-canvas preview */
  scaleMode?: "fit" | "fill";
  /** Callback when the user toggles fit/fill */
  onScaleModeChange?: (mode: "fit" | "fill") => void;
  /** Product family slug — used to determine fit/fill toggle eligibility */
  productFamilySlug?: string;
  /** Body paper weight, drives the perfect-bound spine width. */
  paperGsm?: number | null;
  /** Title printed on the spine of perfect-bound books. */
  bookTitle?: string;
  insideOnly?: boolean;
}

interface PageInfo {
  thumbnailUrl: string;
  pageIndex: number;
  documentName: string;
  section?: DocumentSection;
  isColor: boolean;
  label?: string;
  color?: string;
  /** S3 key of the source PDF (for inline PDF rendering) */
  filePath?: string;
}

const SECTION_LABELS: Record<string, string> = {
  front_cover: "Front Cover",
  back_cover: "Back Cover",
  body: "Body",
  insert: "Insert",
  tab: "Tab",
};

/** Product-aware section label overrides */
const PRODUCT_SECTION_LABELS: Record<string, Record<string, string>> = {
  posters: { front_cover: "Poster" },
  flyers: { front_cover: "Front", back_cover: "Back" },
  business_cards: { front_cover: "Front", back_cover: "Back" },
  "business-cards": { front_cover: "Front", back_cover: "Back" },
};

function getSectionLabel(sectionType: string, productFamilySlug?: string): string {
  if (productFamilySlug && PRODUCT_SECTION_LABELS[productFamilySlug]?.[sectionType]) {
    return PRODUCT_SECTION_LABELS[productFamilySlug][sectionType];
  }
  return SECTION_LABELS[sectionType] ?? sectionType;
}

const BOUND_TYPES = new Set([
  "wire_bound", "comb_bound", "saddle_stitched", "perfect_bound", "ring_binder",
]);



const FOLD_TYPES = new Set([
  "bi_fold", "tri_fold", "z_fold", "gate_fold",
]);

/**
 * Build a page sequence respecting physical sheet boundaries.
 *
 * PHYSICAL RULE: A tab or insert is a physical sheet. It can only begin
 * after the preceding sheet is complete. For simplex pages, every printed
 * page has a natural reverse face (blank_back). So the order is always:
 *
 *   body page N  →  blank_back (simplex reverse)  →  tab/insert sheet
 *
 * For duplex, two content pages share one sheet, and anchors are snapped
 * to sheet boundaries so tabs/inserts start at the next physical sheet.
 *
 * This function builds the sequence in one pass — no post-processing
 * alignment is needed or should be added.
 */
/**
 * Build the physical face sequence, placing tabs/inserts at the next
 * available RIGHT-hand slot after their anchor page.
 *
 * With react-pageflip's showCover={true}, index 0 is a solo right page,
 * then spreads follow as [1,2], [3,4], etc.  Even indices = RIGHT.
 *
 * Rule: a tab or insert ALWAYS starts on a right-hand page (even index).
 * If the anchor page's faces end on an odd index, the divider waits in a
 * pending queue and is flushed as soon as the next body face restores
 * even parity.  No post-processing alignment pass is needed.
 */
function buildPageSequence(
  sections: DocumentSection[],
  documents: Document[],
  isBound: boolean,
  productType?: ProductPreviewType,
  rightStarts = false,
): PageInfo[] {
  if (productType === "perfect_bound") {
    return perfectBodyLayout(sections, documents).map((face) => {
      const section = face.section;
      if (face.kind === "blank") return { thumbnailUrl: "", pageIndex: -1, documentName: "Blank page", isColor: false, section: { ...section, section_type: "body" } };
      if (face.kind === "insert") return { thumbnailUrl: "", pageIndex: face.back ? -1 : 0, documentName: "Insert sheet", isColor: true, section, color: face.color };
      const doc = documents.find((d) => d.id === section.document_id);
      const thumbnails = Array.isArray(doc?.thumbnail_urls) ? doc.thumbnail_urls as string[] : [];
      return { thumbnailUrl: thumbnails[face.page] ?? "", pageIndex: face.page, documentName: doc?.file_name ?? "Body", section, isColor: section.is_color, filePath: doc ? (doc.preflight_data as { processed_file_path?: string } | null)?.processed_file_path ?? doc.file_path : null };
    });
  }
  // Saddle-stitched booklets are always duplex — skip blank_back injection
  const forceDuplex = productType === "saddle_stitched";
  const rightStartBlanks = rightStarts && isBound && !forceDuplex ? rightHandStartBlanks(sections, documents, productType === "ring_binder") : new Set<string>();
  // Sort by role so Front Cover always renders before Body, regardless of
  // the order the user added them in Step 1.
  const orderedSections = sortSectionsByRole(sections);
  const bodySections = orderedSections.filter(
    (s) => s.section_type !== "tab" && s.section_type !== "insert"
  );
  const anchoredSections = orderedSections.filter(
    (s) => s.section_type === "tab" || s.section_type === "insert"
  );

  // Build anchor map keyed by body-page number (no snapping — parity
  // is handled by the pending-queue flush below)
  const anchorMap = new Map<number, DocumentSection[]>();
  for (const s of anchoredSections) {
    const anchor = s.page_range_start ?? 0;
    const list = anchorMap.get(anchor) || [];
    list.push(s);
    anchorMap.set(anchor, list);
  }

  const result: PageInfo[] = [];
  let pageNum = 0;
  let pending: DocumentSection[] = [];

  // Push a tab or insert (two physical faces) into result
  const emitDivider = (item: DocumentSection) => {
    if (item.section_type === "tab") {
      result.push({
        thumbnailUrl: "", pageIndex: 0, documentName: "Tab Divider",
        section: item, isColor: true,
        label: item.label || undefined, color: item.color || undefined,
      });
      result.push({
        thumbnailUrl: "", pageIndex: -1, documentName: "Tab Divider Back",
        section: item, isColor: true,
        label: item.label || undefined, color: item.color || undefined,
      });
    } else if (item.section_type === "insert") {
      const insertColor = item.color || "white";
      result.push({
        thumbnailUrl: "", pageIndex: 0, documentName: "Insert Sheet",
        section: item, isColor: true, color: insertColor,
      });
      result.push({
        thumbnailUrl: "", pageIndex: -1, documentName: "Insert Sheet Back",
        section: item, isColor: true, color: insertColor,
      });
    }
  };

  // Flush pending dividers only when the next slot is RIGHT (even index).
  // For non-bound (loose sheets), flush immediately — no spread constraint.
  const tryFlush = () => {
    if (pending.length === 0) return;
    if (!isBound || result.length % 2 === 0) {
      for (const item of pending) emitDivider(item);
      pending = [];
    }
  };

  for (let bIdx = 0; bIdx < bodySections.length; bIdx++) {
    const section = bodySections[bIdx];
    const doc = documents.find((d) => d.id === section.document_id);
    if (!doc) continue;
    const thumbnails = Array.isArray(doc.thumbnail_urls) ? (doc.thumbnail_urls as string[]) : [];
    const fullPageCount = doc.page_count ?? thumbnails.length;
    const rangeStart = section.page_range_start ?? 0;
    const rangeEnd = section.page_range_end ?? (fullPageCount - 1);
    const nextSection = bodySections[bIdx + 1];
    const isCoverSection = section.section_type === "front_cover" || section.section_type === "back_cover";
    const selectedPageCount = Math.max(0, Math.min(rangeEnd, fullPageCount - 1) - rangeStart + 1);
    const isSimplexCover =
      isBound &&
      isCoverSection &&
      !section.is_duplex &&
      selectedPageCount === 1;

    // ── Simplex back cover gets a blank face PRECEDING it ──
    // A 1-page back-cover upload is one physical sheet whose inside
    // (the face the customer sees right before the cover) is a real blank.
    if (isSimplexCover && section.section_type === "back_cover") {
      result.push({
        thumbnailUrl: "", pageIndex: -1, documentName: "",
        section, isColor: true,
      });
    }

    if (rightStartBlanks.has(section.id)) {
      result.push({ thumbnailUrl: "", pageIndex: -1, documentName: "Blank page", isColor: false, section });
    }

    for (let i = rangeStart; i <= rangeEnd && i < fullPageCount; i++) {
      pageNum++;

      // Before this body page, try flushing any pending dividers
      // (they may now land on a right-hand slot after the previous
      // page's blank_back shifted parity)
      tryFlush();

      // Push the body page
      result.push({
        thumbnailUrl: thumbnails[i] ?? "",
        pageIndex: i,
        documentName: doc.file_name,
        section,
        isColor: section.is_color,
        // Prefer the processed PDF (post-rotation/resize/CMYK) over the
        // raw upload so inline PDF preview shows the correct orientation.
        filePath: (doc.preflight_data as any)?.processed_file_path ?? doc.file_path,
      });

      // Determine whether the natural simplex reverse should be emitted.
      // We always emit it WITHIN a document so simplex sheets behave
      // physically. We SKIP it when this is the final page of a document
      // and the next body section belongs to a DIFFERENT document — that
      // synthetic blank between two documents was the phantom face users
      // saw in the preview. Customers who want a real blank between
      // documents should drop a white insert sheet (InsertManager).
      const isLastPageOfDoc = i === rangeEnd || i === fullPageCount - 1;
      const nextDoc = nextSection
        ? documents.find((d) => d.id === nextSection.document_id)
        : null;
      const nextIsDifferentDoc = isLastPageOfDoc && nextDoc && nextDoc.id !== doc.id;
      const isFinalBodyPage = isLastPageOfDoc && !nextSection;

      // Anchor any tabs/inserts attached to this page first — parity for
      // the divider may still require a blank_back BEFORE the divider.
      const anchored = anchorMap.get(pageNum);
      if (anchored) {
        pending.push(...anchored);
      }

      const hasPendingDivider = pending.length > 0;

      // Simplex reverse face — only when:
      //   - section is simplex (and not forced duplex)
      //   - AND we're not at the boundary between two different documents
      //     (UNLESS a divider is queued after this page, in which case
      //     parity still matters for the divider to land on a right page)
      //   - AND we're not at the very end of the body (final blank parity
      //     is handled by the back-cover logic in buildPreviewSnapshot)
      if (!section.is_duplex && !forceDuplex && isBound && !isCoverSection) {
        // Ring binders have no back-cover sheet — every body page is its own
        // physical sheet whose reverse is genuinely blank. Never skip the
        // trailing blank_back for ring binders, otherwise the final sheet-flip
        // view shows content where the real blank reverse should be.
        const skipBlankBack =
          productType !== "ring_binder" &&
          (nextIsDifferentDoc || isFinalBodyPage) && !hasPendingDivider;
        if (!skipBlankBack) {
          result.push({
            thumbnailUrl: "", pageIndex: -1, documentName: "",
            section, isColor: section.is_color,
          });
        }
      }

      // Try to flush immediately (if parity is already correct)
      tryFlush();
    }

    // ── Simplex front cover gets a blank face FOLLOWING it ──
    // Saddle-stitched body pages are forced duplex, but cover sheets remain
    // physical simplex sheets when the upload is one page.
    if (isSimplexCover && section.section_type === "front_cover") {
      result.push({
        thumbnailUrl: "", pageIndex: -1, documentName: "",
        section, isColor: true,
      });
    }
  }

  // Flush anything still pending at the end of all body pages
  for (const item of pending) emitDivider(item);
  pending = [];

  // ── Saddle-stitched booklet padding ──
  // Each folded sheet has 4 faces. The cover is its OWN folded sheet, so the
  // body must reach a multiple of 4 on its own and the blanks belong at the
  // end of the body — before the back cover, not after it.
  if (productType === "saddle_stitched") {
    const isCoverFace = (r: (typeof result)[number]) =>
      r.section?.section_type === "front_cover" || r.section?.section_type === "back_cover";
    let lastBodyIdx = -1;
    let bodyCount = 0;
    result.forEach((r, i) => {
      if (isCoverFace(r)) return;
      bodyCount++;
      lastBodyIdx = i;
    });
    const remainder = bodyCount % 4;
    if (bodyCount > 0 && remainder !== 0) {
      const blanks = Array.from({ length: 4 - remainder }, () => ({
        thumbnailUrl: "",
        pageIndex: -1,
        documentName: "",
        section: undefined,
        isColor: true,
      }));
      result.splice(lastBodyIdx + 1, 0, ...blanks);
    }
  }


  return result;
}

export default function PreviewPanel({
  documents,
  sections,
  productType = "loose_sheets",
  effects,
  bindingEdge,
  bindingArt,
  canvasSizeMm,
  scaleMode,
  onScaleModeChange,
  productFamilySlug,
  paperGsm,
  bookTitle,
  insideOnly,
}: PreviewPanelProps) {
  const [currentPage, setCurrentPage] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const prevPageCount = useRef(0);
  // Callback ref: the measured box mounts only after pages exist, so a
  // mount-time effect would miss it and leave the default size stuck.
  const [containerEl, containerRef] = useState<HTMLDivElement | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 500, height: 400 });

  const isBound = BOUND_TYPES.has(productType);
  const isFold = FOLD_TYPES.has(productType);
  const isRingBinder = productType === "ring_binder";
  const step = isBound ? 2 : 1;

  // Measure container
  useEffect(() => {
    const el = containerEl;
    if (!el) return;
    const obs = new ResizeObserver(([entry]) => {
      setContainerSize({
        width: Math.floor(entry.contentRect.width),
        height: Math.floor(entry.contentRect.height),
      });
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [containerEl]);

  // For fold types, build outside/inside from assigned sections
  // Supports single-page, 2-page, and multi-panel (4/6-page) layouts
  const [composedFoldThumbnails, setComposedFoldThumbnails] = useState<string[] | null>(null);

  const foldSectionData = useMemo(() => {
    if (!isFold) return null;

    const outsideSection = sections.find((s) => s.section_type === "front_cover");
    const insideSection = sections.find((s) => s.section_type === "back_cover");

    if (!outsideSection && !insideSection) return { outside: null, inside: null, isMultiPanel: false };

    const getThumbsForSection = (section: DocumentSection | undefined): { urls: string[]; isMultiPanel: boolean } => {
      if (!section || !section.document_id) return { urls: [], isMultiPanel: false };
      const doc = documents.find((d) => d.id === section.document_id);
      if (!doc) return { urls: [], isMultiPanel: false };
      const thumbs = Array.isArray(doc.thumbnail_urls) ? (doc.thumbnail_urls as string[]) : [];

      const start = section.page_range_start ?? 0;
      const end = section.page_range_end;

      // Multi-panel: has both start and end, and they differ
      if (end != null && end !== start) {
        // Collect all pages in the assigned range
        const rangeUrls: string[] = [];
        for (let i = start; i <= end && i < thumbs.length; i++) {
          if (thumbs[i]) rangeUrls.push(thumbs[i]);
        }
        return { urls: rangeUrls, isMultiPanel: rangeUrls.length > 1 };
      }

      // Single page
      return { urls: thumbs[start] ? [thumbs[start]] : thumbs[0] ? [thumbs[0]] : [], isMultiPanel: false };
    };

    const outside = getThumbsForSection(outsideSection);
    const inside = getThumbsForSection(insideSection);
    const isMultiPanel = outside.isMultiPanel || inside.isMultiPanel;

    return { outside, inside, isMultiPanel };
  }, [documents, sections, isFold]);

  // Compose multi-panel thumbnails into single surface images
  useEffect(() => {
    if (!isFold || !foldSectionData) {
      setComposedFoldThumbnails(null);
      return;
    }

    const { outside, inside, isMultiPanel } = foldSectionData;
    if (!outside && !inside) {
      setComposedFoldThumbnails([]);
      return;
    }

    if (!isMultiPanel) {
      // Simple case: single URL per surface
      const result: string[] = [];
      if (outside?.urls[0]) result.push(outside.urls[0]);
      if (inside?.urls[0]) result.push(inside.urls[0]);
      setComposedFoldThumbnails(result.length > 0 ? result : []);
      return;
    }

    // Multi-panel: resolve storage keys → signed URLs, then compose via canvas
    let cancelled = false;
    (async () => {
      try {
        const result: string[] = [];
        if (outside && outside.urls.length > 0) {
          const resolved = await resolveUrls(outside.urls);
          if (cancelled) return;
          const composed = await composePanelImages(resolved);
          if (cancelled) return;
          result.push(composed);
        }
        if (inside && inside.urls.length > 0) {
          const resolved = await resolveUrls(inside.urls);
          if (cancelled) return;
          const composed = await composePanelImages(resolved);
          if (cancelled) return;
          result.push(composed);
        }
        if (!cancelled) setComposedFoldThumbnails(result.length > 0 ? result : []);
      } catch (err) {
        console.error("[brochure-preview] panel composition failed:", err);
        if (!cancelled) setComposedFoldThumbnails([]);
      }
    })();

    return () => { cancelled = true; };
  }, [isFold, foldSectionData]);

  const foldThumbnails = composedFoldThumbnails;

  // Build flat page list using anchor-based injection (only for non-fold types)
  const pages = useMemo(() => {
    if (isFold) return [];
    return buildPageSequence(sections, documents, isBound, productType, productFamilySlug === "presentations");
  }, [sections, documents, isBound, isFold, productType, productFamilySlug]);

  // Build final page sequence with explicit roles + enforce physical alignment
  const { finalPages, pageRoles: computedPageRoles, pocketCoverPath } = useMemo(() => {
    const fp = [...pages];
    const roles: string[] = fp.map((p) => {
      if (p.pageIndex === -1 && p.section?.section_type === "insert") return "insert_back";
      if (p.pageIndex === -1 && p.section?.section_type === "tab") return "tab_back";
      if (p.pageIndex === -1 && p.thumbnailUrl === "") return "blank_back";
      if (p.section?.section_type === "tab") return "tab";
      if (p.section?.section_type === "insert") return "insert";
      if (p.section?.section_type === "front_cover") return "front_cover";
      if (p.section?.section_type === "back_cover") return "back_cover";
      return "body";
    });

    // ── Physical PVC front cover ──
    // Only inject a PVC front sheet when the customer has explicitly chosen
    // a PVC cover option. Ring binders without an uploaded cover should NOT
    // get a fake PVC sheet built from the first body page — that produces
    // the "body page appears as cover" bug.
    const isPvcOption = effects?.frontCover && ["clear_pvc", "frosted_pvc", "matte_pvc"].includes(effects.frontCover);
    const isPvc = isBound && isPvcOption && fp.length > 0;
    if (isPvc && fp.length > 0) {
      const frontSource = fp[0];
      const frontThumb = frontSource?.thumbnailUrl ?? "";
      const frontIsColor = frontSource?.isColor ?? true;
      fp.unshift({ thumbnailUrl: frontThumb, pageIndex: 0, documentName: "PVC Cover", section: undefined, isColor: frontIsColor });
      roles.unshift("pvc_cover_front");
      fp.splice(1, 0, { thumbnailUrl: "", pageIndex: 0, documentName: "PVC Cover Inside", section: undefined, isColor: true });
      roles.splice(1, 0, "pvc_cover_back");
    }

    // ── Ring binder physical model ──
    // The binder is hardware, NOT a printed cover. We do NOT inject any
    // virtual faces into the physical sequence. The viewer (RingBinderOpenSpread
    // + the navigation logic below) reconstructs the closed/open hardware
    // states at render time from view-index mapping.
    //
    // The uploaded front cover lives in the binder's transparent pocket
    // (a hardware face), NOT as the first page of the inside sheet stack.
    // Strip the leading front_cover (and its trailing simplex blank) from
    // the open sequence so the first inside spread starts at body page 1.
    const isRingBinderType = productType === "ring_binder";
    let ringPocketCoverPath: string | undefined;
    if (isRingBinderType && roles[0] === "front_cover") {
      ringPocketCoverPath = fp[0]?.thumbnailUrl || undefined;
      fp.splice(0, 1);
      roles.splice(0, 1);
      if ((roles[0] as string) === "blank_back") {
        fp.splice(0, 1);
        roles.splice(0, 1);
      }
    }

    // Tab/insert alignment is now handled inside buildPageSequence()
    // via the pending-queue flush — no post-processing pass needed.

    // ── Physical back cover card ──
    const hasBackCover = isBound && effects?.backCover && effects.backCover !== "none";
    // Ring binders are hardware — they have no printed back cover sheet.
    const skipBackCoverCard = isRingBinderType;
    if (isBound && !skipBackCoverCard) {
      if (hasBackCover) {
        if (fp.length % 2 !== 0) {
          fp.push({ thumbnailUrl: "", pageIndex: 0, documentName: "", section: undefined, isColor: true });
          roles.push("inside_back_blank");
        }
        fp.push({ thumbnailUrl: "", pageIndex: 0, documentName: "Back Cover Inside", section: undefined, isColor: true });
        roles.push("inside_back_cover_card");
        fp.push({ thumbnailUrl: "", pageIndex: 0, documentName: "Back Cover", section: undefined, isColor: true });
        roles.push("back_cover_card");
      } else {
        if (fp.length % 2 !== 0) {
          fp.push({ thumbnailUrl: "", pageIndex: 0, documentName: "", section: undefined, isColor: true });
          roles.push("inside_back_blank");
        }
      }
    }

    // ── Multicolor tab cycling: write cycled hex into each tab face's color ──
    // so PageEffects renders the sheet body in the same hue as the protrusion.
    const tabFaceIndices = roles
      .map((r, i) => (r === "tab" || r === "tab_back" ? i : -1))
      .filter((i) => i >= 0);
    const tabPairs: Array<[number, number]> = [];
    for (let i = 0; i + 1 < tabFaceIndices.length; i += 2) {
      tabPairs.push([tabFaceIndices[i], tabFaceIndices[i + 1]]);
    }
    tabPairs.forEach(([frontIdx, backIdx], tabIdx) => {
      const front = fp[frontIdx];
      const existing = (front?.color || "").trim().toLowerCase();
      const isMulti = !existing || existing === "multi" || existing === "multicolor";
      if (!isMulti) return;
      const hex = TAB_COLORS[tabIdx % TAB_COLORS.length];
      if (fp[frontIdx]) fp[frontIdx] = { ...fp[frontIdx], color: hex };
      if (fp[backIdx]) fp[backIdx] = { ...fp[backIdx], color: hex };
    });

    return { finalPages: fp, pageRoles: roles, pocketCoverPath: ringPocketCoverPath };
  }, [pages, effects, isBound, productType]);

  const thumbnailPaths = useMemo(() => {
    if (isFold && foldThumbnails) return foldThumbnails;
    return finalPages.map((p) => p.thumbnailUrl);
  }, [finalPages, isFold, foldThumbnails]);

  // For static types (loose sheets, poster, flyer), sign the source PDF URLs
  // so LooseSheetsPreview can render pages at full resolution instead of using
  // low-res rasterised thumbnails.
  const isBusinessCard = productFamilySlug === "business_cards" || productFamilySlug === "business-cards";
  const sheetKind = isBusinessCard || productType === "business_cards" ? "card" : ["flyers", "flyer"].includes(productFamilySlug ?? "") ? "flyer" : undefined;
  const [sheetView, setSheetView] = useState<"flat" | "3d">("flat");
  const activeSheet3D = sheetView === "3d" ? sheetKind : undefined;
  const isStaticType = !isBound && !isFold && !isRingBinder;
  // Saved (bookshelf) products keep only a first-page image, so bound books
  // draw every face without one straight from the PDF.
  const usesPdfPages = isStaticType || (isBound && finalPages.some((p) => !!p.filePath && !p.thumbnailUrl));
  const [signedPdfUrls, setSignedPdfUrls] = useState<Record<string, string>>({});

  // Stabilise uniqueFilePaths so we don't re-sign when the array values
  // haven't changed (option changes rebuild finalPages with new refs but
  // the same file paths).
  const prevFilePathsRef = useRef<string>("");
  const uniqueFilePaths = useMemo(() => {
    if (!usesPdfPages) return [];
    const paths = new Set<string>();
    finalPages.forEach((p) => { if (p.filePath) paths.add(p.filePath); });
    return Array.from(paths).sort();
  }, [finalPages, usesPdfPages]);

  const filePathsKey = uniqueFilePaths.join("|");
  useEffect(() => {
    if (filePathsKey === prevFilePathsRef.current) return;
    prevFilePathsRef.current = filePathsKey;

    if (uniqueFilePaths.length === 0) {
      setSignedPdfUrls({});
      return;
    }
    let cancelled = false;
    getDownloadUrls(uniqueFilePaths).then((map) => {
      if (!cancelled) setSignedPdfUrls(map);
    }).catch(() => {
      if (!cancelled) setSignedPdfUrls({});
    });
    return () => { cancelled = true; };
  }, [filePathsKey]);

  // Per-page PDF source: { url, pageNumber (1-based), cacheKey (S3 path) }
  const pdfSources = useMemo(() => {
    if (!usesPdfPages) return undefined;
    return finalPages.map((p) => {
      if (!p.filePath || !signedPdfUrls[p.filePath]) return null;
      return {
        url: signedPdfUrls[p.filePath],
        pageNumber: p.pageIndex + 1,
        cacheKey: p.filePath,
      };
    });
  }, [finalPages, signedPdfUrls, usesPdfPages]);
  const colorFlags = useMemo(() => finalPages.map((p) => p.isColor), [finalPages]);
  const sectionTypes = useMemo(() => finalPages.map((p) => p.section?.section_type ?? "body"), [finalPages]);
  const duplexFlags = useMemo(() => finalPages.map((p) => p.section?.is_duplex ?? true), [finalPages]);
  const pageLabels = useMemo(() => finalPages.map((p) => p.label ?? ""), [finalPages]);
  const pageColors = useMemo(() => finalPages.map((p) => p.color ?? ""), [finalPages]);

  // Roles that do NOT get a content page number — they are material / blank faces
  const NON_CONTENT_ROLES = new Set([
    "tab", "tab_back", "insert", "insert_back", "blank_back",
    "pvc_cover_front", "pvc_cover_back",
    "inside_back_cover_card", "back_cover_card", "inside_back_blank",
  ]);

  // Compute display page numbers — only body/cover content faces get numbered.
  // Non-content faces (tabs, inserts, blank backs, material covers) get null.
  const displayPageNumbers = useMemo(() => {
    let num = 0;
    return computedPageRoles.map((role) => {
      if (NON_CONTENT_ROLES.has(role)) return null;
      num++;
      return num;
    });
  }, [computedPageRoles]);

  // Total content pages (for "of N" display)
  const totalContentPages = useMemo(
    () => displayPageNumbers.filter((n) => n !== null).length,
    [displayPageNumbers],
  );

  // Compute tab positions for persistent overlay
  const tabPositions = useMemo((): TabPosition[] => {
    const positions: TabPosition[] = [];
    const tabRoleIndices = computedPageRoles
      .map((r, i) => (r === "tab" ? i : -1))
      .filter((i) => i >= 0);
    const tabTotal = tabRoleIndices.length;
    tabRoleIndices.forEach((pageIdx, tabIdx) => {
      const page = finalPages[pageIdx];
      positions.push({
        pageIndex: pageIdx,
        label: page?.label || `Tab ${tabIdx + 1}`,
        tabIndex: tabIdx,
        tabTotal,
        color: page?.color || "",
      });
    });
    return positions;
  }, [computedPageRoles, finalPages]);

  const isBusinessCards = productType === "business_cards";
  const isPoster = productFamilySlug === "posters";

  const bleedFlags = useMemo(() => {
    // Business cards & posters: always full bleed — edge-to-edge rendering
    if (isBusinessCards || isPoster) return computedPageRoles.map(() => true);
    const bleedScope = effects?.bleed ?? "none";
    return computedPageRoles.map((role) => {
      if (["pvc_cover_front", "pvc_cover_back", "inside_back_cover_card", "back_cover_card"].includes(role)) return true;
      if (["blank_back", "inside_back_blank"].includes(role)) return false;
      // Ring binder body pages sit inside a mechanism — never edge-to-edge.
      // Only PVC/card cover materials (handled above) get full bleed.
      if (isRingBinder && role === "body") return false;
      if (bleedScope === "all") return true;
      if (bleedScope === "none") return false;
      if (bleedScope === "front_cover" && role === "front_cover") return true;
      if (bleedScope === "covers" && (role === "front_cover" || role === "back_cover")) return true;
      return false;
    });
  }, [computedPageRoles, effects?.bleed, isBusinessCards, isPoster, isRingBinder]);

  /**
   * Resolve a printable-area box (TrimBox, falling back to BleedBox) from
   * preflight_data — but ONLY when it is strictly smaller than the MediaBox.
   *
   * A TrimBox/CropBox that equals the MediaBox carries no useful crop
   * information and, if honoured, causes the downstream `trimCrop` path to
   * scale the page up and clip real artwork. Mirror the server-side rule in
   * `pdf-server/app/services/pdf_ops.py::derive_default_render_box`.
   */
  const resolvedTrimBox = useMemo(() => {
    const doc = documents.find((d) => d.page_width_mm && d.page_height_mm);
    if (!doc) return undefined;
    const preflight = doc.preflight_data as Record<string, unknown> | null;
    const boxes = preflight?.boxes as Record<string, number[]> | undefined;

    // Determine the media rectangle (in pt) so we can prove candidate boxes
    // are strictly inside it.
    const media = boxes?.MediaBox && boxes.MediaBox.length === 4 ? boxes.MediaBox : undefined;
    const mediaW = media ? Math.abs(media[2] - media[0]) : undefined;
    const mediaH = media ? Math.abs(media[3] - media[1]) : undefined;

    const isStrictlySmaller = (b: number[]) => {
      if (!b || b.length !== 4) return false;
      const w = Math.abs(b[2] - b[0]);
      const h = Math.abs(b[3] - b[1]);
      if (w <= 0 || h <= 0) return false;
      if (mediaW && mediaH) {
        // Require at least 1pt smaller on one dimension.
        return mediaW - w >= 1 || mediaH - h >= 1;
      }
      // Without a MediaBox reference we can't prove containment. Fall back
      // to the historical behaviour (accept whatever is provided).
      return true;
    };

    // 1. Explicit trim_box_pt captured at upload.
    const tbPt = preflight?.trim_box_pt as number[] | undefined;
    if (tbPt && tbPt.length === 4 && isStrictlySmaller(tbPt)) return tbPt;

    // 2. boxes.TrimBox — only if strictly smaller than MediaBox.
    if (boxes?.TrimBox && isStrictlySmaller(boxes.TrimBox)) return boxes.TrimBox;

    // 3. boxes.BleedBox — secondary fallback so crop marks are still hidden
    //    when no TrimBox was authored.
    if (boxes?.BleedBox && isStrictlySmaller(boxes.BleedBox)) return boxes.BleedBox;

    // Do NOT fall back to CropBox when it equals MediaBox — that is the
    // default for most exports and would produce a false-positive crop.
    if (boxes?.CropBox && isStrictlySmaller(boxes.CropBox)) return boxes.CropBox;

    return undefined;
  }, [documents]);

  /** MediaBox size in mm, taken from preflight boxes when available. */
  const mediaSizeMm = useMemo(() => {
    const doc = documents.find((d) => d.page_width_mm && d.page_height_mm);
    if (!doc) return undefined;
    const preflight = doc.preflight_data as Record<string, unknown> | null;
    const boxes = preflight?.boxes as Record<string, number[]> | undefined;
    const PT_TO_MM = 25.4 / 72;
    if (boxes?.MediaBox && boxes.MediaBox.length === 4) {
      const w = Math.abs(boxes.MediaBox[2] - boxes.MediaBox[0]) * PT_TO_MM;
      const h = Math.abs(boxes.MediaBox[3] - boxes.MediaBox[1]) * PT_TO_MM;
      if (w > 0 && h > 0) return { widthMm: w, heightMm: h };
    }
    if (doc.page_width_mm && doc.page_height_mm) {
      return { widthMm: Number(doc.page_width_mm), heightMm: Number(doc.page_height_mm) };
    }
    return undefined;
  }, [documents]);

  const pageAspectRatio = useMemo(() => {
    // Prefer trim box dimensions when available (e.g. business cards with bleed)
    const doc = documents.find((d) => d.page_width_mm && d.page_height_mm);
    if (doc) {
      if (resolvedTrimBox) {
        const trimW = Math.abs(resolvedTrimBox[2] - resolvedTrimBox[0]);
        const trimH = Math.abs(resolvedTrimBox[3] - resolvedTrimBox[1]);
        if (trimW > 0 && trimH > 0) return trimW / trimH;
      }
      if (doc.page_width_mm && doc.page_height_mm) {
        return Number(doc.page_width_mm) / Number(doc.page_height_mm);
      }
    }
    // Business cards fallback: standard 90×50mm = 1.8
    if (isBusinessCards) return 1.8;
    return undefined;
  }, [documents, isBusinessCards, resolvedTrimBox]);

  // Native PDF page dimensions for canvas-vs-content sizing.
  // When trimCrop is active, describe the TrimBox (the visible printed area).
  // When it is not, describe the MediaBox so aspect-ratio comparisons against
  // the paper canvas are consistent with what the browser is actually laying out.
  const pdfSizeMm = useMemo(() => {
    if (resolvedTrimBox) {
      const trimW = Math.abs(resolvedTrimBox[2] - resolvedTrimBox[0]);
      const trimH = Math.abs(resolvedTrimBox[3] - resolvedTrimBox[1]);
      if (trimW > 0 && trimH > 0) {
        const PT_TO_MM = 25.4 / 72;
        return { widthMm: trimW * PT_TO_MM, heightMm: trimH * PT_TO_MM };
      }
    }
    return mediaSizeMm;
  }, [mediaSizeMm, resolvedTrimBox]);

  // Compute trim crop for PDFs with a TrimBox smaller than MediaBox (e.g. business cards with crop marks)
  const trimCrop = useMemo(() => {
    const doc = documents.find((d) => d.page_width_mm && d.page_height_mm);
    if (!doc || !resolvedTrimBox) return undefined;
    const preflight = doc.preflight_data as Record<string, unknown> | null;
    const boxes = preflight?.boxes as Record<string, number[]> | undefined;
    const PT_TO_MM = 25.4 / 72;

    const trimW = Math.abs(resolvedTrimBox[2] - resolvedTrimBox[0]) * PT_TO_MM;
    const trimH = Math.abs(resolvedTrimBox[3] - resolvedTrimBox[1]) * PT_TO_MM;

    // MediaBox from preflight is authoritative. page_width_mm reflects the
    // rendered / processed PDF's own page size, not the original MediaBox.
    let mediaWmm = 0;
    let mediaHmm = 0;
    if (boxes?.MediaBox && boxes.MediaBox.length === 4) {
      mediaWmm = Math.abs(boxes.MediaBox[2] - boxes.MediaBox[0]) * PT_TO_MM;
      mediaHmm = Math.abs(boxes.MediaBox[3] - boxes.MediaBox[1]) * PT_TO_MM;
    }
    // Without a MediaBox to anchor the fractions, we cannot safely crop —
    // the previous fallback (page_width_mm) would over-crop whenever the
    // stored dimensions were already at TrimBox size.
    if (!mediaWmm || !mediaHmm) return undefined;

    // Only apply crop if trim is meaningfully smaller than media (>1mm difference)
    if (mediaWmm - trimW < 1 && mediaHmm - trimH < 1) return undefined;

    // NOTE: no "already trimmed" guard based on page_width_mm — that value
    // comes from preflight (TrimBox size) and doesn't reflect the actual
    // MediaBox of the rendered PDF. When preflight reports MediaBox > TrimBox
    // the file we render (processed or original) still carries the MediaBox,
    // so we must always CSS-clip. The `mediaBox - trim < 1mm` early-out
    // above already handles genuinely-trimmed files.

    const left = Math.min(resolvedTrimBox[0], resolvedTrimBox[2]) * PT_TO_MM / mediaWmm;
    const top = 1 - (Math.max(resolvedTrimBox[1], resolvedTrimBox[3]) * PT_TO_MM / mediaHmm); // PDF y is bottom-up
    const width = trimW / mediaWmm;
    const height = trimH / mediaHmm;

    // Dev-only sanity warning: a suspiciously tight crop usually indicates
    // stale MediaBox data or a double-crop scenario the guards above missed.
    if (import.meta.env.DEV && (width < 0.8 || height < 0.8)) {
      // eslint-disable-next-line no-console
      console.warn(
        "[PreviewPanel] trimCrop is <80% of media on one axis — check for stale MediaBox / double-crop",
        { file: doc.file_name, width, height, trimW, trimH, mediaWmm, mediaHmm },
      );
    }

    return { left, top, width, height };
  }, [documents, resolvedTrimBox]);

  const SCALE_TOGGLE_SLUGS = new Set(["poster", "flyers", "flyer", "business-cards", "business_cards"]);
  const showScaleToggle = !!(
    onScaleModeChange &&
    productFamilySlug &&
    SCALE_TOGGLE_SLUGS.has(productFamilySlug) &&
    canvasSizeMm &&
    pdfSizeMm &&
    (Math.abs(canvasSizeMm.widthMm - pdfSizeMm.widthMm) > 2 ||
      Math.abs(canvasSizeMm.heightMm - pdfSizeMm.heightMm) > 2)
  );

  // For ring binders, navigation uses the shared sheet-flip view model:
  //   view 0   = closed (hardware only)
  //   view 1   = left=hardware, right=seq[0]
  //   view k≥2 = left=seq[2k-3], right=seq[2k-2]
  //   final    = left=seq[N-1], right=hardware
  const ringTotal = isRingBinder ? ringTotalViews(finalPages.length) : 0;
  const totalPages = isRingBinder ? ringTotal : finalPages.length;

  useEffect(() => {
    if (prevPageCount.current !== 0 && totalPages > 0 && currentPage >= totalPages) {
      setCurrentPage(Math.max(0, totalPages - 1));
    }
    prevPageCount.current = totalPages;
  }, [totalPages, currentPage]);

  // hasRealFrontCover is derived from real role data — true only when the
  // first face is an actual front cover (uploaded artwork) or a PVC cover sheet.
  const firstRole = computedPageRoles[0];
  const realFrontCover = firstRole === "front_cover" || firstRole === "pvc_cover_front";
  const hasRealFrontCover = realFrontCover;
  // Structural solo-state: every bound doc opens with page 1 solo on the right.
  // hasRealFrontCover is used ONLY for labels, never for layout decisions.
  // Ring binder uses static rendering — its component handles left/right internally,
  // so we treat it like a non-bound type for pagination/solo-state purposes.
  const isShowingFrontCover = isBound && !isRingBinder && currentPage === 0;
  const hasBackCoverCard = computedPageRoles.includes("back_cover_card");
  const isShowingBackCover = isBound && !isRingBinder && hasBackCoverCard && currentPage >= totalPages - 1;
  const isShowingLastSolo = isBound && !isRingBinder && !hasBackCoverCard && currentPage >= totalPages - 1;
  const isSoloState = isRingBinder ? false : (isShowingFrontCover || isShowingBackCover || isShowingLastSolo);

  // Ring binder: derive visible faces from the shared view model.
  const ringView = isRingBinder ? resolveRingView(currentPage, finalPages.length) : null;
  const ringLeftFace = ringView && ringView.left.kind === "sheet" ? ringView.left.faceIndex : null;
  const ringRightFace = ringView && ringView.right.kind === "sheet" ? ringView.right.faceIndex : null;

  const visibleLeft = isRingBinder
    ? ringLeftFace
    : (isSoloState && isShowingFrontCover ? null : currentPage);
  const visibleRight = isRingBinder
    ? ringRightFace
    : (isShowingFrontCover ? 0 : (isSoloState ? null : currentPage + 1));

  /** Human-friendly label for a role when it has no page number */
  const roleFriendlyName = (role: string): string => {
    switch (role) {
      case "tab": return "Tab Divider";
      case "tab_back": return "Tab Divider (Back)";
      case "insert": return "Insert Sheet";
      case "insert_back": return "Insert Sheet (Back)";
      case "blank_back": return "Blank (Back)";
      case "pvc_cover_front": return "Front Cover (PVC)";
      case "pvc_cover_back": return "PVC Cover (Inside)";
      case "inside_back_cover_card": return "Back Cover (Inside)";
      case "back_cover_card": return "Back Cover";
      case "inside_back_blank": return "Blank (Inside Back)";
      default: return "";
    }
  };

  const faceLabel = (idx: number): string => {
    const dpn = displayPageNumbers[idx];
    if (dpn !== null) return `Page ${dpn}`;
    return roleFriendlyName(computedPageRoles[idx]);
  };

  const pageInfoText = useMemo(() => {
    if (totalPages === 0) return "";
    if (isBound) {
      // Ring binder uses sheet-flip view-index navigation. Hardware panes
      // are not pages and never get a label — show only the visible faces.
      if (isRingBinder) {
        if (currentPage === 0) return "Ring Binder (Closed)";
        const leftLbl = ringLeftFace !== null ? faceLabel(ringLeftFace) : "";
        const rightLbl = ringRightFace !== null ? faceLabel(ringRightFace) : "";
        const suffix = totalContentPages > 0 ? `  (${totalContentPages} pages)` : "";
        if (leftLbl && rightLbl) return `${leftLbl} – ${rightLbl}${suffix}`;
        if (rightLbl) return `${rightLbl}${suffix}`;
        if (leftLbl) return `${leftLbl}${suffix}`;
        return "Ring Binder";
      }
      if (isShowingFrontCover) {
        if (!hasRealFrontCover) return faceLabel(0);
        const role = computedPageRoles[0];
        return role === "pvc_cover_front" ? "Front Cover (PVC)" : "Front Cover";
      }
      if (isShowingBackCover) return "Back Cover";
      if (isShowingLastSolo) {
        return `${faceLabel(totalPages - 1)} of ${totalContentPages}`;
      }
      const leftLabel = faceLabel(currentPage);
      const rightLabel = faceLabel(currentPage + 1);
      return `${leftLabel} – ${rightLabel}  (${totalContentPages} pages)`;
    }
    return `${faceLabel(currentPage)} of ${totalContentPages}`;
  }, [currentPage, totalPages, totalContentPages, isBound, isRingBinder, ringLeftFace, ringRightFace, isShowingFrontCover, isShowingBackCover, isShowingLastSolo, computedPageRoles, displayPageNumbers, hasRealFrontCover]);

  const colourStatus = useMemo(() => {
    if (totalPages === 0) return "";
    const visibleIndices: number[] = [];
    if (visibleLeft !== null) visibleIndices.push(visibleLeft);
    if (visibleRight !== null && visibleRight < totalPages) visibleIndices.push(visibleRight);
    if (visibleIndices.length === 0) return "";
    const allColor = visibleIndices.every((i) => finalPages[i]?.isColor);
    const allBW = visibleIndices.every((i) => !finalPages[i]?.isColor);
    return allColor ? "Colour" : allBW ? "B&W" : "Mixed";
  }, [visibleLeft, visibleRight, finalPages, totalPages]);

  const duplexStatus = useMemo(() => {
    if (totalPages === 0) return "";
    const idx = visibleLeft ?? visibleRight ?? 0;
    const sec = finalPages[idx]?.section;
    return sec?.is_duplex ? "Duplex" : "Simplex";
  }, [visibleLeft, visibleRight, finalPages, totalPages]);

  const sectionLabel = useMemo(() => {
    if (totalPages === 0) return "";
    const idx = visibleLeft ?? visibleRight ?? 0;
    const sec = finalPages[idx]?.section;
    return sec ? getSectionLabel(sec.section_type, productFamilySlug) : "";
  }, [visibleLeft, visibleRight, finalPages, totalPages, productFamilySlug]);

  const isPerfectBound = productType === "perfect_bound" && !insideOnly;
  const [bookView, setBookView] = useState<"book" | "pages">("book");
  const perfectBound = useMemo(() => {
    if (!isPerfectBound) return null;
    const real = pages.filter((p) => p.thumbnailUrl);
    const front = real.find((p) => p.section?.section_type === "front_cover");
    const back = real.filter((p) => p.section?.section_type === "back_cover").pop();
    const spine = calculateSpine({ pages: pages.length, duplex: true, gsm: paperGsm });
    const trim = canvasSizeMm ?? pdfSizeMm ?? { widthMm: 210, heightMm: 297 };
    return { front, back, spine, trim };
  }, [isPerfectBound, pages, paperGsm, canvasSizeMm, pdfSizeMm]);

  const goFirst = () => setCurrentPage(0);
  const goLast = () => setCurrentPage(totalPages - 1);
  const goPrev = () => setCurrentPage((p) => {
    if (isRingBinder) return stepRingView(p, finalPages.length, -1);
    return Math.max(0, p - step);
  });
  const goNext = () => setCurrentPage((p) => {
    if (isRingBinder) return stepRingView(p, finalPages.length, 1);
    return Math.min(totalPages - 1, p + step);
  });

  if (totalPages === 0 && (!foldThumbnails || foldThumbnails.length === 0)) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground py-20">
        <FileText className="h-16 w-16 opacity-20 mb-4" />
        <p className="text-lg font-medium">No pages to preview</p>
        <p className="text-sm mt-1">Add files as sections to see a preview</p>
      </div>
    );
  }

  if (perfectBound && bookView === "book") {
    return (
      <div className="flex flex-col items-center gap-4 h-full justify-center py-4">
        <div className="flex gap-1 rounded-md border border-border p-1">
          <Button size="sm" variant="secondary">3D cover</Button>
          <Button size="sm" variant="ghost" onClick={() => setBookView("pages")}>Inside pages</Button>
        </div>
        <PerfectBoundBook3D
          frontPath={perfectBound.front?.thumbnailUrl}
          backPath={perfectBound.back?.thumbnailUrl}
          spine={perfectBound.spine}
          trimMm={perfectBound.trim}
          title={bookTitle}
          mono={perfectBound.front ? !perfectBound.front.isColor : false}
          maxHeightPx={Math.max(220, Math.min(380, containerSize.height - 120))}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 h-full min-h-0">
      {sheetKind && <div className="flex shrink-0 gap-1 rounded-md border border-border p-1">
        <Button size="sm" variant={sheetView === "flat" ? "secondary" : "ghost"} aria-pressed={sheetView === "flat"} onClick={() => setSheetView("flat")}><FileText className="mr-1 h-4 w-4" />Flat</Button>
        <Button size="sm" variant={sheetView === "3d" ? "secondary" : "ghost"} aria-pressed={sheetView === "3d"} onClick={() => setSheetView("3d")}><Box className="mr-1 h-4 w-4" />{sheetKind === "card" ? "3D Card" : "3D Flyer"}</Button>
      </div>}
      {perfectBound && (
        <div className="flex gap-1 rounded-md border border-border p-1">
          <Button size="sm" variant="ghost" onClick={() => setBookView("book")}>3D cover</Button>
          <Button size="sm" variant="secondary">Inside pages</Button>
        </div>
      )}
      <div ref={containerRef} className="relative flex-1 min-h-0 flex items-center justify-center w-full overflow-hidden">
        <Button variant="outline" size="icon"
          onClick={() => setLightboxOpen(true)}
          className="absolute top-2 right-2 z-10 h-8 w-8 flex items-center justify-center rounded-md bg-background/80 hover:bg-background text-foreground shadow-sm border border-border transition-colors"
          title="Fullscreen preview"
          aria-label="Fullscreen preview"
        >
          <Maximize2 className="h-4 w-4" />
        </Button>
        <DocumentPreview
          thumbnailPaths={thumbnailPaths}
          productType={productType}
          width={containerSize.width}
          height={containerSize.height}
          currentPage={currentPage}
          onPageChange={setCurrentPage}
          colorFlags={colorFlags}
          pageAspectRatio={pageAspectRatio}
          effects={effects}
          sectionTypes={sectionTypes}
          duplexFlags={duplexFlags}
          pageRoles={computedPageRoles}
          bleedFlags={bleedFlags}
          pageLabels={pageLabels}
          pageColors={pageColors}
          tabPositions={tabPositions}
          displayPageNumbers={displayPageNumbers}
          faceLabels={computedPageRoles.map((_, i) => faceLabel(i))}
          bindingEdge={bindingEdge}
          bindingArt={bindingArt}
          pdfSources={pdfSources}
          canvasSizeMm={canvasSizeMm}
          pdfSizeMm={pdfSizeMm}
          scaleMode={scaleMode}
          trimCrop={trimCrop}
          pocketCoverPath={pocketCoverPath}
          sheet3D={activeSheet3D}
          paperGsm={paperGsm}
        />
      </div>

      {lightboxOpen && (
        <PreviewLightbox
          thumbnailPaths={thumbnailPaths}
          initialPage={currentPage}
          productType={productType}
          onClose={(p) => { setCurrentPage(p); setLightboxOpen(false); }}
          colorFlags={colorFlags}
          pageAspectRatio={pageAspectRatio}
          effects={effects}
          sectionTypes={sectionTypes}
          duplexFlags={duplexFlags}
          pageRoles={computedPageRoles}
          bleedFlags={bleedFlags}
          pageLabels={pageLabels}
          pageColors={pageColors}
          tabPositions={tabPositions}
          displayPageNumbers={displayPageNumbers}
          bindingEdge={bindingEdge}
          bindingArt={bindingArt}
          pdfSources={pdfSources}
          canvasSizeMm={canvasSizeMm}
          pdfSizeMm={pdfSizeMm}
          trimCrop={trimCrop}
          pocketCoverPath={pocketCoverPath}
          sheet3D={activeSheet3D}
          paperGsm={paperGsm}
          scaleMode={scaleMode}
        />
      )}

      {!isFold && !activeSheet3D && (
        <>
          <div className="text-center">
            <p className="text-sm font-medium text-foreground">{pageInfoText}</p>
            <div className="flex items-center justify-center gap-2 mt-1">
              {sectionLabel && (
                <>
                  <Badge variant="secondary" className="text-xs">{sectionLabel}</Badge>
                  <span className="text-xs text-muted-foreground">{colourStatus} · {duplexStatus}</span>
                </>
              )}
              {showScaleToggle && scaleMode && onScaleModeChange && (
                <ScaleModeToggle value={scaleMode} onChange={onScaleModeChange} />
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 w-full max-w-md">
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" disabled={currentPage === 0} onClick={goFirst}>
              <ChevronsLeft className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" disabled={currentPage === 0} onClick={goPrev}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Slider value={[currentPage]} min={0} max={Math.max(0, totalPages - 1)} step={1} onValueChange={([v]) => setCurrentPage(v)} className="flex-1" />
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" disabled={currentPage >= totalPages - 1} onClick={goNext}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" disabled={currentPage >= totalPages - 1} onClick={goLast}>
              <ChevronsRight className="h-4 w-4" />
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
