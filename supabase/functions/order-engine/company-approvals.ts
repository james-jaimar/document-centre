import { z } from 'npm:zod@3.25.76';
import { actorCompany, requireCompanyAdmin, companyMemberships } from '../_shared/company-library-access.ts';
import { assertLibrarySpec, stableValue } from '../_shared/company-library-rules.ts';
import { consignmentRows } from './consignments.ts';
import { packingAdjustmentRows } from './programmes.ts';
import { enqueueEmail } from '../_shared/email-queue.ts';
import { kickEmailWorker } from '../_shared/email-kick.ts';
import { deleteS3Objects } from '../_shared/s3Delete.ts';

export async function companyCheckout(admin:any, actor:string, tenant:string, payload:any) {
  const party = await actorCompany(admin,actor,tenant);
  if (!party?.requiresApproval) return null;
  const c = party.company;
  if (c.tenant_id !== tenant) throw new Error('Invalid company tenant');
  const { data: admins, error } = await admin.from('tenant_memberships').select('profile_id,profiles:profile_id(email)').eq('company_id',party.id).eq('tenant_id',tenant).eq('is_active',true).eq('is_primary_contact',true);
  if (error || !admins?.some((a:any)=>a.profiles?.email)) throw new Error('Your company needs an administrator with an email address before ordering.');
  const { data: addresses, error: addressError } = await admin.from('customer_addresses').select('*').eq('company_id',party.id).eq('tenant_id',tenant);
  if (addressError || !addresses?.length) throw new Error('Ask your company administrator to add an approved company delivery address.');
  const match = (a:any) => addresses.some((b:any)=>['line1','city','postal_code'].every(k=>String(a?.[k]??'').trim().toLowerCase()===String(b[k]??'').trim().toLowerCase()));
  if (payload.fulfillment_type !== 'delivery' || (payload.delivery_address && !match(payload.delivery_address))) throw new Error('Choose delivery to an approved company address.');
  for (const dest of payload.consignments??[]) if (!match(dest.address)) throw new Error('Every delivery must use an approved company address.');
  if (payload.programme) {
    const { data: p } = await admin.from('print_programmes').select('plan').eq('id',payload.programme.id).eq('profile_id',actor).eq('tenant_id',tenant).single();
    for (const location of p?.plan?.locations??[]) if (!match(location.address??location)) throw new Error('Every programme destination must use an approved company address.');
  }
  payload.billing_address={contact_name:c.name,company_name:c.trading_name||c.name,line1:c.billing_line1,line2:c.billing_line2,city:c.billing_city,province:c.billing_province,postal_code:c.billing_postal_code,country:c.billing_country||'South Africa',email:c.email,phone:c.phone};
  if (!payload.billing_address.line1 || !payload.billing_address.city) throw new Error('Ask the shop to complete your company billing address.');
  const cart = payload.order?.metadata?.cart_order_id;
  if (!cart) throw new Error('Open Checkout from your cart.');
  const { data: items, error: itemError } = await admin.from('order_items').select('id,spec,quantity,title').eq('order_id',cart);
  const { data: locks,error: lockError } = await admin.from('company_library_copies').select('*').in('item_id',(items??[]).map((i:any)=>i.id));
  if(itemError||lockError) throw new Error('Could not check company books');
  for(const lock of locks??[]) {
    if(lock.profile_id!==actor||lock.company_id!==party.id) throw new Error('This company book does not belong to your company.');
    const item=items.find((i:any)=>i.id===lock.item_id); assertLibrarySpec(item.spec,lock.frozen_spec);
    const {data: docs} = await admin.from('documents').select('id,file_path').eq('order_item_id',lock.item_id);
    const expected=lock.frozen_snapshot?.documents??[];
    if(docs?.length!==expected.length || expected.some((d:any)=>!docs.some((x:any)=>x.id===d.id&&x.file_path===d.file_path))) throw new Error('Company book artwork changed. Open a fresh company bookshelf copy.');
  }
  return {...party,needsApproval:!party.isAdmin};
}

