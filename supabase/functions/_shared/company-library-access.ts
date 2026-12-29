import { companyParty, paymentPermission } from './company-library-rules.ts';
export async function companyMemberships(admin: any, actor: string, tenant: string) {
  const { data, error } = await admin.from('tenant_memberships').select('company_id,is_primary_contact,app_id,company:company_id(*)').eq('profile_id',actor).eq('tenant_id',tenant).eq('is_active',true);
  if (error) throw new Error('Could not verify company membership');
  return data ?? [];
}
export async function actorCompany(admin: any, actor: string, tenant: string) { return companyParty(await companyMemberships(admin,actor,tenant)); }
export async function requireCompanyAdmin(admin: any, actor: string, company: string, tenant: string) {
  const rows = await companyMemberships(admin,actor,tenant);
  if (!rows.some((m:any) => m.company_id===company && m.is_primary_contact && m.company?.is_active && m.company?.tenant_id===tenant)) throw new Error('Only an active company administrator can do this.');
}
export async function checkCompanyPayment(admin: any, actor: string, order: string) {
  const { data: approval, error } = await admin.from('company_order_approvals').select('status,company_id,tenant_id').eq('order_id',order).maybeSingle();
  if (error) throw new Error('Could not verify company approval');
  if (!approval) return;
  paymentPermission(approval,true);
  await requireCompanyAdmin(admin,actor,approval.company_id,approval.tenant_id);
}
export async function requireCompanyProduction(admin:any,orderId:string) {
  const {data:order,error}=await admin.from('orders').select('approval_company_id,payment_status').eq('id',orderId).maybeSingle();
  if(error)throw new Error('Could not check company production approval');
  if(!order?.approval_company_id)return;
  const {data:approval,error:approvalError}=await admin.from('company_order_approvals').select('status').eq('order_id',orderId).maybeSingle();
  if(approvalError||(approval&&approval.status!=='approved')||order.payment_status!=='paid')throw new Error('Company approval and full payment are required before production.');
}
