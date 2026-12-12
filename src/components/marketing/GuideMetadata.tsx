import { useEffect } from "react";
import { getMarketingBrand } from "@/lib/marketingBrand";
import { getMarketingPageUrl } from "@/lib/marketingSeo";

interface Props { title: string; description: string; path: string; jsonLd?: object }

/** Per-page title, description, canonical and JSON-LD for public guide pages. */
export default function GuideMetadata({ title, description, path, jsonLd }: Props) {
  const brand = getMarketingBrand();
  useEffect(() => {
    const prevTitle = document.title;
    const fullTitle = `${title} | ${brand.name}`;
    document.title = fullTitle;
    const url = getMarketingPageUrl(path);
    const restorers: Array<() => void> = [];
    const setMeta = (attr: string, key: string, value: string) => {
      const existing = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
      const meta = existing ?? document.createElement("meta");
      const original = meta.content;
      meta.setAttribute(attr, key);
      meta.content = value;
      if (!existing) document.head.appendChild(meta);
      restorers.push(() => (existing ? (meta.content = original) : meta.remove()));
    };
    setMeta("name", "description", description);
    setMeta("property", "og:title", fullTitle);
    setMeta("property", "og:description", description);
    setMeta("property", "og:url", url);
    setMeta("property", "og:type", jsonLd ? "article" : "website");
    setMeta("property", "og:site_name", brand.name);
    setMeta("name", "twitter:title", fullTitle);
    setMeta("name", "twitter:description", description);
    setMeta("name", "twitter:card", "summary_large_image");
    const existingCanonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const canonical = existingCanonical ?? document.createElement("link");
    const originalHref = canonical.href;
    canonical.rel = "canonical";
    canonical.href = url;
    if (!existingCanonical) document.head.appendChild(canonical);
    restorers.push(() => (existingCanonical ? (canonical.href = originalHref) : canonical.remove()));
    let script: HTMLScriptElement | null = null;
    if (jsonLd) {
      script = document.createElement("script");
      script.type = "application/ld+json";
      script.text = JSON.stringify(jsonLd);
      document.head.appendChild(script);
    }
    return () => {
      document.title = prevTitle;
      restorers.forEach((r) => r());
      script?.remove();
    };
  }, [title, description, path, jsonLd, brand.name]);
  return null;
}
