import { describe, expect, it, vi } from "vitest";
import { canAccessPrintFloorJob } from "../../supabase/functions/_shared/printfloor-access";

describe("PrintFloor caller-scoped authorisation", () => {
  it("asks the database about the specific job using the caller's client", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    expect(await canAccessPrintFloorJob({ rpc }, "branch-job")).toBe(true);
    expect(rpc).toHaveBeenCalledWith("printfloor_can_access_job", { p_job_id: "branch-job" });
  });

  it("denies a job outside the caller's permitted branch", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
    expect(await canAccessPrintFloorJob({ rpc }, "other-branch-job")).toBe(false);
  });

  it("fails closed when the permission check errors or returns no boolean", async () => {
    for (const response of [{ data: true, error: { message: "denied" } }, { data: null, error: null }]) {
      expect(await canAccessPrintFloorJob({ rpc: vi.fn().mockResolvedValue(response) }, "job")).toBe(false);
    }
  });
});