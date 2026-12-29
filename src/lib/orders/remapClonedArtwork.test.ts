import { describe, expect, it } from "vitest";
import { matchClonedDocuments, remapClonedArtwork } from "./remapClonedArtwork";

const documents = [
  { originalId: "header-doc", originalPath: "uploads/header.jpg", clonedId: "new-header", clonedPath: "order-items/edit/header.jpg" },
  { originalId: "watermark-doc", originalPath: "uploads/watermark.png", clonedId: "new-watermark", clonedPath: "order-items/edit/watermark.png" },
];

describe("cart-edit artwork references", () => {
  it("remaps independent front, back and wrap cover documents without touching the saved source", () => {
    const cover = { front: { document_id: "header-doc", page: 0 }, back: { document_id: "watermark-doc", page: 2 }, wrap: { document_id: "header-doc", page: 1 } };
    const result = remapClonedArtwork({ perfect_bound_cover: cover }, documents);
    expect(result.perfect_bound_cover).toEqual({ front: { document_id: "new-header", page: 0 }, back: { document_id: "new-watermark", page: 2 }, wrap: { document_id: "new-header", page: 1 } });
    expect(cover.front.document_id).toBe("header-doc");
  });
  it("remaps all template placeholders while retaining original-density and layout values", () => {
    const spec = { templated_artwork: { template_id: "design-6", placeholders: [
      { kind: "image", document_id: "header-doc", storage_path: "uploads/header.jpg", offset_x: 12 },
      { kind: "image", document_id: "watermark-doc", storage_path: "uploads/watermark.png", preserve_original_density: true, opacity: 1 },
      { kind: "text", value: "Customer name" },
    ] } };
    const original = JSON.stringify(spec);
    expect(remapClonedArtwork(spec, documents).templated_artwork.placeholders).toEqual([
      { kind: "image", document_id: "new-header", storage_path: "order-items/edit/header.jpg", offset_x: 12 },
      { kind: "image", document_id: "new-watermark", storage_path: "order-items/edit/watermark.png", preserve_original_density: true, opacity: 1 },
      { kind: "text", value: "Customer name" },
    ]);
    expect(JSON.stringify(spec)).toBe(original);
  });

  it("remaps every photo print rather than just the first", () => {
    const spec = { photo_prints: { photos: documents.map((doc) => ({ original_storage_path: doc.originalPath, document_id: doc.originalId, quantity: 3 })) } };
    expect(remapClonedArtwork(spec, documents).photo_prints.photos).toEqual(documents.map((doc) => ({ original_storage_path: doc.clonedPath, document_id: doc.clonedId, quantity: 3 })));
  });

  it("remaps canvas print documents by ID even when their path is outdated", () => {
    const spec = { canvas_prints: { canvases: [{ document_id: "header-doc", original_storage_path: "stale/header.jpg", wrap_slug: "mirror" }] } };
    expect(remapClonedArtwork(spec, documents).canvas_prints.canvases[0]).toEqual({ document_id: "new-header", original_storage_path: "order-items/edit/header.jpg", wrap_slug: "mirror" });
  });

  it("retains the existing uploaded-artwork fix and matches by path without requiring an ID", () => {
    expect(remapClonedArtwork({ uploaded_artwork: { storage_path: "uploads/header.jpg" } }, documents)).toEqual({ uploaded_artwork: { storage_path: "order-items/edit/header.jpg" } });
  });

  it("leaves unrelated references and missing specs unchanged", () => {
    const spec = { metadata: { storage_path: "uploads/header.jpg" }, templated_artwork: { placeholders: [{ storage_path: "unrelated.jpg", document_id: "other" }] } };
    expect(remapClonedArtwork(spec, documents)).toEqual(spec);
    expect(remapClonedArtwork(null, documents)).toBeNull();
  });
});

describe("matchClonedDocuments", () => {
  it("keeps a quoted book's separate cover linked to its cart copy", () => {
    const sources = [{ id: "quote-body", file_path: "q/body.pdf" }, { id: "quote-cover", file_path: "q/cover.pdf" }];
    // Saved rows can come back in any order.
    const saved = [{ id: "cart-cover", file_path: "c/cover.pdf" }, { id: "cart-body", file_path: "c/body.pdf" }];
    const copies = matchClonedDocuments(sources, ["c/body.pdf", "c/cover.pdf"], saved);
    const spec = { perfect_bound_cover: { front: { document_id: "quote-cover", page: 1 } } };
    expect(remapClonedArtwork(spec, copies).perfect_bound_cover.front).toEqual({ document_id: "cart-cover", page: 1 });
  });

  it("refuses to continue when a copy is missing", () => {
    expect(() => matchClonedDocuments([{ id: "a", file_path: "q/a.pdf" }], ["c/a.pdf"], [])).toThrow("Could not save all copied artwork documents.");
    expect(() => matchClonedDocuments([{ id: "a", file_path: "q/a.pdf" }], ["c/a.pdf"], [{ id: "x", file_path: "c/other.pdf" }])).toThrow("Could not match copied artwork");
  });
});
