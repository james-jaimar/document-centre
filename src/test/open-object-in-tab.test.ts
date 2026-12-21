import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: vi.fn() } } }));

import { openObjectInTab } from "@/lib/downloadFile";

describe("openObjectInTab", () => {
  afterEach(() => vi.restoreAllMocks());

  it("opens the tab during the click, then points it at the signed link", async () => {
    const tab = { opener: {}, location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    let resolveUrl: (u: string) => void = () => {};
    const sign = vi.fn(() => new Promise<string>((r) => (resolveUrl = r)));

    const pending = openObjectInTab("production/cover.pdf", sign);
    // The tab already exists before the signed link has arrived.
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(tab.location.href).toBe("");

    resolveUrl("https://files.example/cover.pdf?sig=1");
    await expect(pending).resolves.toBe(true);
    expect(sign).toHaveBeenCalledWith("production/cover.pdf");
    expect(tab.location.href).toBe("https://files.example/cover.pdf?sig=1");
    expect(tab.opener).toBeNull();
    expect(tab.close).not.toHaveBeenCalled();
  });

  it("reports a blocked pop-up so the caller can download instead", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    const sign = vi.fn();
    await expect(openObjectInTab("production/cover.pdf", sign)).resolves.toBe(false);
    expect(sign).not.toHaveBeenCalled();
  });

  it("closes the empty tab when no link comes back", async () => {
    const tab = { opener: {}, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    await expect(openObjectInTab("production/cover.pdf", async () => "")).rejects.toThrow();
    expect(tab.close).toHaveBeenCalled();
  });
});
