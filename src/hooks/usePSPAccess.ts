import { useTenantContext } from "@/hooks/useTenantContext";
import { isProductionOnly } from "../../supabase/functions/_shared/psp-access";

export function usePSPAccess() {
  const { membershipRole, isPlatformAdmin } = useTenantContext();
  return isProductionOnly(membershipRole, isPlatformAdmin);
}