import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { campaignAnalyticsFields, captureCampaignAttribution } from "@/lib/marketingAttribution";
import { isPrintShopSoftwareHost } from "@/lib/marketingBrand";

/**
 * Preserve legacy tenant/platform page views. PrintShop Software uses GA4
 * enhanced measurement for History API navigation, not manual page views.
 */
export function useGAPageViews() {
  const location = useLocation();

  useEffect(() => {
    if (typeof window === "undefined") return;
    const attribution = captureCampaignAttribution(location.search);
    if (isPrintShopSoftwareHost(window.location.hostname)) return;
    const gtag = (window as any).gtag;
    if (typeof gtag !== "function") return;

    const pagePath = location.pathname + location.search;
    const pageLocation = window.location.href;
    const pageTitle = document.title;

    gtag("event", "page_view", {
      page_path: pagePath,
      page_location: pageLocation,
      page_title: pageTitle,
      ...campaignAnalyticsFields(attribution),
    });
  }, [location.pathname, location.search]);
}
