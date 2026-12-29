import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useTenantContext } from '@/hooks/useTenantContext';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
export function useCompanyApprovals(orderId?: string) {
  const {tenantId}=useTenantContext();const {user}=useAuth();const qc=useQueryClient();
  const query=useQuery({queryKey:['company-approvals',tenantId,user?.id,orderId],enabled:!!tenantId&&!!user,
    queryFn:async()=>{let q=supabase.from('company_order_approvals').select('*,order:order_id(*,order_jobs(*),order_addresses(*),order_adjustments(*),order_consignments(*))').eq('tenant_id',tenantId!);if(orderId)q=q.eq('order_id',orderId);const {data,error}=await q.order('created_at',{ascending:false});if(error)throw error;return data as any[];}});
  const operation=useMutation({mutationFn:async(input:{operation:'settings'|'decide'|'retry_email';company_id?:string;required?:boolean;order_id?:string;decision?:'approved'|'declined';reason?:string})=>{
    const {data,error}=await supabase.functions.invoke('order-engine',{body:{action:'companyApproval',tenant_id:tenantId,...input}});
    if(error){let message=error.message;try{message=(await error.context.json()).error||message;}catch{}throw new Error(message);}if(data?.error)throw new Error(data.error);if(data?.warning)toast.warning(data.warning);return data;},onSuccess:()=>{qc.invalidateQueries({queryKey:['company-approvals']});qc.invalidateQueries({queryKey:['my-company']});qc.invalidateQueries({queryKey:['order-detail']});qc.invalidateQueries({queryKey:['customer-company']});qc.invalidateQueries({queryKey:['customer-companies']});},onError:(e:Error)=>toast.error(e.message)});
  return {...query,operation};
}
