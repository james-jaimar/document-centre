import { describe, expect, it } from "vitest";
import { bookshelfFrontCover } from "@/lib/bookshelfCover";
import { bookshelfCoverShape } from "@/lib/bookshelfShape";

const snapshot = {
  product_name: "Company Profile", product_family_id: "bound",
  spec: { page_count: 9, quantity: 1 },
  documents: [
    { id: "body", thumbnail_urls: ["body.jpg"], page_width_mm: 210, page_height_mm: 297 },
    { id: "cover", thumbnail_urls: ["cover.jpg", "outside.jpg"], page_width_mm: 297, page_height_mm: 210 },
  ],
  sections: [{ section_type: "body", document_id: "body" }, { section_type: "front_cover", document_id: "cover" }],
};

describe("saved separate covers", () => {
  it("uses the assigned cover even when the body was uploaded first", () => {
    expect(bookshelfFrontCover(snapshot)?.path).toBe("cover.jpg");
  });
  it("honours the selected zero-based cover page", () => {
    expect(bookshelfFrontCover({ ...snapshot, sections: [{ section_type: "front_cover", document_id: "cover", page_range_start: 1 }] })?.path).toBe("outside.jpg");
  });
  it("does not show the body as a cover when a cover thumbnail is missing", () => {
    expect(bookshelfFrontCover({ ...snapshot, documents: [snapshot.documents[0]] })?.path).toBeNull();
  });
  it("keeps the existing fallback for documents without a separate cover", () => {
    expect(bookshelfFrontCover({ ...snapshot, sections: [snapshot.sections[0]] })).toBeNull();
  });
  it("uses the separate cover dimensions rather than the first body page", () => {
    expect(bookshelfCoverShape(snapshot)).toBe("landscape");
  });
});