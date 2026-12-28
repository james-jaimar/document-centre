import type { ItemSpec, ItemSpecSection } from "@/lib/calculatePrice";

interface SpecDocument { id?: string | null; page_count?: number | null }
interface SpecSection {
  section_type?: string | null; document_id?: string | null; is_color?: boolean | null; is_duplex?: boolean | null;
  page_range_start?: number | null; page_range_end?: number | null; paper_stock?: string | null; paper_weight_gsm?: number | null;
}

/**
 * Build the pricing-aware spec for a configured document: per-section colour and
 * sides for mixed bound documents. Only printable sections (body/cover) feed the
 * click + paper maths; tabs and inserts are priced via their own finishing recipe
 * entries. Shared by the order builder and Build a Pack so both price identically.
 */
export function buildPricingSpec(spec: ItemSpec, sections: SpecSection[], documents: SpecDocument[], isSingleSheetFamily: boolean): ItemSpec {
  const PRINTABLE = new Set(["body", "front_cover", "back_cover"]);
  const docPages = (id: string | null | undefined) => documents.find((d) => d.id === id)?.page_count ?? 0;
  // Pages actually consumed by a section. When the section carries an explicit
  // page range (auto cover split slices ONE document into cover/body/cover) we
  // must bill only that slice — otherwise the same PDF is billed three times over.
  const sectionPages = (s: SpecSection) => {
    const total = docPages(s.document_id);
    const start = s.page_range_start;
    const end = s.page_range_end;
    if (start == null && end == null) return total;
    const from = Math.max(0, start ?? 0);
    const to = Math.min(total - 1, end ?? total - 1);
    return Math.max(0, to - from + 1);
  };
  // "250gsm Silk" → "250gsm-silk" (catalog_papers.code)
  const paperCodeOf = (s: SpecSection) => (s.paper_stock ? String(s.paper_stock).trim().toLowerCase().replace(/\s+/g, "-") : null);
  const specSections = sections
    .filter((s) => PRINTABLE.has(s.section_type as string))
    .map((s) => ({
      label: s.section_type === "front_cover" ? "Cover" : s.section_type === "back_cover" ? "Back Cover" : "Body",
      page_count: sectionPages(s),
      is_color: !!s.is_color,
      is_duplex: !!s.is_duplex,
      paper_code: paperCodeOf(s),
      paper_weight_gsm: (s.paper_weight_gsm ?? null) as number | null,
    }))
    .filter((s) => s.page_count > 0);

  // Tab dividers ride along as zero-page sections labelled "Tab" so the engine
  // can count them toward binding spine selection without affecting click/paper
  // billing (which filters out page_count === 0).
  const tabSections = sections
    .filter((s) => s.section_type === "tab")
    .map(() => ({ label: "Tab", page_count: 0, is_color: false, is_duplex: false }));

  // Single-sheet products (flyers/posters/handouts): collapse Front + Back into
  // ONE duplex section so the calculator bills 1 sheet, not 2.
  let finalSections: ItemSpecSection[] = specSections;
  if (isSingleSheetFamily && specSections.length > 0) {
    const front = specSections.find((s) => s.label === "Cover");
    const back = specSections.find((s) => s.label === "Back Cover");
    const hasBack = !!back;
    finalSections = [{ label: undefined, page_count: hasBack ? 2 : 1, is_color: !!(front?.is_color || back?.is_color), is_duplex: hasBack }];
  }

  const all = [...finalSections, ...tabSections];
  return all.length > 0 ? { ...spec, sections: all } : spec;
}
