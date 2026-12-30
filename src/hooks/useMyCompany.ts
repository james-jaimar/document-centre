import { companyParty } from "../../supabase/functions/_shared/company-library-rules";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useTenantContext } from "@/hooks/useTenantContext";

export interface MyCompany {
  companyId: string;
  companyName: string;
  /** Main contacts manage the shared address book. */
  isAdmin: boolean;
  requiresApproval: boolean;
  billing: Record<string, any>;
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
        .select("company_id, is_primary_contact, company:company_id (name, trading_name, is_active, require_order_approval, registration_number, vat_number, billing_line1, billing_line2, billing_suburb, billing_city, billing_province, billing_postal_code, billing_country, email, phone)")
        .eq("tenant_id", tenantId!)
        .eq("profile_id", user!.id)
        .eq("is_active", true)
        .not("company_id", "is", null)
        .order("is_primary_contact", { ascending: false })
;
      if (error) throw error;
      const party=companyParty(data??[]);
      if(!party)return null;
      return {companyId:party.id,companyName:party.name,isAdmin:party.isAdmin,requiresApproval:party.requiresApproval,billing:party.company};
    },
  });
}
