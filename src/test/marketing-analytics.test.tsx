import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useGAPageViews } from "@/hooks/useGAPageViews";
import * as marketingBrand from "@/lib/marketingBrand";

const route = vi.hoisted(() => ({ pathname: "/", search: "" }));
vi.mock("react-router-dom", () => ({ useLocation: () => ({ ...route }) }));
vi.mock("@/lib/marketingAttribution", () => ({
  captureCampaignAttribution: vi.fn(() => ({})),
  campaignAnalyticsFields: vi.fn(() => ({})),
}));

const html = readFileSync("index.html", "utf8");
const analytics = html.match(/<script id="site-google-analytics">([\s\S]*?)<\/script>/)![1];

describe("Host-specific Analytics destination", () => {
  it.each(["printshopsoftware.net", "www.printshopsoftware.net", "PRINTSHOPSOFTWARE.NET"])(
    "loads only the software property on %s", (hostname) => {
      const appendChild = vi.fn();
      const context: any = { location: { hostname }, document: {
        createElement: () => ({}), head: { appendChild },
      } };
      context.window = context;
      runInNewContext(analytics, context);
      expect(appendChild).toHaveBeenCalledTimes(1);
      expect(appendChild.mock.calls[0][0].src).toBe("https://www.googletagmanager.com/gtag/js?id=G-RGQQXWD09Y");
      expect(context.dataLayer.map((args: IArguments) => Array.from(args)))
        .toContainEqual(["config", "G-RGQQXWD09Y"]);
      expect(context.dataLayer.some((args: IArguments) => args[1] === "G-12WFPWNXJX")).toBe(false);
    },
  );

  it.each(["document-centre.com", "localhost", "document-centre.lovable.app", "shop.printshopsoftware.net", "printshopsoftware.net.example.com"])(
    "preserves the existing property on %s", (hostname) => {
      const appendChild = vi.fn();
      const context: any = { location: { hostname }, document: {
        createElement: () => ({}), head: { appendChild },
      } };
      context.window = context;
      runInNewContext(analytics, context);
      expect(appendChild.mock.calls[0][0].src).toBe("https://www.googletagmanager.com/gtag/js?id=G-12WFPWNXJX");
      expect(context.dataLayer.map((args: IArguments) => Array.from(args)))
        .toContainEqual(["config", "G-12WFPWNXJX"]);
    },
  );
});

describe("Software page views are not sent twice", () => {
  beforeEach(() => { route.pathname = "/"; route.search = ""; });
  it("leaves initial and subsequent software page views to enhanced measurement", () => {
    const gtag = vi.fn();
    vi.spyOn(marketingBrand, "isPrintShopSoftwareHost").mockReturnValue(true);
    vi.stubGlobal("gtag", gtag);
    try {
      const { rerender, unmount } = renderHook(() => useGAPageViews());
      route.pathname = "/pricing";
      rerender();
      expect(gtag).not.toHaveBeenCalled();
      unmount();
    } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });
  it("retains legacy tenant/platform page views", () => {
    const gtag = vi.fn();
    vi.spyOn(marketingBrand, "isPrintShopSoftwareHost").mockReturnValue(false);
    vi.stubGlobal("gtag", gtag);
    try {
      const { unmount } = renderHook(() => useGAPageViews());
      expect(gtag).toHaveBeenCalledWith("event", "page_view", expect.objectContaining({ page_path: "/" }));
      unmount();
    } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });
});