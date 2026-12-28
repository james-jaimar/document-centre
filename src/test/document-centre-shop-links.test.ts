import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { engine, softwareDemo } from "../../marketing-site/src/config";
import { resolveStorefrontNavState } from "@/hooks/useStorefrontNav";

describe("Document Centre website ordering destinations", () => {
  it("sends the print-service buttons to the Document Centre shop, not the demo", () => {
    expect(engine.shop).toBe("/t/document-centre/main/shop");
    expect(engine.documents).toBe("/t/document-centre/main/shop/c/document-printing");
    expect(engine.bookshelf).toBe("/t/document-centre/main/bookshelf");
    expect(engine.account).toBe("/t/document-centre/main/account");
    expect(engine.terms).toBe("/t/document-centre/main/terms");
    expect(engine.privacy).toBe("/t/document-centre/main/privacy");
  });

  it("keeps the software demo on the Print Shop Software demo tenant", () => {
    expect(softwareDemo.home).toBe("/t/demo/demo");
  });

  it("uses relative addresses so the links resolve on whichever host serves the site", () => {
    for (const destination of Object.values(engine)) {
      expect(destination.startsWith("/t/")).toBe(true);
    }
  });

  it("points Start printing and Upload your files at the main shop, not only document printing", () => {
    const siteMain = readFileSync("marketing-site/src/main.tsx", "utf8");
    const hero = readFileSync("marketing-site/src/HomeVisualHero.tsx", "utf8");
    expect(siteMain).toContain("<Button to={engine.shop}>Start printing</Button>");
    expect(hero).toContain("href={engine.shop}><Upload size={16}/>Upload your files</a>");
  });
});

describe("storefront navigation when a shop disables its own landing page", () => {
  it("hides Home and keeps the logo on the shop when landing is off and shop is on", () => {
    const nav = resolveStorefrontNavState("/t/document-centre/main", "/t/document-centre/main/shop", false, true);
    expect(nav.showHomeLink).toBe(false);
    expect(nav.homePath).toBe("/t/document-centre/main/shop");
  });

  it("keeps Home pointing at the tenant index when landing is enabled", () => {
    const nav = resolveStorefrontNavState("/t/demo/demo", "/t/demo/demo/shop", true, true);
    expect(nav.showHomeLink).toBe(true);
    expect(nav.homePath).toBe("/t/demo/demo");
  });
});
