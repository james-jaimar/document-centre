import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import ProgrammeBuilder from "@/pages/dashboard/ProgrammeBuilder";
import CustomerProgrammes from "@/pages/dashboard/CustomerProgrammes";

const mocks = vi.hoisted(() => ({ save: vi.fn(), create: vi.fn(), list: [] as any[] }));
vi.mock("@/hooks/useProgrammes", () => ({
  useBuildAPackEnabled: () => ({ data: true }),
  useProgramme: () => ({ data: { name: "Health & Safety Training", reference: "", needed_by: "", updated_at: "2026-12-28", status: "draft", plan: { documents: [], packs: [], locations: [] } } }),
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
    expect(screen.getByRole("button", { name: "Submit programme" })).toBeDisabled();
    expect(screen.getByRole("complementary", { name: "Programme overview" })).toBeVisible();
  });

  it("starts a programme from the welcoming empty state without creating one on render", async () => {
    mocks.create.mockResolvedValue("new-programme");
    render(<MemoryRouter><CustomerProgrammes /></MemoryRouter>);
    expect(mocks.create).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Build your first pack" })); });
    expect(mocks.create).toHaveBeenCalledWith({ name: "New programme", branchId: "main", from: undefined });
  });
});