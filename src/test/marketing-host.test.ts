import { describe, expect, it } from "vitest";
import { isPrintShopSoftwareHost } from "@/lib/marketingBrand";
import { isPlatformHost } from "@/lib/tenantUrl";

describe("Separate public website host selection", () => {
  it("selects the software identity only on its exact domain and www alias", () => {
    expect(isPrintShopSoftwareHost("printshopsoftware.net")).toBe(true);
    expect(isPrintShopSoftwareHost("www.printshopsoftware.net")).toBe(true);
    expect(isPrintShopSoftwareHost("PRINTSHOPSOFTWARE.NET")).toBe(true);
  });
  it("keeps Document Centre and its staged preview outside the software identity", () => {
    expect(isPrintShopSoftwareHost("document-centre.com")).toBe(false);
    expect(isPrintShopSoftwareHost("localhost")).toBe(false);
    expect(isPrintShopSoftwareHost("document-centre.lovable.app")).toBe(false);
  });
  it("keeps customer domains outside the platform and software identity", () => {
    expect(isPrintShopSoftwareHost("calendars.impressonline.co.za")).toBe(false);
    expect(isPlatformHost("calendars.impressonline.co.za")).toBe(false);
    expect(isPrintShopSoftwareHost("shop.printshopsoftware.net")).toBe(false);
    expect(isPrintShopSoftwareHost("printshopsoftware.net.example.com")).toBe(false);
    expect(isPlatformHost("printshopsoftware.net")).toBe(true);
    expect(isPlatformHost("document-centre.com")).toBe(true);
  });
});