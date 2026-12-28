import { Navigate } from "react-router-dom";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useStorefrontPages } from "@/hooks/useStorefrontPages";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import CustomerDashboard from "@/pages/dashboard/CustomerDashboard";
import StorefrontHome from "@/pages/storefront/StorefrontHome";

/**
 * Tenant home. Renders the ecommerce landing page when the platform admin
 * has enabled it, redirects straight to the shop when landing is off and
 * shop is on, and otherwise falls back to the standard customer dashboard.
 */
export default function StorefrontIndex() {
  const { tenantId } = useTenantContext();
  const { isPageEnabled, isLoading } = useStorefrontPages(tenantId);
  const { tenantPath } = useTenantSlug();

  if (tenantId && isLoading) return null;
  if (isPageEnabled("landing")) return <StorefrontHome />;
  if (isPageEnabled("shop")) return <Navigate to={tenantPath("shop")} replace />;
  return <CustomerDashboard />;
}
