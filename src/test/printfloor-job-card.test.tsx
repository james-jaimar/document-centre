import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({ enabled: true, error: null as unknown, rpc: vi.fn(), invoke: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (name: string, args: unknown) => {
      state.rpc(name, args);
      return Promise.resolve({ data: state.enabled, error: state.error });
    },
    from: () => {
      const query: any = {};
      query.select = query.eq = () => query;
      query.maybeSingle = async () => ({ data: null, error: null });
      return query;
    },
    functions: { invoke: (...args: unknown[]) => state.invoke(...args) },
  },
}));

import { PrintFloorJobCard } from "@/components/orders/detail/PrintFloorJobCard";

function mountCard() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PrintFloorJobCard jobId="branch-job" tenantId="shop" />
  </QueryClientProvider>);
}

beforeEach(() => {
  state.enabled = true;
  state.error = null;
  state.rpc.mockClear();
  state.invoke.mockReset().mockResolvedValue({ data: { status: "sent" }, error: null });
});

describe("PrintFloor job card", () => {
  it("shows and sends a permitted branch job without reading connection settings", async () => {
    mountCard();
    fireEvent.click(await screen.findByRole("button", { name: "Send to PrintFloor" }));
    expect(state.rpc).toHaveBeenCalledWith("printfloor_job_enabled", { p_job_id: "branch-job" });
    await waitFor(() => expect(state.invoke).toHaveBeenCalledWith("printfloor-dispatch", {
      body: { action: "send", job_id: "branch-job", force: false },
    }));
  });

  it("does not offer dispatch for a disabled or inaccessible job", async () => {
    state.enabled = false;
    mountCard();
    await waitFor(() => expect(state.rpc).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Send to PrintFloor" })).not.toBeInTheDocument();
    expect(state.invoke).not.toHaveBeenCalled();
  });

  it("reports a failed access lookup rather than silently treating it as switched off", async () => {
    state.error = { message: "lookup failed" };
    mountCard();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not check PrintFloor access");
    expect(state.invoke).not.toHaveBeenCalled();
  });
});