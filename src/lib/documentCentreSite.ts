/**
 * Host and path gate for serving the standalone Document Centre print-service
 * website (built from /marketing-site into /public/site-preview) directly on
 * document-centre.com without loading the SaaS app CSS or router.
 */

const EXACT_SITE_PATHS = new Set([
  "/",
  "/printing",
  "/other-printing",
  "/training-manual-printing",
  "/workbook-printing",
  "/wire-bound-printing",
  "/saddle-stitch-printing",
  "/perfect-bound-printing",
  "/document-library",
  "/document-stores",
  "/company-printing",
  "/how-it-works",
  "/training-providers",
  "/resources",
  "/file-preparation",
  "/binding-guide",
  "/delivery",
  "/contact",
  "/for-print-businesses",
]);

const SITE_GUIDE_SLUGS = new Set([
  "print-training-manual-from-word",
  "combine-powerpoint-and-pdf",
  "mixed-colour-black-white-manual",
  "add-tab-dividers",
  "print-small-run-manuals",
  "preview-before-printing",
  "reorder-saved-manual",
  "deliver-manuals-training-venue",
  "mixed-page-sizes",
  "perfect-bound-cover-spine",
  "preview-z-fold-leaflet",
  "separate-cover-and-body",
  "colour-cover-black-white-body",
  "landscape-presentation-printing",
  "saddle-stitch-page-order",
  "how-to-build-training-packs",
  "split-training-print-order-across-venues",
  "combine-copies-lower-print-cost",
  "quotes-purchase-orders-eft-print-orders",
  "choose-packing-method-course-materials",
  "set-up-company-print-account",
  "share-documents-company-bookshelf",
  "team-members-order-company-printing",
  "approve-pay-team-print-orders",
  "company-delivery-addresses-split-deliveries",
]);

export function isDocumentCentreSiteHost(hostname: string): boolean {
  const h = hostname.toLowerCase().trim().replace(/\.$/, "").replace(/^www\./, "");
  return h === "document-centre.com";
}

export function isDocumentCentreSitePath(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (EXACT_SITE_PATHS.has(clean)) return true;
  if (clean.startsWith("/printing/") && clean.length > "/printing/".length) return true;
  if (clean.startsWith("/guides/")) {
    const slug = clean.slice("/guides/".length);
    return SITE_GUIDE_SLUGS.has(slug);
  }
  return false;
}

export function shouldServeDocumentCentreSite(hostname: string, pathname: string): boolean {
  return isDocumentCentreSiteHost(hostname) && isDocumentCentreSitePath(pathname);
}

export function extractSiteAssets(html: string): { stylesheets: string[]; scripts: string[] } {
  const stylesheets: string[] = [];
  const scripts: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi)) {
    if (m[1]) stylesheets.push(m[1]);
  }
  for (const m of html.matchAll(/<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["'][^>]*>/gi)) {
    if (m[1]) scripts.push(m[1]);
  }
  return { stylesheets, scripts };
}

export function mountDocumentCentreSite(html: string): void {
  const { stylesheets, scripts } = extractSiteAssets(html);
  document.documentElement.lang = "en-ZA";
  for (const href of stylesheets) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.crossOrigin = "anonymous";
    link.href = href;
    document.head.appendChild(link);
  }
  for (const src of scripts) {
    const script = document.createElement("script");
    script.type = "module";
    script.crossOrigin = "anonymous";
    script.src = src;
    document.body.appendChild(script);
  }
}