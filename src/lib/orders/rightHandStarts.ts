import { sortSectionsByRole } from "./sectionOrdering";

interface Section {
  id: string;
  document_id?: string | null;
  section_type: string;
  sort_order?: number | null;
  page_range_start?: number | null;
  page_range_end?: number | null;
  is_duplex?: boolean;
  start_on_right?: boolean;
}

/** Plan explicit right-hand starts using the same physical faces as the
 * non-perfect-bound preview. Zero is the first right-hand face. Covers and
 * anchored divider sheets count, but anchors still count source pages only.
 * Perfect binding retains its own shared body layout; booklets retain their
 * four-page imposition. */
export function rightHandStartBlanks(sections: Section[], documents: { id: string; page_count: number | null }[], ringBinder = false): Set<string> {
  const ordered = sortSectionsByRole(sections);
  const files = ordered.filter((s) => s.section_type !== "tab" && s.section_type !== "insert");
  const anchors = new Map<number, number>();
  for (const s of ordered.filter((s) => s.section_type === "tab" || s.section_type === "insert")) {
    const anchor = s.page_range_start ?? 0;
    anchors.set(anchor, (anchors.get(anchor) ?? 0) + 1);
  }
  const blanks = new Set<string>();
  let faces = 0, sourcePages = 0, pending = 0;
  const flush = () => { if (faces % 2 === 0) { faces += pending * 2; pending = 0; } };
  for (const [idx, s] of files.entries()) {
    const doc = documents.find((d) => d.id === s.document_id);
    if (!doc) continue;
    const count = doc.page_count ?? 0;
    const start = s.page_range_start ?? 0;
    const end = Math.min(s.page_range_end ?? count - 1, count - 1);
    if (end < start) continue;
    const cover = s.section_type === "front_cover" || s.section_type === "back_cover";
    const simplexCover = cover && !s.is_duplex && end - start + 1 === 1;
    if (simplexCover && s.section_type === "back_cover") faces++;
    flush();
    if (s.section_type === "body" && s.start_on_right === true && faces % 2) {
      blanks.add(s.id);
      faces++;
      flush();
    }
    for (let page = start; page <= end; page++) {
      sourcePages++;
      flush();
      faces++;
      pending += anchors.get(sourcePages) ?? 0;
      const last = page === end;
      const next = files[idx + 1];
      const boundary = last && (!next || (next.document_id && next.document_id !== doc.id));
      if (!s.is_duplex && !cover && (ringBinder || !boundary || pending > 0)) faces++;
    }
    if (simplexCover && s.section_type === "front_cover") faces++;
  }
  return blanks;
}

/** Production already pads odd simplex sections onto whole leaves. Do not
 * duplicate that existing blank when honouring a later right-hand start. */
export function rightHandProductionBlanks(sections: Section[], documents: { id: string; page_count: number | null }[]): Set<string> {
  const blanks = new Set<string>();
  let faces = 0;
  for (const s of sortSectionsByRole(sections).filter((s) => s.section_type !== "tab" && s.section_type !== "insert")) {
    const count = documents.find((d) => d.id === s.document_id)?.page_count ?? 0;
    const start = s.page_range_start ?? 0;
    const end = Math.min(s.page_range_end ?? count - 1, count - 1);
    const pages = Math.max(0, end - start + 1);
    if (!pages) continue;
    if (s.section_type === "body" && s.start_on_right === true && faces % 2) { blanks.add(s.id); faces++; }
    faces += pages;
    if (!s.is_duplex && pages % 2) faces++;
  }
  return blanks;
}
