import { describe, expect, it } from "vitest";
import { describeAutoBleed } from "@/lib/production/autoBleed";

describe("describeAutoBleed", () => {
  it("says nothing when the artwork had its own bleed or the layout has none", () => {
    expect(describeAutoBleed(null)).toBeNull();
    expect(describeAutoBleed({ applied: false, pages: 4, pages_mirrored: 0, pages_with_bleed: 4 })).toBeNull();
  });

  it("reports mirrored bleed and its size", () => {
    expect(describeAutoBleed({ applied: true, bleed_mm: 3, pages: 2, pages_mirrored: 2 })).toEqual({
      tone: "info",
      text: "Artwork had no bleed: 3 mm mirrored bleed added. Trim size and artwork are unchanged.",
    });
  });

  it("names how many pages were mirrored in a mixed document", () => {
    const note = describeAutoBleed({ applied: true, bleed_mm: 2.5, pages: 8, pages_mirrored: 3 });
    expect(note?.text).toContain("2.5 mm mirrored bleed added on 3 of 8 pages");
  });

  it("warns when bleed could not be added", () => {
    expect(describeAutoBleed({ applied: false, error: "boom" })?.tone).toBe("warning");
    expect(describeAutoBleed({ applied: false, pages: 2, pages_mirrored: 0, pages_skipped: 1 })?.tone).toBe("warning");
    expect(describeAutoBleed({ applied: true, pages: 2, pages_mirrored: 1, pages_skipped: 1 })?.tone).toBe("warning");
  });
});
