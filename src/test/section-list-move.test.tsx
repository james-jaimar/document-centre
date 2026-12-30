import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import SectionList from "@/components/order/SectionList";
import { moveSectionUpdates } from "@/lib/orders/sectionOrdering";
vi.mock("@/lib/thumbnailUtils", () => ({ useSignedThumbnailUrl: () => null }));

function List({ recalled }: { recalled: boolean }) {
  const [sections, setSections] = useState<any[]>([
    { id: "cover", document_id: "cover", section_type: "front_cover", sort_order: 0 },
    { id: "a", document_id: "a", section_type: "body", sort_order: recalled ? 2 : 1 },
    { id: "tab", section_type: "tab", sort_order: 2 },
    { id: "b", document_id: "b", section_type: "body", sort_order: recalled ? 2 : 3 },
  ]);
  return <SectionList sections={sections} documents={[
    { id: "cover", file_name: "cover.pdf", page_count: 1 },
    { id: "a", file_name: "first.pdf", page_count: 18 },
    { id: "b", file_name: "second.pdf", page_count: 35 },
  ] as any} selectedSectionId={null} onSelect={() => {}} onToggleColor={() => {}} onToggleDuplex={() => {}}
    onMove={(id, direction) => {
      const updates = moveSectionUpdates(sections, id, direction);
      setSections(sections.map((s) => ({ ...s, ...updates.find((u) => u.id === s.id) })));
    }} familySlug="presentations" />;
}

describe("file-list move arrows", () => {
  for (const recalled of [false, true]) {
    it(`reorders ${recalled ? "a recalled duplicate-position" : "a normal"} file list in both directions`, () => {
      cleanup();
      render(<List recalled={recalled} />);
      const names = () => screen.getAllByText(/^(cover|first|second)\.pdf$/).map((e) => e.textContent);
      expect(names()).toEqual(["cover.pdf", "first.pdf", "second.pdf"]);
      expect(screen.getByRole("button", { name: "Move first.pdf up" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Move second.pdf up" }));
      expect(names()).toEqual(["cover.pdf", "second.pdf", "first.pdf"]);
      fireEvent.click(screen.getByRole("button", { name: "Move second.pdf down" }));
      expect(names()).toEqual(["cover.pdf", "first.pdf", "second.pdf"]);
      cleanup();
    });
  }
});
