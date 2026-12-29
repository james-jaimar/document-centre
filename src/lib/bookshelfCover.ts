import type { BookshelfItem } from "@/hooks/useBookshelf";

/** An explicit outside-cover assignment wins over upload/document order. */
export function bookshelfFrontCover(snapshot: Pick<BookshelfItem["snapshot"], "sections" | "documents">) {
  const section = snapshot.sections?.find(s => s.section_type === "front_cover" && s.document_id);
  if (!section) return null;
  const document = snapshot.documents?.find(d => d.id === section.document_id);
  const page = Math.max(0, section.page_range_start ?? 0);
  const path = document?.thumbnail_urls?.[page];
  // Never substitute a body page when an assigned cover has no preview yet.
  return { document, path: typeof path === "string" && path.length > 0 ? path : null };
}