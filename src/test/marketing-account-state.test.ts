import { describe, expect, it } from "vitest";
import { accountStateFromSession } from "../../marketing-site/src/account";

/**
 * The public website must never show "My account" to a visitor who has only
 * been browsing: those sessions are anonymous Supabase users, exactly like the
 * ones the shop creates for guests.
 */
const session = (isAnonymous: boolean | undefined) => ({
  access_token: "stored-token",
  user: isAnonymous === undefined ? {} : { is_anonymous: isAnonymous },
});

describe("public website sign-in state", () => {
  it("keeps a visitor with no stored session signed out", () => {
    expect(accountStateFromSession(null)).toBe("guest");
  });

  it("keeps a guest browsing session signed out", () => {
    expect(accountStateFromSession(session(true))).toBe("guest");
  });

  it("shows a real account as signed in", () => {
    expect(accountStateFromSession(session(false))).toBe("member");
  });

  it("treats a session without the anonymous flag as a real account", () => {
    expect(accountStateFromSession(session(undefined))).toBe("member");
  });

  it("ignores a stored entry with no access token", () => {
    expect(accountStateFromSession({ access_token: "", user: { is_anonymous: false } })).toBe("guest");
  });
});
