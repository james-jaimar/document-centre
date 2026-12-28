import { describe, expect, it } from "vitest";
import { engine, softwareDemo } from "../../marketing-site/src/config";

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
});
