import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  extractSiteAssets,
  isDocumentCentreSiteHost,
  isDocumentCentreSitePath,
  shouldServeDocumentCentreSite,
} from "@/lib/documentCentreSite";

describe("Document Centre print-service site cutover", () => {
  it("matches only document-centre.com and www.document-centre.com", () => {
    expect(isDocumentCentreSiteHost("document-centre.com")).toBe(true);
    expect(isDocumentCentreSiteHost("www.document-centre.com")).toBe(true);
    expect(isDocumentCentreSiteHost("DOCUMENT-CENTRE.COM.")).toBe(true);
  });

  it("never intercepts printshopsoftware.net, tenant subdomains, custom domains, or previews", () => {
    for (const host of [
      "printshopsoftware.net",
      "www.printshopsoftware.net",
      "asset-print.document-centre.com",
      "calendars.impressonline.co.za",
      "localhost",
      "document-centre.lovable.app",
      "document-centre.jaimar.dev",
    ]) {
      expect(isDocumentCentreSiteHost(host)).toBe(false);
      expect(shouldServeDocumentCentreSite(host, "/")).toBe(false);
    }
  });

  it("routes Document Centre marketing pages to the print-service site", () => {
    for (const path of [
      "/",
      "/printing",
      "/printing/",
      "/printing/tender-document-printing",
      "/other-printing",
      "/training-manual-printing",
      "/document-library",
      "/document-stores",
      "/how-it-works",
      "/contact",
      "/guides/separate-cover-and-body",
    ]) {
      expect(isDocumentCentreSitePath(path)).toBe(true);
      expect(shouldServeDocumentCentreSite("document-centre.com", path)).toBe(true);
    }
  });

  it("keeps storefronts, admin, platform, auth, legal, and software routes on the main app", () => {
    for (const path of [
      "/t/demo/demo",
      "/t/impress-print-calendars",
      "/admin",
      "/admin/orders",
      "/platform",
      "/platform/tenants",
      "/platform/site-preview",
      "/branch",
      "/auth",
      "/auth/callback",
      "/pricing",
      "/try",
      "/guides",
      "/guides/online-print-preview",
      "/legal/dpa",
      "/privacy",
      "/terms",
      "/site-preview/",
    ]) {
      expect(isDocumentCentreSitePath(path)).toBe(false);
      expect(shouldServeDocumentCentreSite("document-centre.com", path)).toBe(false);
    }
  });

  it("builds public/site-preview/index.html with indexable metadata and valid bundle assets", () => {
    const html = readFileSync(resolve(process.cwd(), "public/site-preview/index.html"), "utf8");
    expect(html).not.toContain("noindex");
    const { stylesheets, scripts } = extractSiteAssets(html);
    expect(stylesheets.length).toBeGreaterThan(0);
    expect(scripts.length).toBeGreaterThan(0);
    expect(stylesheets[0]).toMatch(/^\/site-preview\/assets\/.+\.css$/);
    expect(scripts[0]).toMatch(/^\/site-preview\/assets\/.+\.js$/);
  });
});