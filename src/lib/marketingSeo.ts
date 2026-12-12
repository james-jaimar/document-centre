import { isPrintShopSoftwareHost } from "./marketingBrand";

/** Canonical software pages use the apex; other storefronts keep their own origin. */
export function getMarketingPageUrl(path: string, origin = window.location.origin): string {
  const source = new URL(origin);
  const canonicalOrigin = isPrintShopSoftwareHost(source.hostname)
    ? "https://printshopsoftware.net"
    : source.origin;
  const pathname = new URL(path, `${canonicalOrigin}/`).pathname.replace(/\/+$/, "") || "/";
  return `${canonicalOrigin}${pathname}`;
}