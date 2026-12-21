import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { getMarketingBrand } from "@/lib/marketingBrand";
import { getMarketingPageUrl } from "@/lib/marketingSeo";

/** Scoped to public pages; tenant layouts retain their own document branding. */
export default function MarketingMetadata({ page = "Web-to-Print Software" }: { page?: string }) {
  const brand = getMarketingBrand();
  const { pathname } = useLocation();
  useEffect(() => {
    const originalTitle = document.title;
    const title = `${brand.name} — ${page}`;
    const description = page === "Pricing"
      ? `Compare ${brand.name} Core and Multi-Branch plans for branded online print ordering, artwork checking and production workflows, with personal one-to-one onboarding.`
      : page === "Contact"
        ? `Talk to ${brand.name} about your print shop's online storefront, products, pricing and workflow. Get personal help choosing the right web-to-print setup.`
        : `${brand.name} gives print shops a branded online storefront, artwork uploads, live previews, instant pricing and print-ready production workflows, with personal one-to-one onboarding.`;
    const url = getMarketingPageUrl(pathname);
    document.title = title;
    const restorers: Array<() => void> = [];
    const values = [
      ['name', 'description', description],
      ['property', 'og:title', title],
      ['property', 'og:description', description],
      ['property', 'og:site_name', brand.name],
      ['property', 'og:type', 'website'],
      ['property', 'og:url', url],
      ['name', 'twitter:title', title],
      ['name', 'twitter:description', description],
      ['name', 'twitter:card', 'summary_large_image'],
    ];
    values.forEach(([attribute, key, value]) => {
      const existing = document.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
      const meta = existing ?? document.createElement('meta');
      const original = meta.content;
      meta.setAttribute(attribute, key);
      meta.content = value;
      if (!existing) document.head.appendChild(meta);
      restorers.push(() => { if (existing) meta.content = original; else meta.remove(); });
    });
    const existingCanonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const canonical = existingCanonical ?? document.createElement('link');
    const originalHref = canonical.getAttribute('href');
    canonical.rel = 'canonical';
    canonical.href = url;
    if (!existingCanonical) document.head.appendChild(canonical);
    restorers.push(() => {
      if (!existingCanonical) canonical.remove();
      else if (originalHref !== null) canonical.setAttribute('href', originalHref);
    });
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon && brand.isPrintShopSoftware) {
      const original = favicon.href;
      const originalType = favicon.getAttribute('type');
      favicon.href = "/favicon-printshop.png";
      favicon.type = 'image/png';
      restorers.push(() => {
        favicon.href = original;
        if (originalType === null) favicon.removeAttribute('type');
        else favicon.type = originalType;
      });
    }
    return () => {
      document.title = originalTitle;
      restorers.forEach(restore => restore());
    };
  }, [brand.isPrintShopSoftware, brand.name, page, pathname]);
  return null;
}