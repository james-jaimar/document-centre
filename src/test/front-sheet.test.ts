import { describe, it, expect } from "vitest";
import { calculateItemPrice, calculatePriceFromRateCard } from "@/lib/calculatePrice";
import { activeFrontSheet } from "@/lib/orders/frontSheet";
import { coverGramsFromOptions } from "@/lib/weight/optionWeights";
import { finishingRowsToValues } from "@/lib/catalog/optionAdapter";
import type { Tables } from "@/integrations/supabase/types";

type Option = Tables<"product_options">;
const base = { created_at: "2026-12-21", product_family_id: "bound", option_type: "select", sort_order: 1, manual_values: [], source: "manual", source_filter: null };
const value = (label: string, slug: string, price: number, metadata: Record<string, unknown>) => ({
  label, slug, group: "Covers", price_impact: price, price_type: "per_document" as const, is_default: false, is_active: true,
  metadata: { pricing_basis: "per_unit", prices_by_size: { a4: price }, ...metadata },
});
const covers = {
  ...base, id: "covers", name: "Covers", is_required: true,
  values: [
    value("Printed Cover (250gsm Silk)", "printed-cover-silk-250", 6, { is_printed: true, weight_gsm: 250 }),
    value("Clear Front + Black Card Back", "clear-front-black-back", 9.5, { front: "clear_pvc", back: "black_card" }),
  ],
} as unknown as Option;
const frontSheet = {
  ...base, id: "sheet", name: "Clear Front Sheet", is_required: false,
  values: [
    value("No clear front sheet", "front-sheet-none", 0, { none: true }),
    value("Clear Acetate Front Sheet", "front-sheet-clear", 8.5, { front_sheet: "clear_pvc" }),
  ],
} as unknown as Option;
const options = [covers, frontSheet];
const spec = (selected: Record<string, string>) => ({ page_count: 20, quantity: 2, is_color: false, is_duplex: true, selected_options: { "Document Size": "a4", ...selected } });
const rateCard = (selected: Record<string, string>) =>
  calculatePriceFromRateCard(spec(selected), { uses_click_charges: false, finishing: [] }, { clicks: [], papers: [], finishing: [] }, options);

describe("acetate front on top of a printed 250gsm cover", () => {
  const both = { Covers: "printed-cover-silk-250", "Clear Front Sheet": "front-sheet-clear" };

  it("charges the printed cover and the acetate front sheet per book", () => {
    expect(rateCard(both).total).toBe((6 + 8.5) * 2);
    expect(calculateItemPrice(spec(both), options, [], "ZAR").total).toBe((6 + 8.5) * 2);
    expect(rateCard({ Covers: "printed-cover-silk-250", "Clear Front Sheet": "front-sheet-none" }).total).toBe(12);
  });

  it("never charges a second clear sheet when the cover already has a clear front", () => {
    const doubled = { Covers: "clear-front-black-back", "Clear Front Sheet": "front-sheet-clear" };
    expect(rateCard(doubled).total).toBe(9.5 * 2);
    expect(calculateItemPrice(spec(doubled), options, [], "ZAR").total).toBe(9.5 * 2);
    expect(activeFrontSheet(options, doubled)).toBeNull();
  });

  it("shows the acetate over the printed cover in the preview", () => {
    expect(activeFrontSheet(options, both)).toBe("clear_pvc");
    expect(activeFrontSheet(options, { Covers: "printed-cover-silk-250" })).toBeNull();
  });

  it("adds the acetate sheet's weight once", () => {
    const printed = coverGramsFromOptions({ Covers: "printed-cover-silk-250" }, 210, 297);
    expect(coverGramsFromOptions(both, 210, 297)).toBeGreaterThan(printed + 10);
    const clear = coverGramsFromOptions({ Covers: "clear-front-black-back" }, 210, 297);
    expect(coverGramsFromOptions({ Covers: "clear-front-black-back", "Clear Front Sheet": "front-sheet-clear" }, 210, 297)).toBe(clear);
    expect(coverGramsFromOptions({ Covers: "printed-cover-silk-250", "Clear Front Sheet": "front-sheet-none" }, 210, 297)).toBe(printed);
  });

  it("defaults the catalogue list to no front sheet so nobody is charged by accident", () => {
    const row = (code: string, label: string, sort_order: number, metadata: Record<string, unknown>) =>
      ({ id: code, code, label, category: "front_sheet", variant: null, pricing_basis: "per_unit", sort_order, is_active: true, metadata, binding_method: null, color: null, size_mm: null, max_sheets: null }) as any;
    const values = finishingRowsToValues(
      [row("front-sheet-clear", "Clear Acetate Front Sheet", 3010, { front_sheet: "clear_pvc", option_group: "Covers" }), row("front-sheet-none", "No clear front sheet", 3000, { none: true, option_group: "Covers" })],
      "front_sheet",
    );
    expect(values.find((v) => v.is_default)?.slug).toBe("front-sheet-none");
    expect(values.map((v) => v.group)).toEqual(["Covers", "Covers"]);
  });
});
