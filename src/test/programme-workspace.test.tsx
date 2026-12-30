import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import ProgrammeBuilder from "@/pages/dashboard/ProgrammeBuilder";
import CustomerProgrammes from "@/pages/dashboard/CustomerProgrammes";

vi.mock("@/hooks/useMyCompany", () => ({ useMyCompany: () => ({ data: null }) }));

const draftProgramme = { name: "Health & Safety Training", reference: "", needed_by: "", updated_at: "2026-12-28", status: "draft", plan: { documents: [], packs: [], locations: [] } };
const mocks = vi.hoisted(() => ({ save: vi.fn(), create: vi.fn(), list: [] as any[], programme: null as any, links: { order: null, quote: null } as any, toCart: vi.fn(), toQuote: vi.fn() }));
vi.mock("@/hooks/useProgrammeOrdering", () => ({
  useProgrammeOrdering: () => ({ toCart: { mutateAsync: mocks.toCart, isPending: false }, toQuote: { mutateAsync: mocks.toQuote, isPending: false }, progress: "" }),
  useProgrammeLinks: () => ({ data: mocks.links, isLoading: false }),
}));
vi.mock("@/hooks/useProgrammes", () => ({
  useBuildAPackEnabled: () => ({ data: true }),
  useProgramme: () => ({ data: mocks.programme ?? draftProgramme, refetch: async () => ({ data: mocks.programme ?? draftProgramme }) }),
  usePackingPrices: () => ({ data: { loose: { enabled: true }, collated: { enabled: true }, wrapped: { enabled: true }, labelled: { enabled: true } } }),
  useProgrammeActions: () => ({ save: { mutateAsync: mocks.save }, create: { mutateAsync: mocks.create }, submit: {}, remove: {} }),
  useProgrammes: () => ({ data: mocks.list }),
}));
vi.mock("@/hooks/useBookshelf", () => ({ useBookshelf: () => ({ data: [], feature: { data: true } }) }));
vi.mock("@/hooks/useCustomerAddresses", () => ({ useCustomerAddresses: () => ({ data: [] }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "customer" } }) }));
vi.mock("@/hooks/useTenantContext", () => ({ useTenantContext: () => ({ branchId: "main" }) }));
vi.mock("@/contexts/BranchContext", () => ({ useBranch: () => ({ activeBranch: { id: "main" } }) }));
vi.mock("@/hooks/useTenantSlug", () => ({ useTenantSlug: () => ({ tenantPath: (p: string) => `/t/document-centre/main/${p}` }) }));
vi.mock("@/hooks/useRegionalPricing", () => ({ useRegionalPricing: () => ({ region: { currency_code: "ZAR" }, baseCurrency: "ZAR" }) }));
vi.mock("@/lib/tax/usePriceDisplay", () => ({ usePriceDisplay: () => ({ toGross: (v: number) => v, inclSuffix: "" }) }));
vi.mock("@/components/customer/BookshelfRow", () => ({ BookshelfCover: () => null }));
vi.mock("@/components/programmes/ProgrammeDocPrice", () => ({ ProgrammeDocPrice: () => null }));

