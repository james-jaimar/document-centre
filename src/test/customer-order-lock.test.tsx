import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { canCustomerCancel, reopenBlocker } from "../../supabase/functions/order-engine/customer-order-rules";
import { ManageOrderActions, ManageOrderNote } from "@/components/customer/ManageOrderActions";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock("@/hooks/useTenantSlug", () => ({ useTenantSlug: () => ({ slug: "shop", tenantPath: (p: string) => `/t/shop/${p}` }) }));

// A brand-new unpaid order exactly as the system saves it today.
const placed = { id: "o1", order_number: "INV-1", admin_status: "new_order", order_status: "confirmed", customer_status: "awaiting_payment", amount_paid: 0 };
const newJob = { id: "j1", job_status: "new_job", configuration: { raw_spec: {} } };

describe("what a customer may do with a placed order", () => {
  it("lets them cancel a new unpaid order that the branch has not started", () => {
    expect(canCustomerCancel(placed, [newJob, newJob, newJob])).toBe(true);
    expect(canCustomerCancel({ ...placed, admin_status: "under_review" }, [newJob])).toBe(true);
  });
  it("stops cancelling once the branch has picked the order up", () => {
    expect(canCustomerCancel({ ...placed, admin_status: "approved" }, [newJob])).toBe(false);
    expect(canCustomerCancel({ ...placed, admin_status: "in_production" }, [newJob])).toBe(false);
    expect(canCustomerCancel(placed, [newJob, { job_status: "in_production" }])).toBe(false);
    expect(canCustomerCancel({ ...placed, order_status: "cancelled" }, [newJob])).toBe(false);
  });
  it("reopens ordinary documents as a new order but not company, programme or artwork-layout items", () => {
    expect(reopenBlocker(placed, [newJob])).toBeNull();
    expect(reopenBlocker({ ...placed, metadata: { programme_id: "p" } }, [newJob])).toMatch(/Programme/);
    expect(reopenBlocker(placed, [{ ...newJob, configuration: { company_library: { bookshelf_id: "b" } } }])).toMatch(/company bookshelf/);
    expect(reopenBlocker(placed, [{ ...newJob, configuration: { photo_prints: {} } }])).toMatch(/place a new one/);
    expect(reopenBlocker({ ...placed, admin_status: "approved" }, [newJob])).toMatch(/message the branch/);
  });
});

function panel(order: any, jobs: any[]) {
  return render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ManageOrderActions order={order} jobs={jobs} /><ManageOrderNote order={order} jobs={jobs} /></MemoryRouter></QueryClientProvider>);
}

describe("Manage order menu", () => {
  it("offers only cancel and cancel-and-edit on a new order — never artwork or quantity changes", async () => {
    panel(placed, [newJob]);
    fireEvent.keyDown(screen.getByRole("button", { name: "Manage" }), { key: "Enter" });
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Cancel & edit as new order", "Cancel order"]);
    items.forEach((item) => expect(item).not.toHaveAttribute("data-disabled"));
    expect(screen.queryByText(/Update artwork/i)).toBeNull();
    expect(screen.queryByText(/Change items/i)).toBeNull();
    expect(screen.queryByText(/Switch to/i)).toBeNull();
  });
  it("keeps cancel available but blocks reopening a programme order, and says why", async () => {
    panel({ ...placed, metadata: { programme_id: "p" } }, [newJob]);
    fireEvent.keyDown(screen.getByRole("button", { name: "Manage" }), { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Cancel & edit as new order" })).toHaveAttribute("data-disabled");
    expect(screen.getByRole("menuitem", { name: "Cancel order" })).not.toHaveAttribute("data-disabled");
    expect(screen.getByText(/Programme/)).toBeInTheDocument();
  });
  it("offers nothing once the branch has started", () => {
    panel({ ...placed, admin_status: "in_production" }, [{ ...newJob, job_status: "in_production" }]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/can no longer be cancelled or changed here/)).toBeInTheDocument();
  });
  it("shows nothing at all on a cancelled order", () => {
    const { container } = panel({ ...placed, order_status: "cancelled" }, [newJob]);
    expect(container).toBeEmptyDOMElement();
  });
});
