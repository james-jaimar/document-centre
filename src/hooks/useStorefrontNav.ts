import { useTenantContext } from "@/hooks/useTenantContext";
import { useStorefrontPages } from "@/hooks/useStorefrontPages";
import { useTenantSlug } from "@/hooks/useTenantSlug";

export function resolveStorefrontNavState(
  tenantIndexPath: string,
  shopPath: string,
  landingEnabled: boolean,
  shopEnabled: boolean,
) {
  const shopIsHome = !landingEnabled && shopEnabled;
  return {
    /** Tenant index — storefront landing, shop when landing is off, or Print Centre dashboard. */
    homePath: shopIsHome ? shopPath : tenantIndexPath,
    shopPath,
    landingEnabled,
    shopEnabled,
    /** Hide the redundant "Home" nav item when the shop itself is the entry page. */
    showHomeLink: !shopIsHome,
  };
}

/**
 * Nav targets that respect per-tenant ecommerce storefront pages.
 *
 * When a storefront tenant disables its own landing page while keeping its
 * shop enabled, the shop becomes the entry page: the logo stays on the shop
 * and the redundant "Home" nav item is hidden.
 */
export function useStorefrontNav() {
  const { tenantId } = useTenantContext();
  const { isPageEnabled } = useStorefrontPages(tenantId);
  const { tenantPath } = useTenantSlug();

  return resolveStorefrontNavState(
    tenantPath(""),
    tenantPath("shop"),
    isPageEnabled("landing"),
    isPageEnabled("shop"),
  );
}
