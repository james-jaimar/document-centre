import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { buildPreviewFallback, chosenPageSizeMm } from "@/lib/orders/previewFallbacks";
import { hasStaleBoxes } from "@/lib/orders/staleBoxes";

vi.mock("react-pageflip", () => ({ default: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/components/preview/PdfPageView", () => ({
  default: ({ pageNumber }: { pageNumber: number }) => <div data-testid="pdf-page">{pageNumber}</div>,
}));
vi.mock("@/components/preview/BindingSpine", () => ({ default: () => null }));

const letterBoxes = { CropBox: [0, 0, 612, 792], MediaBox: [0, 0, 612, 792] };

describe("Order preview page size", () => {
  it("trusts the saved A4 size once a US Letter upload was scaled to A4", () => {
    const scaled = { size_action: "scaled_to_A4", boxes: letterBoxes };
    expect(hasStaleBoxes(scaled, 210, 297)).toBe(true);
    const preview = buildPreviewFallback([{ file_path: "a.pdf", page_count: 24, page_width_mm: 210, page_height_mm: 297, preflight_data: scaled }]);
    expect(preview.pdfSizeMm).toEqual({ widthMm: 210, heightMm: 297 });
    expect(preview.trimCrop).toBeUndefined();
  });
  it("still reads the page boxes of a file that was never scaled, or whose boxes match", () => {
    expect(hasStaleBoxes({ size_action: "keep", boxes: letterBoxes }, 210, 297)).toBe(false);
    expect(hasStaleBoxes({ size_action: "scaled_to_A4", boxes: { MediaBox: [0, 0, 595.28, 841.89] } }, 210, 297)).toBe(false);
  });
  it("frames a bound order with the chosen document size, turned to match landscape artwork", () => {
    const job = { configuration: {}, product_snapshot: { selected_options: [{ name: "Document Size", slug: "a4", label: "A4" }] } };
    expect(chosenPageSizeMm(job, "perfect_bound", { widthMm: 215.9, heightMm: 279.4 })).toEqual({ widthMm: 210, heightMm: 297 });
    expect(chosenPageSizeMm(job, "wire_bound", { widthMm: 297, heightMm: 210 })).toEqual({ widthMm: 297, heightMm: 210 });
  });
  it("leaves loose sheets and orders without a chosen size as they were", () => {
    const job = { configuration: {}, product_snapshot: { selected_options: [{ name: "Document Size", slug: "a4" }] } };
    expect(chosenPageSizeMm(job, "loose_sheets", { widthMm: 210, heightMm: 297 })).toBeUndefined();
    expect(chosenPageSizeMm({ configuration: {}, product_snapshot: {} }, "perfect_bound")).toBeUndefined();
  });
});

describe("Flip-book pages without a saved image", () => {
  it("draws them from the PDF near the open page and keeps saved images as they are", async () => {
    const { default: FlipBook } = await import("@/components/preview/FlipBook");
    const urls = ["https://x/p1.png", ...Array.from({ length: 9 }, () => "")];
    const pdfSources = urls.map((_, i) => ({ url: "https://x/book.pdf", pageNumber: i + 1, cacheKey: "book.pdf" }));
    const { container } = render(
      <FlipBook urls={urls} currentPage={0} onPageChange={() => {}} width={900} height={600} bindingType="wire" pdfSources={pdfSources} pageRoles={urls.map(() => "body")} />,
    );
    expect(container.querySelectorAll("img[alt='Page 1']").length).toBe(1);
    // Faces 2-4 sit within three of the open page; later ones wait until the reader gets near.
    expect(screen.getAllByTestId("flip-pdf-face").map((el) => el.getAttribute("aria-label"))).toEqual(["Page 2", "Page 3", "Page 4"]);
  });
});
