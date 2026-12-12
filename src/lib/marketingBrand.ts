/** Presentation-only brand selection; never changes tenant identity or routing. */
export function isPrintShopSoftwareHost(hostname: string): boolean {
  return hostname.toLowerCase().replace(/^www\./, "") === "printshopsoftware.net";
}

export function getMarketingBrand(hostname = typeof window === "undefined" ? "" : window.location.hostname) {
  return {
    isPrintShopSoftware: isPrintShopSoftwareHost(hostname),
    name: isPrintShopSoftwareHost(hostname) ? "PrintShop Software" : "Document Centre",
    contactEmail: isPrintShopSoftwareHost(hostname) ? "info@printshopsoftware.net" : "hello@document-centre.com",
  };
}