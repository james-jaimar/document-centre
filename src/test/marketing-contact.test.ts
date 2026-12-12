import { describe, expect, it } from "vitest";
import { getMarketingBrand } from "@/lib/marketingBrand";
import { contactSiteForOrigin } from "../../supabase/functions/submit-contact/contact-site";

describe("Public contact addresses", () => {
  it.each(["printshopsoftware.net", "www.printshopsoftware.net"])("uses the software inbox on %s", (host) => {
    expect(getMarketingBrand(host).contactEmail).toBe("info@printshopsoftware.net");
    expect(contactSiteForOrigin(`https://${host}`).contactEmail).toBe("info@printshopsoftware.net");
  });
  it.each(["document-centre.com", "localhost", "shop.printshopsoftware.net", "printshopsoftware.net.example.com"])("preserves the existing inbox on %s", (host) => {
    expect(getMarketingBrand(host).contactEmail).toBe("hello@document-centre.com");
    expect(contactSiteForOrigin(`https://${host}`).contactEmail).toBe("hello@document-centre.com");
  });
  it("does not accept an arbitrary destination via the origin", () => {
    expect(contactSiteForOrigin("mailto:attacker@example.com").contactEmail).toBe("hello@document-centre.com");
    expect(contactSiteForOrigin(null).contactEmail).toBe("hello@document-centre.com");
  });
});