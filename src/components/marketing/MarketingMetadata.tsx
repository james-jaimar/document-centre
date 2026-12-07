import { useEffect } from "react";
import { getMarketingBrand } from "@/lib/marketingBrand";
import printShopIcon from "@/assets/print-shop-software-icon.png.asset.json";

/** Scoped to public pages; tenant layouts retain their own document branding. */
export default function MarketingMetadata({ page = "Web-to-Print Software" }: { page?: string }) {
  const brand = getMarketingBrand();
  useEffect(() => {
    if (!brand.isPrintShopSoftware) return;
    const originalTitle = document.title;
    const title = `${brand.name} — ${page}`;
    const description = "PrintShop Software gives print shops online ordering, artwork uploads, live previews, instant pricing and print-ready production workflows.";
    document.title = title;
    const restorers: Array<() => void> = [];
    const values = [
      ['name', 'description', description],
      ['property', 'og:title', title],
      ['property', 'og:description', description],
      ['property', 'og:site_name', brand.name],
      ['property', 'og:type', 'website'],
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
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) {
      const original = favicon.href;
      const originalType = favicon.getAttribute('type');
      favicon.href = printShopIcon.url;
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
  }, [brand.isPrintShopSoftware, brand.name, page]);
  return null;
}