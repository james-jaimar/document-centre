import { describe, expect, it } from "vitest";
import { getMarketingPageUrl } from "@/lib/marketingSeo";

describe("Marketing search URL identity", () => {
  it.each([
    ["https://printshopsoftware.net", "/pricing", "https://printshopsoftware.net/pricing"],
    ["https://www.printshopsoftware.net", "/guides/automated-preflight-file-checking", "https://printshopsoftware.net/guides/automated-preflight-file-checking"],
    ["http://PRINTSHOPSOFTWARE.NET", "/", "https://printshopsoftware.net/"],
    ["https://printshopsoftware.net", "/pricing/?utm_source=google#plans", "https://printshopsoftware.net/pricing"],
    ["https://document-centre.com", "/contact", "https://document-centre.com/contact"],
    ["https://shop.printshopsoftware.net", "/t/demo/shop", "https://shop.printshopsoftware.net/t/demo/shop"],
    ["https://printshopsoftware.net.example.com", "/pricing", "https://printshopsoftware.net.example.com/pricing"],
    ["http://localhost:8080", "/guides/", "http://localhost:8080/guides"],
  ])("keeps %s %s on the correct canonical origin", (origin, path, expected) => {
    expect(getMarketingPageUrl(path, origin)).toBe(expected);
  });
});