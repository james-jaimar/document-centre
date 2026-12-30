import { describe, expect, it } from "vitest";
import { moveSectionUpdates, nextSortOrder, canMoveSection } from "@/lib/orders/sectionOrdering";

const s = (id: string, section_type: string, sort_order: number) => ({ id, section_type, sort_order });

describe("file list ordering", () => {
  it("numbers a new file above the highest position, even after a middle file was removed", () => {
    expect(nextSortOrder([s("cover", "front_cover", 0), s("a", "body", 2)])).toBe(3);
    expect(nextSortOrder([])).toBe(0);
  });

  it("moves a file even when two files share a stored position", () => {
    const rows = [s("cover", "front_cover", 0), s("a", "body", 2), s("b", "body", 2)];
    const updates = moveSectionUpdates(rows, "b", "up");
    const order = Object.fromEntries(rows.map((r) => [r.id, r.sort_order]));
    for (const u of updates) order[u.id] = u.sort_order;
    expect(order.b).toBeLessThan(order.a);
    expect(order.cover).toBeLessThan(order.b);
  });

  it("moves past the visible neighbour, not a hidden tab", () => {
    const rows = [s("a", "body", 0), s("tab", "tab", 1), s("b", "body", 2)];
    const updates = Object.fromEntries(moveSectionUpdates(rows, "b", "up").map((u) => [u.id, u.sort_order]));
    expect(updates.b).toBe(0);
    expect(updates.a).toBe(1);
  });

  it("keeps the cover first: body cannot move above it", () => {
    const rows = [s("cover", "front_cover", 0), s("a", "body", 1)];
    expect(canMoveSection(rows, "a", "up")).toBe(false);
    expect(moveSectionUpdates(rows, "a", "up")).toEqual([]);
  });
});