/** Copies every production PDF and relative preview referenced by the submitted cart. */
async function freezeJobs(admin:any,auth:string,actor:string,tenant:string,cart:string,order:string,jobs:any[],attempted:string[]) {
  const {data: cartRow} = await admin.from('orders').select('id').eq('id',cart).eq('user_id',actor).eq('tenant_id',tenant).single();
  if(!cartRow) throw new Error('Cart not found');
  const {data: items} = await admin.from('order_items').select('id').eq('order_id',cart);
  const {data: docs,error} = await admin.from('documents').select('backend_asset_id,file_path,thumbnail_urls').in('order_item_id',(items??[]).map((i:any)=>i.id));
  if(error) throw new Error('Could not verify print files');
  const allowedIds=new Set((docs??[]).map((d:any)=>d.backend_asset_id).filter(Boolean));
  const allowedPaths=new Set<string>((docs??[]).flatMap((d:any)=>[d.file_path,...(d.thumbnail_urls??[])].filter((v:any)=>typeof v==='string')));
  const ids=new Set<string>(),paths=new Set<string>();
  const scan=(v:any,k='')=>{ if(typeof v==='string'){ if(['asset_id','backend_asset_id'].includes(k)&&v) ids.add(v); if(/^(tenants|order-items)\//.test(v)) paths.add(v); } else if(Array.isArray(v))v.forEach(x=>scan(x));else if(v&&typeof v==='object') Object.entries(v).forEach(([key,x])=>scan(x,key)); };
  jobs.forEach(j=>scan(j));
  const pathMap=new Map<string,string>(),idMap=new Map<string,string>(),assets:any[]=[];
  const copy=async(from:string)=>{
    if(pathMap.has(from))return pathMap.get(from)!;
    if(from.includes('..'))throw new Error('Invalid print file');
    const ext=from.split('?')[0].match(/\.[a-z0-9]+$/i)?.[0]||'.pdf';
    const to=`tenants/${tenant}/company-orders/${order}/${crypto.randomUUID()}${ext}`; attempted.push(to);
    const res=await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/s3-storage`,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify({action:'copy',source_path:from,dest_path:to})});
    const result=await res.json(); if(!res.ok||!result.success) throw new Error('Could not freeze this request’s print files. Your cart is still saved.');
    pathMap.set(from,to); return to;
  };
  for(const id of ids){
    if(!allowedIds.has(id))throw new Error('A print file does not belong to this cart');
    const {data:a,error:assetError}=await admin.from('assets').select('*').eq('id',id).single();
    if(assetError||!a)throw new Error('A print file is missing');
    const own={...a,id:crypto.randomUUID(),created_at:new Date().toISOString(),updated_at:new Date().toISOString()};
    for(const key of ['source_storage_path','normalized_storage_path']) if(a[key])own[key]=await copy(a[key]);
    idMap.set(id,own.id);assets.push(own);
  }
  for(const path of paths){if(!allowedPaths.has(path)&&!pathMap.has(path))throw new Error('A preview file does not belong to this cart'); await copy(path);}
  const rewrite=(v:any):any=>{if(typeof v==='string')return idMap.get(v)||pathMap.get(v)||v;if(Array.isArray(v))return v.map(rewrite);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,rewrite(x)]));return v;};
  return {jobs:jobs.map(rewrite),assets};
}

export async function createApprovalOrder(admin:any,auth:string,actor:string,party:any,order:any,jobs:any[],consignments:any[],programme:any,programmeRef:any,pricing:any) {
  const cart=order.metadata.cart_order_id;
  const {data:previous,error:previousError}=await admin.from('company_order_approvals').select('order_id').eq('cart_order_id',cart).eq('requester_id',actor).maybeSingle();
  if(previousError)throw new Error('Could not check existing approval');
  if(previous)return {order_id:previous.order_id,awaiting_approval:true};
  const paths:string[]=[];let committed=false;
  try{
    const own=await freezeJobs(admin,auth,actor,order.tenant_id,cart,order.id,jobs,paths);
    const jobRows=own.jobs.map((j:any,i:number)=>({id:crypto.randomUUID(),order_id:order.id,app_id:order.app_id,tenant_id:order.tenant_id,branch_id:order.branch_id,job_number:`${order.order_number}-${i+1}`,sequence_no:i+1,product_name:j.product_name,product_category:j.product_category,job_name:j.job_name,quantity:j.quantity,unit_label:j.unit_label,net_price:j.net_price,gross_price:j.gross_price,cost_price:j.cost_price,vat_rate:j.vat_rate,product_snapshot:j.product_snapshot,configuration:j.configuration,production_specs:j.production_specs,integration_payload:j.integration_payload??{}}));
    const rows:any={assets:own.assets,order_jobs:jobRows,order_addresses:[{order_id:order.id,address_type:'billing',...party.billing_address},{order_id:order.id,address_type:'delivery',...party.delivery_address}],order_pricing_snapshots:[{order_id:order.id,version_no:1,currency:pricing.currency,subtotal:pricing.subtotal,delivery_amount:pricing.delivery_amount,vat_amount:pricing.vat_amount,total_amount:pricing.total_amount,amount_due:pricing.total_amount,pricing_snapshot:pricing}],order_consignments:consignments?consignmentRows(consignments,{orderId:order.id,tenantId:order.tenant_id,orderNumber:order.order_number,jobs:jobRows}):[],order_adjustments:programme?packingAdjustmentRows(order.id,actor,programmeRef.programme_id,programme.packingLines):[],timeline_events:[{order_id:order.id,app_id:order.app_id,tenant_id:order.tenant_id,event_type:'company_approval_requested',visibility:'both',actor_type:'customer',actor_profile_id:actor,description:'Sent for company approval'}]};
    const {data,error}=await admin.rpc('create_company_approval',{_actor:actor,_company:party.id,_cart:cart,_order:order,_rows:rows});
    if(error)throw new Error(error.message); committed=!data.duplicate;
    if(data.duplicate && paths.length)await deleteS3Objects(paths).catch(()=>{});
    return {...data,jobs:jobRows};
  }catch(e){if(!committed&&paths.length)await deleteS3Objects(paths).catch(()=>{});throw e;}
}

export async function approvalEmail(admin:any,orderId:string,kind:'requested'|'approved'|'declined') {
  const {data:a}=await admin.from('company_order_approvals').select('*').eq('order_id',orderId).single();
  const {data:o}=await admin.from('orders').select('order_number,customer_email,app_id,branch_id,tenant:tenant_id(slug,custom_domain)').eq('id',orderId).single();
  if(!a||!o)throw new Error('Approval request not found');
  const {data:members}=await admin.from('tenant_memberships').select('profile_id,profile:profile_id(email)').eq('company_id',a.company_id).eq('tenant_id',a.tenant_id).eq('is_primary_contact',true).eq('is_active',true);
  const recipients=kind==='requested'?[...new Set((members??[]).map((m:any)=>m.profile?.email).filter(Boolean))]:[o.customer_email];
  const origin=o.tenant?.custom_domain?`https://${o.tenant.custom_domain.replace(/^https?:\/\//,'').replace(/\/$/,'')}`:'https://document-centre.com';
  const link=`${origin}/t/${o.tenant.slug}/account/approvals/${orderId}`;
  const subject=kind==='requested'?`Company approval needed — ${o.order_number}`:`Company order ${kind} — ${o.order_number}`;
  const text=`${subject}. ${kind==='declined'?`Reason: ${a.reason}`:'Sign in to review the request and its next step.'}\n${link}`;
  try{
    for(const to of recipients){
      const {data:sent,error:sentError}=await admin.from('email_outbox').select('id').eq('related_id',orderId).eq('to_email',to).contains('metadata',{company_approval_event:kind}).limit(1);
      if(sentError)throw sentError;
      if(!sent?.length)await enqueueEmail(admin,{tenant_id:a.tenant_id,branch_id:o.branch_id,app_id:o.app_id,to:String(to),subject,text,category:'order',related_type:'order',related_id:orderId,metadata:{company_approval_event:kind}});
    }
    await admin.from('company_order_approvals').update({email_error:null}).eq('id',a.id);kickEmailWorker();return null;
  }catch(e){const warning='The request is saved, but its email could not be queued. Use the approval inbox and retry.';await admin.from('company_order_approvals').update({email_error:warning}).eq('id',a.id);return warning;}
}

export async function companyOperation(admin:any,actor:string,payload:any) {
  const input=z.object({operation:z.enum(['settings','decide','retry_email']),tenant_id:z.string().uuid(),company_id:z.string().uuid().optional(),order_id:z.string().uuid().optional(),required:z.boolean().optional(),decision:z.enum(['approved','declined']).optional(),reason:z.string().max(2000).optional()}).parse(payload);
  if(input.operation==='settings'){
    if(!input.company_id||input.required===undefined)throw new Error('Missing company settings');
    await requireCompanyAdmin(admin,actor,input.company_id,input.tenant_id);
    if(input.required){
      const {data:addresses}=await admin.from('customer_addresses').select('id').eq('company_id',input.company_id).eq('tenant_id',input.tenant_id).limit(1);
      if(!addresses?.length)throw new Error('Add a company address before enabling approval.');
      const {data:company}=await admin.from('customer_companies').select('billing_line1,billing_city').eq('id',input.company_id).single();
      if(!company?.billing_line1||!company.billing_city)throw new Error('Complete the company billing address first.');
    }
    const {error}=await admin.from('customer_companies').update({require_order_approval:input.required}).eq('id',input.company_id).eq('tenant_id',input.tenant_id);if(error)throw error;return {ok:true};
  }
  if(!input.order_id)throw new Error('Missing request');
  const {data:a}=await admin.from('company_order_approvals').select('company_id,tenant_id,status').eq('order_id',input.order_id).eq('tenant_id',input.tenant_id).single();if(!a)throw new Error('Request not found');
  await requireCompanyAdmin(admin,actor,a.company_id,a.tenant_id);
  if(input.operation==='retry_email')return {warning:await approvalEmail(admin,input.order_id,a.status==='pending'?'requested':a.status)};
  if(!input.decision)throw new Error('Choose a decision');
  const {data,error}=await admin.rpc('decide_company_approval',{_actor:actor,_order:input.order_id,_decision:input.decision,_reason:input.reason??null});if(error)throw error;
  return {...data,warning:await approvalEmail(admin,input.order_id,input.decision)};
}
