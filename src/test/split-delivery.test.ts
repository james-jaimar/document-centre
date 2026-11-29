import { describe, it, expect } from "vitest";
import { isSplitComplete, checkLines, itemsForDestination, consignmentSuffix } from "@/lib/delivery/splitDelivery";

const lines = [{ id: "book", quantity: 100 }];

describe("split delivery", () => {
  it("allows 100 copies split 50 Joburg / 50 Cape Town", () => {
    expect(isSplitComplete(lines, { jhb: { book: 50 }, cpt: { book: 50 } })).toBe(true);
  });
  it("blocks checkout while copies are unallocated", () => {
    expect(isSplitComplete(lines, { jhb: { book: 50 }, cpt: { book: 40 } })).toBe(false);
    expect(checkLines(lines, { jhb: { book: 50 }, cpt: { book: 40 } })[0].remaining).toBe(10);
  });
  it("blocks checkout when more copies are allocated than ordered", () => {
    expect(isSplitComplete(lines, { jhb: { book: 60 }, cpt: { book: 50 } })).toBe(false);
  });
  it("needs at least two destinations", () => {
    expect(isSplitComplete(lines, { jhb: { book: 100 }, cpt: { book: 0 } })).toBe(false);
  });
  it("quotes each destination on only its own copies", () => {
    const items = [{ id: "book", quantity: 100 }, { id: "flyer", quantity: 500 }];
    const r = itemsForDestination(items, { cpt: { book: 50 } }, "cpt");
    expect(r).toEqual([{ id: "book", quantity: 50 }]);
  });
  it("labels delivery notes A, B … Z, AA", () => {
    expect([0, 1, 25, 26].map(consignmentSuffix)).toEqual(["A", "B", "Z", "AA"]);
  });
});
