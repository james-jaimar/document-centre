import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import FontNotice from "@/components/order/FontNotice";
import { FONT_SIGN_OFF_TEXT } from "../../supabase/functions/order-engine/font-gate";

describe("font confirmation", () => {
  it("requires the customer to tick the conversion disclaimer", () => {
    const confirm = vi.fn();
    render(<FontNotice preflight={{ fonts: { source: "pdf", status: "needs_acceptance", converted: [{ font: "Garamond", to: "EB Garamond" }] } }} canConfirm onConfirm={confirm} />);
    const checkbox = screen.getByRole("checkbox", { name: FONT_SIGN_OFF_TEXT });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(confirm).toHaveBeenCalledWith(true);
  });
  it("does not allow confirmation until every preview page is available", () => {
    render(<FontNotice preflight={{ fonts: { source: "office", status: "needs_acceptance" } }} canConfirm={false} onConfirm={vi.fn()} />);
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });
  it("does not offer acceptance for a rejected font", () => {
    render(<FontNotice preflight={{ fonts: { source: "pdf", status: "rejected", missing: ["Wedding Swirl"] } }} canConfirm onConfirm={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Wedding Swirl");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
