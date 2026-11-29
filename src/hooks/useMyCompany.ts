import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useTenantContext } from "@/hooks/useTenantContext";

export interface MyCompany {
  companyId: string;
  companyName: string;
  /** Main contacts manage the shared address book. */
  isAdmin: boolean;
}

/** The signed-in customer's company in the current tenant, if any. */
export function useMyCompany() {
  const { user } = useAuth();
  const { tenantId } = useTenantContext();
  return useQuery({
    queryKey: ["my-company", tenantId, user?.id],
    enabled: !!tenantId && !!user?.id,
    queryFn: async (): Promise<MyCompany | null> => {
      const { data, error } = await (supabase as any)
        .from("tenant_memberships")
        .select("company_id, is_primary_contact, company:company_id (name, trading_name)")
        .eq("tenant_id", tenantId!)
        .eq("profile_id", user!.id)
        .eq("is_active", true)
        .not("company_id", "is", null)
        .order("is_primary_contact", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data?.company_id) return null;
      return {
        companyId: data.company_id,
        companyName: data.company?.trading_name || data.company?.name || "Your company",
        isAdmin: !!data.is_primary_contact,
      };
    },
  });
}