describe("Build a Pack customer workspace", () => {
  it("keeps step navigation and review reachable inside the refreshed workspace", () => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<MemoryRouter><ProgrammeBuilder /></MemoryRouter>);
    expect(screen.getByLabelText("Programme name")).toHaveValue("Health & Safety Training");
    const nav = screen.getByRole("navigation", { name: "Programme steps" });
    expect(within(nav).getAllByRole("button")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Next: Documents" }));
    expect(screen.getByRole("heading", { name: "Your documents. Ready to go." })).toBeVisible();
    expect(screen.getByRole("link", { name: "Build a new document" })).toHaveAttribute("href", "/t/document-centre/main/orders/new");
    fireEvent.click(within(nav).getByRole("button", { name: /Step 3 Packs/ }));
    expect(screen.getByRole("button", { name: "Add a pack" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "View programme review" }));
    expect(screen.getByRole("heading", { name: "See the whole picture." })).toBeVisible();
    // An unfinished programme can be neither ordered nor quoted.
    expect(screen.getByRole("button", { name: "Order now" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save as quote" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Submit programme" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Programme overview" })).toBeVisible();
  });

  it("shows a finalised programme as the customer's summary, never the printer's paperwork", async () => {
    const doc = { id: "guide", bookshelf_item_id: "shelf-guide", revision: 1, name: "Learner guide" };
    const pack = { id: "learner", name: "Learner pack", method: "collated", labelled: false, label_text: "", quantity: 120, items: [{ document_id: "guide", copies: 1 }] };
    const venue = { id: "jhb", name: "Johannesburg venue", contact_name: "Thandi", phone: "0110000000", line1: "1 Main Rd", line2: "", suburb: "", city: "Johannesburg", province: "Gauteng", postal_code: "2000", needed_by: "", notes: "", packs: { learner: 120 }, loose: {} };
    const plan = { documents: [doc], packs: [pack], locations: [venue] };
    const snapshot = {
      version: 1, name: "Health & Safety Training", reference: "PO-77", needed_by: null, customer: { name: "", email: "", phone: "" }, currency: "ZAR", plan,
      roll: { documents: [{ id: "guide", from_packs: 120, loose: 0, total: 120 }], packs: [], locations: [{ id: "jhb", packs: 120, documents: { guide: 120 }, items: 120 }], totals: { packs: 120, items: 120 } },
      documents: [{ ...doc, sku: null, product_name: "Bound Documents", page_count: 40, specs: [], from_packs: 120, loose: 0, total: 120, estimate: { unit: 50, total: 6000 } }],
      packing: { lines: [{ pack_id: "learner", pack_name: "Learner pack", description: "Collated sets", quantity: 120, per_pack: 10, setup: 0, total: 1200 }], total: 1200, pending: false, issues: [] },
      totals: { print: 6000, packing: 1200, before_delivery: 7200 },
    };
    mocks.programme = { ...draftProgramme, id: "p1", status: "submitted", programme_number: "PRG-01001", plan, snapshot };
    mocks.toCart.mockResolvedValue("cart");
    const view = render(<MemoryRouter><ProgrammeBuilder /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "What is in each pack" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Where it is going" })).toBeVisible();
    expect(screen.getByText("Ready to order")).toBeVisible();
    expect(screen.queryByText(/Production summary/)).toBeNull();
    expect(screen.queryByText(/Packing list/)).toBeNull();
    expect(screen.getByRole("button", { name: "Save as quote" })).toBeEnabled();
    // Ordering uses the frozen programme and its frozen prices.
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Order now" })); });
    expect(mocks.toCart).toHaveBeenCalledWith(expect.objectContaining({ programme: mocks.programme, estimates: { guide: { unit: 50, total: 6000 } } }));
    view.unmount();

    // Once ordered, it points at the order and offers no second order.
    mocks.links = { order: { id: "o1", order_number: "DC-1042" }, quote: null };
    render(<MemoryRouter><ProgrammeBuilder /></MemoryRouter>);
    expect(screen.getByText("Ordered · DC-1042")).toBeVisible();
    expect(screen.getByRole("link", { name: "View order" })).toHaveAttribute("href", "/t/document-centre/main/orders/o1");
    expect(screen.queryByRole("button", { name: "Order now" })).toBeNull();
    mocks.programme = null; mocks.links = { order: null, quote: null };
  });

  it("starts a programme from the welcoming empty state without creating one on render", async () => {
    mocks.create.mockResolvedValue("new-programme");
    render(<MemoryRouter><CustomerProgrammes /></MemoryRouter>);
    expect(mocks.create).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Build your first pack" })); });
    expect(mocks.create).toHaveBeenCalledWith({ name: "New programme", branchId: "main", from: undefined });
  });
});