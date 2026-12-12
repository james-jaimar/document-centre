/** Fixed recipients only: never accept a destination address from form input. */
export function contactSiteForOrigin(origin: string | null) {
  let hostname = "";
  try { hostname = new URL(origin ?? "").hostname.toLowerCase(); } catch { /* legacy client */ }
  const software = hostname === "printshopsoftware.net" || hostname === "www.printshopsoftware.net";
  return {
    name: software ? "PrintShop Software" : "Document Centre",
    contactEmail: software ? "info@printshopsoftware.net" : "hello@document-centre.com",
    siteUrl: software ? "https://printshopsoftware.net" : "https://document-centre.com",
  };
}