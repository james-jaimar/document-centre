import { describe, expect, it, vi } from "vitest";
import { render, fireEvent, screen, cleanup, waitFor } from "@testing-library/react";
import SectionList from "@/components/order/SectionList";
import PreviewPanel from "@/components/order/PreviewPanel";
import { rightHandStartBlanks, rightHandProductionBlanks } from "@/lib/orders/rightHandStarts";
import { buildJobSnapshot } from "@/lib/orders/buildJobSnapshot";
import { buildPreviewSnapshot } from "@/lib/orders/buildPreviewSnapshot";
import { buildJobSnapshot as serverJob, buildPreviewSnapshot as serverPreview } from "../../supabase/functions/_shared/order-snapshot.generated.js";
vi.mock("@/lib/thumbnailUtils", () => ({ useSignedThumbnailUrl: () => null }));
const seen: any[] = [];
vi.mock("@/components/preview/DocumentPreview", () => ({ default: (p: any) => { seen.push(p); return null; } }));
vi.mock("@/components/order/PreviewLightbox", () => ({ default: () => null }));
vi.mock("@/components/preview/PerfectBoundBook3D", () => ({ default: () => null }));
vi.mock("@/lib/s3Storage", () => ({ getDownloadUrls: async () => ({}) }));
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const docs: any[] = [1, 35, 18].map((n, i) => ({ id: `d${i}`, file_name: ["cover.pdf", "Fire Safety.pdf", "18pp A4 Landscape.pdf"][i], page_count: n, page_width_mm: 297, page_height_mm: 210, thumbnail_urls: Array.from({ length: n }, (_, p) => `d${i}-p${p}.jpg`) }));
const sections: any[] = docs.map((d, i) => ({ id: `s${i}`, document_id: d.id, section_type: i ? "body" : "front_cover", sort_order: i, is_color: true, is_duplex: i !== 0, start_on_right: true }));
const previewInput: any = { productType: "wire_bound", productFamilySlug: "presentations", selectedOptions: {}, productOptions: [], sections, documents: docs };
const jobInput: any = { item: { id: "item", quantity: 1, spec: {}, product_families: { slug: "presentations" } }, sections, documents: docs, productOptions: [] };

describe("presentation right-hand starts", () => {
  it("shows the choice on the later body file, including recalled sections", () => {
    cleanup(); const toggle = vi.fn();
    render(<SectionList sections={sections} documents={docs} selectedSectionId={null} onSelect={() => {}} onToggleColor={() => {}} onToggleDuplex={() => {}} onMove={() => {}} onToggleStartOnRight={toggle} familySlug="presentations" />);
    const choice = screen.getByRole("switch", { name: "Start 18pp A4 Landscape.pdf on right-hand page" });
    expect(choice).toBeChecked(); fireEvent.click(choice); expect(toggle).toHaveBeenCalledWith(sections[2]); cleanup();
  });
  it("adds precisely one blank after 35 duplex pages, in both preview and production", () => {
    expect([...rightHandStartBlanks(sections, docs)]).toEqual(["s2"]);
    const preview = buildPreviewSnapshot(previewInput);
    const first = preview.thumbnails.indexOf("d2-p0.jpg");
    expect(first).toBe(38); expect(first % 2).toBe(0);
    expect(preview.pageRoles[first - 1]).toBe("blank_back");
    const directives = buildJobSnapshot(jobInput).configuration.merge_directives as any[];
    const next = directives.findIndex((d) => d.section_id === "s2");
    expect(directives[next - 1]).toEqual({ kind: "blank_page", reason: "chapter_recto" });
    expect(serverPreview(previewInput)).toEqual(preview);
    expect(serverJob(jobInput)).toEqual(buildJobSnapshot(jobInput));
  });
  it("leaves the continuous left start when the choice is off", () => {
    const off = sections.map((s) => ({ ...s, start_on_right: false }));
    expect([...rightHandStartBlanks(off, docs)]).toEqual([]);
    expect(buildPreviewSnapshot({ ...previewInput, sections: off }).thumbnails.indexOf("d2-p0.jpg")).toBe(37);
    expect((buildJobSnapshot({ ...jobInput, sections: off }).configuration.merge_directives as any[]).some((d) => d.reason === "chapter_recto")).toBe(false);
  });
  it("adds nothing when the file already starts on the right", () => {
    const evenDocs = docs.map((d, i) => i === 1 ? { ...d, page_count: 36 } : d);
    expect([...rightHandStartBlanks(sections, evenDocs)]).toEqual([]);
    expect([...rightHandProductionBlanks(sections, evenDocs)]).toEqual([]);
  });
  it("leaves other bound families unchanged despite stored true defaults", () => {
    const p = buildPreviewSnapshot({ ...previewInput, productFamilySlug: "bound-documents" });
    expect(p.thumbnails.indexOf("d2-p0.jpg")).toBe(37);
    const j = buildJobSnapshot({ ...jobInput, item: { ...jobInput.item, product_families: { slug: "bound-documents" } } });
    expect((j.configuration.merge_directives as any[]).some((d) => d.reason === "chapter_recto")).toBe(false);
  });
  it("does not double-pad an odd simplex file in production", () => {
    const simplex = sections.map((s) => ({ ...s, is_duplex: false }));
    expect([...rightHandProductionBlanks(simplex, docs)]).toEqual([]);
  });
  it("shows the same right-hand start in the live preview", async () => {
    cleanup(); seen.length = 0;
    render(<PreviewPanel sections={sections} documents={docs} productType="wire_bound" productFamilySlug="presentations" />);
    await waitFor(() => {
      const p = seen.at(-1);
      expect(p?.thumbnailPaths.indexOf("d2-p0.jpg")).toBe(38);
      expect(p?.pageRoles[37]).toBe("blank_back");
    }); cleanup();
  });
});
