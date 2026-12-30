import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import PreviewPanel from "@/components/order/PreviewPanel";

(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const seen: any[] = [];
vi.mock("@/components/preview/DocumentPreview", () => ({
  default: (props: any) => { seen.push(props); return null; },
}));
vi.mock("@/components/order/PreviewLightbox", () => ({ default: () => null }));
vi.mock("@/components/preview/PerfectBoundBook3D", () => ({ default: () => null }));
const getDownloadUrls = vi.fn(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, `https://signed/${p}`])));
vi.mock("@/lib/s3Storage", () => ({ getDownloadUrls: (paths: string[]) => getDownloadUrls(paths) }));

const doc = (thumbnail_urls: string[]) => ({
  id: "d1", file_name: "book.pdf", file_path: "t/book.pdf", page_count: thumbnail_urls.length,
  thumbnail_urls, preflight_data: null,
}) as any;
const body = { id: "s1", document_id: "d1", section_type: "body", start_page: 1, end_page: 3, is_color: true, is_duplex: true, sort_order: 0 } as any;

describe("Bound preview pages without a saved image", () => {
  beforeEach(() => { seen.length = 0; getDownloadUrls.mockClear(); });

  it("draws the pages a bookshelf copy has no image for straight from the PDF", async () => {
    render(<PreviewPanel documents={[doc(["p1.jpg", "", ""])]} sections={[body]} productType="wire_bound" />);
    await waitFor(() => {
      const sources = seen.at(-1)?.pdfSources as any[] | undefined;
      expect(sources?.filter(Boolean).map((s) => s.pageNumber)).toEqual(expect.arrayContaining([2, 3]));
    });
    expect(getDownloadUrls).toHaveBeenCalledWith(["t/book.pdf"]);
  });

  it("does not fetch the PDF when every page already has an image", async () => {
    render(<PreviewPanel documents={[doc(["p1.jpg", "p2.jpg", "p3.jpg"])]} sections={[body]} productType="wire_bound" />);
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen.at(-1).pdfSources).toBeUndefined();
    expect(getDownloadUrls).not.toHaveBeenCalled();
  });
});
