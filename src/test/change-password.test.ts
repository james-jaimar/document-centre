import { beforeEach, describe, expect, it, vi } from "vitest";

const { updateUser, signOut } = vi.hoisted(() => ({ updateUser: vi.fn(), signOut: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { updateUser, signOut } } }));

import { changePasswordAndSignOutOthers } from "@/lib/auth/changePassword";

describe("changing a password", () => {
  beforeEach(() => {
    updateUser.mockReset();
    signOut.mockReset();
  });

  it("signs out every other device and keeps this one", async () => {
    updateUser.mockResolvedValue({ error: null });
    signOut.mockResolvedValue({ error: null });
    const result = await changePasswordAndSignOutOthers("new-password-1");
    expect(updateUser).toHaveBeenCalledWith({ password: "new-password-1" });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith({ scope: "others" });
    expect(result).toEqual({ error: null, othersSignedOut: true });
  });

  it("leaves other devices alone when the password was not changed", async () => {
    const error = new Error("weak password");
    updateUser.mockResolvedValue({ error });
    const result = await changePasswordAndSignOutOthers("x");
    expect(signOut).not.toHaveBeenCalled();
    expect(result).toEqual({ error, othersSignedOut: false });
  });

  it("reports when other devices could not be signed out", async () => {
    updateUser.mockResolvedValue({ error: null });
    signOut.mockResolvedValue({ error: new Error("network") });
    const result = await changePasswordAndSignOutOthers("new-password-1");
    expect(result).toEqual({ error: null, othersSignedOut: false });
  });
});
