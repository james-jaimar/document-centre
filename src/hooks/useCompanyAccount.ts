import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useTenantContext } from '@/hooks/useTenantContext';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
export type CompanyDetails = Record<string, string>;
export type CompanyMember = { id: string; name: string; email: string; isAdmin: boolean };
export type CompanyInvitation = { id: string; email: string; make_admin: boolean; expires_at: string };
export function useCompanyAccount(companyId?: string, isAdmin = false) {
  const { tenantId } = useTenantContext(); const { user } = useAuth(); const qc = useQueryClient();
  async function invoke(input: Record<string, unknown>) {
    const { data, error } = await supabase.functions.invoke('company-account', { body: { ...input, tenant_id: tenantId } });
    if (error) { let message = error.message; try { message = (await error.context.json()).error || message; } catch {} throw new Error(message); }
    if (data?.error) throw new Error(data.error);
    return data;
  }
  const query = useQuery<{ members: CompanyMember[]; invitations: CompanyInvitation[] }>({
    queryKey: ['company-team', tenantId, companyId, user?.id, isAdmin], enabled: !!tenantId && !!user && !!companyId && isAdmin,
    queryFn: () => invoke({ operation: 'list', company_id: companyId }),
  });
  const operation = useMutation({ mutationFn: invoke, onSuccess: () => {
    for (const key of ['company-team','my-company','customer-companies','customer-company','customer-addresses','company-approvals','bookshelf','tenant-memberships']) qc.invalidateQueries({ queryKey: [key] });
  }, onError: (e: Error) => toast.error(e.message) });
  return { ...query, operation };
}
