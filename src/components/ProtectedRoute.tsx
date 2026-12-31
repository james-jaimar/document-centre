import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useTenantContext } from "@/hooks/useTenantContext";
import { usePSPAccess } from "@/hooks/usePSPAccess";
import { pspPathAllowed } from "../../supabase/functions/_shared/psp-access";
import { parseTenantPath, buildTenantPath } from "@/lib/tenantUrl";
import type { Database } from "@/integrations/supabase/types";

type AppRole = Database["public"]["Enums"]["app_role"];

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: AppRole[];
  /** Optional tenant_memberships.role values that also grant access */
  allowedMembershipRoles?: string[];
}

export function ProtectedRoute({ children, allowedRoles, allowedMembershipRoles }: ProtectedRouteProps) {
  const { user, roles, loading } = useAuth();
  const { memberships, loading: tenantLoading } = useTenantContext();
  const location = useLocation();
  const isPSP = usePSPAccess();

  if (loading || tenantLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }

  const { slug, branchSlug } = parseTenantPath(location.pathname);
  const fallback = slug
    ? buildTenantPath(slug, branchSlug, "dashboard")
    : "/dashboard";

  // Treat anonymous (storefront-bootstrap) sessions as unauthenticated
  // for protected pages — they need to actually sign in.
  const isAnonymous = (user as any)?.is_anonymous === true;

  if (!user || isAnonymous) {
    const authPath = slug
      ? buildTenantPath(slug, branchSlug, "auth")
      : "/auth";
    // Preserve the original target so we can bounce back after login.
    const target = `${location.pathname}${location.search}${location.hash}`;
    const redirectQs = `?redirect=${encodeURIComponent(target)}`;
    return <Navigate to={`${authPath}${redirectQs}`} replace />;
  }

  const hasAppRole = allowedRoles ? allowedRoles.some((r) => roles.includes(r)) : false;
  const hasMembershipRole = allowedMembershipRoles
    ? memberships.some((m) => m.is_active && allowedMembershipRoles.includes(m.role))
    : false;

  if ((allowedRoles || allowedMembershipRoles) && !hasAppRole && !hasMembershipRole) {
    return <Navigate to={fallback} replace />;
  }

  if (isPSP && location.pathname.startsWith("/admin") && !pspPathAllowed(location.pathname)) {
    return <Navigate to="/admin/orders" replace />;
  }

  return <>{children}</>;
}
