import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import OptionsPanel from "@/components/order/OptionsPanel";

vi.mock("@/hooks/useMeasurementUnit", () => ({ useMeasurementUnit: () => ({ fmtLabel: (s: string) => s }) }));
vi.mock("@/components/order/OptionSelector", () => ({
  default: ({ option, onChange }: any) => (
    <div>
      {option.values.map((v: any) => (
        <button key={v.slug} onClick={() => onChange(v.slug)}>{`${option.name}: ${v.label}`}</button>
      ))}
    </div>
  ),
}));

const value = (label: string, slug: string, metadata: Record<string, unknown>) => ({ label, slug, group: "Covers", price_impact: 0, price_type: "per_document", is_default: false, is_active: true, metadata });
const base = { created_at: "", product_family_id: "bound", option_type: "select", manual_values: [], source: "catalog.finishing" };
const options: any[] = [
  { ...base, id: "covers", name: "Covers", is_required: true, sort_order: 2, source_filter: { category: "cover" }, values: [value("Printed Cover (250gsm Silk)", "printed-cover-silk-250", { is_printed: true }), value("Clear Front + Black Card Back", "clear-front-black-back", { front: "clear_pvc" })] },
  { ...base, id: "sheet", name: "Clear Front Sheet", is_required: false, sort_order: 3, source_filter: { category: "front_sheet" }, values: [value("No clear front sheet", "front-sheet-none", { none: true }), value("Clear Acetate Front Sheet", "front-sheet-clear", { front_sheet: "clear_pvc" })] },
];

describe("Clear Front Sheet choice beside Covers", () => {
  it("is offered with a printed cover and hidden when the cover already has a clear front", () => {
    const { rerender } = render(<OptionsPanel options={options} selectedOptions={{ Covers: "printed-cover-silk-250" }} onOptionChange={() => {}} />);
    expect(screen.getByRole("button", { name: "Clear Front Sheet: Clear Acetate Front Sheet" })).toBeInTheDocument();
    rerender(<OptionsPanel options={options} selectedOptions={{ Covers: "clear-front-black-back" }} onOptionChange={() => {}} />);
    expect(screen.queryByRole("button", { name: "Clear Front Sheet: Clear Acetate Front Sheet" })).toBeNull();
  });

  it("drops a chosen front sheet when the customer switches to a clear-front cover", () => {
    const onChange = vi.fn();
    render(<OptionsPanel options={options} selectedOptions={{ Covers: "printed-cover-silk-250", "Clear Front Sheet": "front-sheet-clear" }} onOptionChange={onChange} />);
    screen.getByRole("button", { name: "Covers: Clear Front + Black Card Back" }).click();
    expect(onChange.mock.calls).toEqual([["Covers", "clear-front-black-back"], ["Clear Front Sheet", "front-sheet-none"]]);
  });
});
