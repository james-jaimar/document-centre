import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  view: null as any,
  tables: {} as Record<string, any[]>,
}));

vi.mock("@/integrations/supabase/client", () => {
  const builder = (rows: any[]) => {
    const b: any = {};
    for (const m of ["select", "eq", "neq", "or", "order", "limit"]) b[m] = () => b;
    b.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null });
    b.then = (resolve: any) => resolve({ data: rows, error: null });
    return b;
  };
  return {
    supabase: {
      functions: { invoke: vi.fn(async () => ({ data: state.view, error: null })) },
      from: (table: string) => builder(state.tables[table] ?? []),
    },
  };
});

import { PrintFloorPanel } from "@/components/printfloor/PrintFloorPanel";

const renderPanel = (props: { canSetAvailability?: boolean }) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PrintFloorPanel tenantId="shop-1" {...props} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  state.tables = {};
});

describe("PrintFloor settings", () => {
  it("hides every setting from a shop the system area has not switched on", async () => {
    state.view = { available: false, connection: null, has_key: false, inbound_url: null };
    renderPanel({});
    expect(await screen.findByText(/isn't switched on for your print shop yet/)).toBeInTheDocument();
    expect(screen.queryByText("Connection")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Available to this print shop")).not.toBeInTheDocument();
  });

  it("shows the system area the availability switch, the connection and the shop's rules in plain words", async () => {
    state.view = {
      available: true,
      has_key: true,
      inbound_url: "https://example.test/functions/v1/printfloor-inbound",
      connection: {
        id: "conn-1", tenant_id: "shop-1", is_available: true, is_enabled: false, auto_send: true,
        endpoint_url: "https://factory.test/functions/v1/printshop-bridge", secret_hint: "ab12",
        stages_synced_at: null, last_tested_at: null, last_test_ok: null, last_error: null,
      },
    };
    state.tables = {
      printfloor_stages: [{
        id: "st-1", external_stage_id: "x", name: "Gloss Lamination", group_name: "Finishing", order_index: 1,
        supports_parts: false, is_active: true, on_start_status: null, on_complete_status: null,
        specifications: [{ id: "sp-1", name: "Gloss Film Lamination 1 side", speed_per_hour: 1000, setup_minutes: 20, speed_unit: "sheets_per_hour" }],
      }],
      printfloor_stage_rules: [{
        id: "r-1", tenant_id: "shop-1", match_type: "option", product_family_id: null, option_name: "Finishing Option",
        option_value: "gloss lam", value_match: "contains", stage_id: "st-1", part: "cover", is_active: true,
        specification_id: "sp-1", specification_name: "Gloss Film Lamination 1 side",
      }],
    };
    renderPanel({ canSetAvailability: true });
    expect(await screen.findByLabelText("Available to this print shop")).toBeChecked();
    expect(await screen.findByText(/A key exists, ending in ab12/)).toBeInTheDocument();
    expect(await screen.findByText(/When Finishing Option contains “gloss lam”/)).toBeInTheDocument();
    expect(await screen.findByText(/· Gloss Film Lamination 1 side/)).toBeInTheDocument();
    expect(await screen.findByText(/1 option: Gloss Film Lamination 1 side/)).toBeInTheDocument();
    expect(screen.getByLabelText("4. Send jobs to PrintFloor")).not.toBeChecked();
  });
});
