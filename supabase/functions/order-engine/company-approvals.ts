import { isDocumentCentreTenant, renderDocumentCentreEmail, emailEscape } from "../_shared/document-centre-email.ts";
import {copyHeaders} from "../_shared/company-copy-signature.ts";
import {buildJobSnapshot,buildPreviewSnapshot,resolvePreviewType} from "../_shared/order-snapshot.generated.js";
import {copyBookshelfSnapshot, placedJobBookshelfSnapshot} from "./bookshelf-rules.ts";
import { z } from 'npm:zod@3.25.76';
import { actorCompany, requireCompanyAdmin, companyMemberships } from '../_shared/company-library-access.ts';
import { assertLibrarySpec, stableValue } from '../_shared/company-library-rules.ts';
import { consignmentRows } from './consignments.ts';
import { packingAdjustmentRows } from './programmes.ts';
import { enqueueEmail } from '../_shared/email-queue.ts';
import { kickEmailWorker } from '../_shared/email-kick.ts';
import { deleteS3Objects } from '../_shared/s3Delete.ts';
import { withProfiles } from '../_shared/company-members.ts';

export async function companyCheckout(admin:any, actor:string, tenant:string, payload:any) {
  const party = await actorCompany(admin,actor,tenant);
  const cartId=payload.order?.metadata?.cart_order_id;
  if(cartId){
    const {data:cartItems,error:itemError}=await admin.from('order_items').select('*,product_families:product_family_id(name,slug)').eq('order_id',cartId);
    if(itemError)throw new Error('Could not check the cart');
    const {data:copies,error:copyError}=await admin.from('company_library_copies').select('*').in('item_id',(cartItems??[]).map((i:any)=>i.id));
    if(copyError)throw new Error('Could not verify company books');
    for(const copy of copies??[]){
      if(copy.profile_id!==actor||copy.company_id!==party?.id)throw new Error('A company book is no longer available to your account');
      const item=cartItems.find((i:any)=>i.id===copy.item_id);assertLibrarySpec(item.spec,copy.frozen_spec);
      const {data:docs}=await admin.from('documents').select('*').eq('order_item_id',item.id).order('sort_order');
      const expected=copy.frozen_snapshot?.documents??[];
      if(docs?.length!==expected.length||expected.some((d:any)=>!docs.some((x:any)=>x.id===d.id&&x.file_path===d.file_path)))throw new Error('Company artwork changed. Open a fresh company bookshelf copy.');
      const {data:sections,error:sectionError}=await admin.from('document_sections').select('*').eq('order_item_id',item.id).order('sort_order');
      const {data:options,error:optionError}=await admin.from('product_options').select('id,name,option_type,values,sort_order').eq('product_family_id',item.product_family_id).order('sort_order');
      const job=payload.jobs?.find((j:any)=>j.source_order_item_id===item.id);
      if(sectionError||optionError||!job||job.quantity!==item.quantity)throw new Error('The company book changed. Reload checkout.');
      const canonical=buildJobSnapshot({item,productOptions:options??[],sections:sections??[],documents:(docs??[]).map((d:any)=>({...d,asset_id:d.backend_asset_id,storage_path:d.backend_asset_id?null:d.file_path}))});
      const preview=buildPreviewSnapshot({productType:resolvePreviewType({product_category:item.product_families?.slug,product_snapshot:canonical.product_snapshot}),productFamilySlug:item.product_families?.slug,selectedOptions:item.spec?.selected_options??{},productOptions:options??[],sections:sections??[],documents:docs??[],scaleMode:item.spec?.scale_mode});
      job.configuration={...canonical.configuration,preview,company_library:{bookshelf_id:copy.bookshelf_id,company_id:copy.company_id,revision:copy.revision}};
      job.product_snapshot=canonical.product_snapshot;

    }
  }
  if (!party?.requiresApproval) return null;
  const c = party.company;
  if (c.tenant_id !== tenant) throw new Error('Invalid company tenant');
  const { data: adminRows, error } = await admin.from('tenant_memberships').select('profile_id').eq('company_id',party.id).eq('tenant_id',tenant).eq('is_active',true).eq('is_primary_contact',true);
  if (error) console.error('company administrator lookup failed', error.message);
  const admins = error ? [] : await withProfiles(admin, adminRows);
  if (!admins.some((a:any)=>a.profile?.email)) throw new Error('Your company needs an administrator with an email address before ordering.');
  const { data: addresses, error: addressError } = await admin.from('customer_addresses').select('*').eq('company_id',party.id).eq('tenant_id',tenant);
  if (addressError || !addresses?.length) throw new Error('Ask your company administrator to add an approved company delivery address.');
  const match = (a:any) => addresses.some((b:any)=>['line1','line2','city','province','postal_code'].every(k=>String(a?.[k]??'').trim().toLowerCase()===String(b[k]??'').trim().toLowerCase()));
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
  const {data: items} = await admin.from('order_items').select('id,spec').eq('order_id',cart);
  const {data: docs,error} = await admin.from('documents').select('backend_asset_id,file_path,thumbnail_urls').in('order_item_id',(items??[]).map((i:any)=>i.id));
  if(error) throw new Error('Could not verify print files');
  const allowedIds=new Set((docs??[]).map((d:any)=>d.backend_asset_id).filter(Boolean));
  const allowedPaths=new Set<string>((docs??[]).flatMap((d:any)=>[d.file_path,...(d.thumbnail_urls??[])].filter((v:any)=>typeof v==='string')));
  const ids=new Set<string>(),paths=new Set<string>();
  const scan=(v:any,k='')=>{ if(typeof v==='string'){ if(['asset_id','backend_asset_id'].includes(k)&&v) ids.add(v); if(/^(tenants|order-items)\//.test(v)) paths.add(v); } else if(Array.isArray(v))v.forEach(x=>scan(x));else if(v&&typeof v==='object') Object.entries(v).forEach(([key,x])=>scan(x,key)); };
  const ownReferences=(v:any,k='')=>{if(typeof v==='string'){if(/^(tenants|order-items)\//.test(v))allowedPaths.add(v);if(['asset_id','backend_asset_id'].includes(k))allowedIds.add(v);}else if(Array.isArray(v))v.forEach(x=>ownReferences(x));else if(v&&typeof v==='object')Object.entries(v).forEach(([key,x])=>ownReferences(x,key));};
  (items??[]).forEach((i:any)=>ownReferences(i.spec));
  jobs.forEach(j=>scan(j));
  const pathMap=new Map<string,string>(),idMap=new Map<string,string>(),assets:any[]=[];
  const copy=async(from:string)=>{
    if(pathMap.has(from))return pathMap.get(from)!;
    if(from.includes('..'))throw new Error('Invalid print file');
    const ext=from.split('?')[0].match(/\.[a-z0-9]+$/i)?.[0]||'.pdf';
    const to=`tenants/${tenant}/company-orders/${order}/${crypto.randomUUID()}${ext}`; attempted.push(to);
    const res=await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/s3-storage`,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',...await copyHeaders(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,actor,{action:'copy',source_path:from,dest_path:to})},body:JSON.stringify({action:'copy',source_path:from,dest_path:to})});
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
    const {data:cartItems,error:cartError}=await admin.from('order_items').select('*,product_families:product_family_id(name,slug)').eq('order_id',cart);
    if(cartError||!cartItems||cartItems.length!==jobs.length)throw new Error('The cart changed. Reload checkout.');
    const rebuilt:any[]=[];
    for(const job of jobs){
      const item=cartItems.find((i:any)=>i.id===job.source_order_item_id);if(!item||item.quantity!==job.quantity)throw new Error('The cart quantities changed. Reload checkout.');
      const [{data:sections,error:sectionError},{data:docs,error:docError},{data:options,error:optionError}]=await Promise.all([admin.from('document_sections').select('*').eq('order_item_id',item.id).order('sort_order'),admin.from('documents').select('*').eq('order_item_id',item.id).order('sort_order'),admin.from('product_options').select('id,name,option_type,values,sort_order').eq('product_family_id',item.product_family_id).order('sort_order')]);
      if(sectionError||docError||optionError)throw new Error('Could not verify print specifications');
      const authoritative=buildJobSnapshot({item,productOptions:options??[],sections:sections??[],documents:(docs??[]).map((d:any)=>({...d,asset_id:d.backend_asset_id,storage_path:d.backend_asset_id?null:d.file_path}))});
      const preview=buildPreviewSnapshot({productType:resolvePreviewType({product_category:item.product_families?.slug,product_snapshot:authoritative.product_snapshot}),productFamilySlug:item.product_families?.slug,selectedOptions:item.spec?.selected_options??{},productOptions:options??[],sections:sections??[],documents:docs??[],scaleMode:item.spec?.scale_mode});
      const {data:library}=await admin.from('company_library_copies').select('bookshelf_id,company_id,revision').eq('item_id',item.id).maybeSingle();
      rebuilt.push({...job,quantity:item.quantity,net_price:Number(item.unit_price)*item.quantity,gross_price:Number(item.unit_price)*item.quantity,configuration:{...authoritative.configuration,preview,company_library:library?{bookshelf_id:library.bookshelf_id,company_id:library.company_id,revision:library.revision}:undefined},product_snapshot:authoritative.product_snapshot});
    }
    if(programmeRef){const {data:programmeRow}=await admin.from('print_programmes').select('needed_by').eq('id',programmeRef.programme_id).eq('tenant_id',order.tenant_id).single();order.date_required=programmeRow?.needed_by||null;}
    const expectedSubtotal=rebuilt.reduce((n:number,j:any)=>n+j.net_price,0)+(programme?programme.packingLines.reduce((n:number,l:any)=>n+Number(l.total||0),0):0);
    if(Math.abs(expectedSubtotal-Number(pricing.subtotal))>0.01)throw new Error('The cart price changed. Reload checkout before requesting approval.');
    const own=await freezeJobs(admin,auth,actor,order.tenant_id,cart,order.id,rebuilt,paths);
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
  const {data:memberRows,error:memberError}=await admin.from('tenant_memberships').select('profile_id').eq('company_id',a.company_id).eq('tenant_id',a.tenant_id).eq('is_primary_contact',true).eq('is_active',true);
  if(memberError)console.error('company administrator lookup failed',memberError.message);
  const members=memberError?[]:await withProfiles(admin,memberRows);
  const recipients=kind==='requested'?[...new Set((members??[]).map((m:any)=>m.profile?.email).filter(Boolean))]:[o.customer_email];
  const origin=o.tenant?.custom_domain?`https://${o.tenant.custom_domain.replace(/^https?:\/\//,'').replace(/\/$/,'')}`:'https://document-centre.com';
  const link=`${origin}/t/${o.tenant.slug}/account/approvals/${orderId}`;
  const subject=kind==='requested'?`Company approval needed — ${o.order_number}`:`Company order ${kind} — ${o.order_number}`;
  const text=`${subject}. ${kind==='declined'?`Reason: ${a.reason}`:'Sign in to review the request and its next step.'}\n${link}`;
  try{
    for(const to of recipients){
      const {data:sent,error:sentError}=await admin.from('email_outbox').select('id').eq('related_id',orderId).eq('to_email',to).contains('metadata',{company_approval_event:kind}).limit(1);
      if(sentError)throw sentError;
      if(!sent?.length)await enqueueEmail(admin,{tenant_id:a.tenant_id,branch_id:o.branch_id,app_id:o.app_id,to:String(to),subject,text,html:isDocumentCentreTenant(a.tenant_id)?renderDocumentCentreEmail({heading:subject,bodyHtml:`<p>${kind==='requested'?'A team-member order is waiting for your review. Check the documents, quantities and delivery details before approving or declining.':kind==='approved'?'Your company order has been approved. Upfront payment is still required before printing starts.':`Your company order was declined.</p><p>Reason: ${emailEscape(a.reason || 'No reason provided')}`}</p>`,ctaLabel:kind==='requested'?'Review the request':'View the request',ctaUrl:link}):undefined,category:'order',related_type:'order',related_id:orderId,metadata:{company_approval_event:kind}});
    }
    await admin.from('company_order_approvals').update({email_error:null}).eq('id',a.id);kickEmailWorker();return null;
  }catch(e){const warning='The request is saved, but its email could not be queued. Use the approval inbox and retry.';await admin.from('company_order_approvals').update({email_error:warning}).eq('id',a.id);return warning;}
}

export async function companyOperation(admin:any,actor:string,payload:any,auth:string) {
  const input=z.object({operation:z.enum(['settings','decide','retry_email','invoice','copy_request']),tenant_id:z.string().uuid(),company_id:z.string().uuid().optional(),order_id:z.string().uuid().optional(),required:z.boolean().optional(),decision:z.enum(['approved','declined']).optional(),reason:z.string().max(2000).optional()}).parse(payload);
  if(input.operation==='settings'){
    if(!input.company_id||input.required===undefined)throw new Error('Missing company settings');
    try {await requireCompanyAdmin(admin,actor,input.company_id,input.tenant_id);}catch{
      const {data:company}=await admin.from('customer_companies').select('tenant_id,branch_id,app_id').eq('id',input.company_id).eq('tenant_id',input.tenant_id).single();
      const {data:staff}=await admin.from('tenant_memberships').select('branch_id,app_id').eq('profile_id',actor).eq('tenant_id',input.tenant_id).eq('is_active',true).in('role',['owner','admin']);
      if(!company||!staff?.some((m:any)=>m.app_id===company.app_id&&(m.branch_id===null||m.branch_id===company.branch_id)))throw new Error('Only the company administrator or shop administrator can change this.');
    }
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
  if(input.operation==='copy_request')return await copyRequest(admin,auth,actor,input.order_id,input.tenant_id);
  await requireCompanyAdmin(admin,actor,a.company_id,a.tenant_id);
  if(input.operation==='invoice'){
    if(a.status!=='approved')throw new Error('Approve this request before arranging payment.');
    const res=await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/generate-invoice-pdf`,{method:'POST',headers:{Authorization:`Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,'Content-Type':'application/json'},body:JSON.stringify({order_id:input.order_id,kind:'proforma'})});
    const result=await res.json();if(!res.ok||result.error)throw new Error('Could not prepare the pro forma.');
    const {data:invoice}=await admin.from('order_invoices').select('id,storage_bucket,storage_path,invoice_number').eq('order_id',input.order_id).eq('kind','proforma').order('created_at',{ascending:false}).limit(1).maybeSingle();
    const {data:profile}=await admin.from('profiles').select('email').eq('id',actor).single();
    let warning=null;try{if(!invoice||!profile?.email)throw new Error('Missing invoice or email');await enqueueEmail(admin,{tenant_id:a.tenant_id,to:profile.email,subject:`Pro forma ${invoice.invoice_number}`,text:'Your company order is approved and awaiting upfront payment. Please use the banking details in the attached pro forma. Printing starts once payment is received.',category:'order',related_type:'order',related_id:input.order_id,attachments:[{filename:`${invoice.invoice_number}.pdf`,storage_bucket:invoice.storage_bucket,storage_path:invoice.storage_path,content_type:'application/pdf'}]});kickEmailWorker();}catch{warning='The pro forma is available in the request, but its email could not be queued.';}
    return {...result,warning};
  }
  if(input.operation==='retry_email')return {warning:await approvalEmail(admin,input.order_id,a.status==='pending'?'requested':a.status as 'approved'|'declined')};
  if(!input.decision)throw new Error('Choose a decision');
  const {data,error}=await admin.rpc('decide_company_approval',{_actor:actor,_order:input.order_id,_decision:input.decision,_reason:input.reason??null});if(error)throw error;
  return {...data,warning:await approvalEmail(admin,input.order_id,input.decision)};
}

export async function copyRequest(admin:any,auth:string,actor:string,source:string,tenant:string,overrides:any[]=[]){
  const {data:a}=await admin.from('company_order_approvals').select('*').eq('order_id',source).eq('requester_id',actor).eq('tenant_id',tenant).single();
  if(a?.status==='pending')throw new Error('Wait for a decision before copying this request.');
  const {data:sourceOrder}=await admin.from('orders').select('user_id').eq('id',source).eq('tenant_id',tenant).single();if(sourceOrder?.user_id!==actor)throw new Error('Only your own orders can be copied.');
  const party=await actorCompany(admin,actor,tenant);if(!party)throw new Error('Company account not found');
  const ownerCompany=a?.company_id??party.id;
  const membership=await companyMemberships(admin,actor,tenant);if(!membership.some((m:any)=>m.company_id===ownerCompany&&m.company?.is_active))throw new Error('Your company membership is not active.');
  const {data:o}=await admin.from('orders').select('*').eq('id',source).single();
  if(o.metadata?.programme_id){
    const {data:p}=await admin.from('print_programmes').select('*').eq('id',o.metadata.programme_id).eq('profile_id',actor).single();if(!p)throw new Error('Programme not found');
    const {data:copy,error}=await admin.from('print_programmes').insert({tenant_id:tenant,app_id:p.app_id,branch_id:p.branch_id,profile_id:actor,name:`${p.name} (copy)`,plan:p.plan,status:'draft'}).select('id').single();if(error)throw error;return {programme_id:copy.id};
  }
  const {data:existing}=await admin.from('orders').select('id').eq('tenant_id',tenant).eq('user_id',actor).eq('order_status','cart').limit(1);
  if(existing?.length)throw new Error('Check out or empty your cart before copying this request.');
  const {data:jobs,error}=await admin.from('order_jobs').select('*').eq('order_id',source).order('sequence_no');if(error||!jobs?.length)throw new Error('No documents to copy');
  const cart=crypto.randomUUID(),rows:any={order_items:[],documents:[],document_sections:[]},locks:any[]=[],paths:string[]=[];
  try{
    for(const original of jobs){
      const change=overrides.find((x:any)=>x.sequence_no===original.sequence_no);if(change?.remove)continue;
      const quantity=change?.quantity??original.quantity;if(!Number.isSafeInteger(quantity)||quantity<1)throw new Error('Enter a whole number of copies');
      const job={...original,quantity,net_price:Number(original.net_price)/Number(original.quantity)*quantity};
      const ids=[...new Set([...(job.configuration?.merge_directives??[]).map((d:any)=>d.asset_id),...['front','back','wrap'].map(s=>job.configuration?.perfect_bound_cover?.[s]?.asset_id)].filter(Boolean))];
      const {data:assets}=await admin.from('assets').select('*').in('id',ids);
      const snap=placedJobBookshelfSnapshot(job,assets??[],[]);const item=crypto.randomUUID();
      const copied=await copyBookshelfSnapshot(snap,`order-items/${item}`,async(from,to)=>{paths.push(to);const r=await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/s3-storage`,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',...await copyHeaders(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,actor,{action:'copy',source_path:from,dest_path:to})},body:JSON.stringify({action:'copy',source_path:from,dest_path:to})});const body=await r.json();if(!r.ok||!body.success)throw new Error('Could not copy the request files');},()=>crypto.randomUUID(),tenant);
      rows.order_items.push({id:item,order_id:cart,product_family_id:snap.product_family_id,title:job.job_name||job.product_name,quantity:job.quantity,unit_price:Number(job.net_price)/Number(job.quantity),build_status:'ready',spec:{...copied.spec,quantity:job.quantity}});
      for(const d of copied.documents)rows.documents.push({id:d.id,order_item_id:item,file_name:d.file_name,file_path:d.file_path,mime_type:'application/pdf',page_count:d.page_count,page_width_mm:d.page_width_mm,page_height_mm:d.page_height_mm,document_status:'ready',preflight_data:d.preflight_data,thumbnail_urls:d.thumbnail_urls,sort_order:d.sort_order});
      for(const s of copied.sections)rows.document_sections.push({id:crypto.randomUUID(),order_item_id:item,document_id:s.document_id,section_type:s.section_type,page_range_start:s.page_range_start,page_range_end:s.page_range_end,paper_stock:s.paper_stock,paper_weight_gsm:s.paper_weight_gsm,is_color:s.is_color,is_duplex:s.is_duplex,sort_order:s.sort_order,start_on_right:s.start_on_right,label:s.label,color:s.color});
      const library=job.configuration?.company_library;
      if(library){const {data:b}=await admin.from('bookshelf_items').select('revision,company_id').eq('id',library.bookshelf_id).is('archived_at',null).single();if(!b||b.company_id!==ownerCompany||b.revision!==library.revision)throw new Error('A company title changed. Start a fresh request from the company bookshelf.');locks.push({item_id:item,bookshelf_id:library.bookshelf_id,revision:library.revision,frozen_spec:rows.order_items.at(-1).spec,frozen_snapshot:copied});}
    }
    if(!rows.order_items.length)throw new Error('Choose at least one document');
    const order={id:cart,user_id:actor,ordered_by_profile_id:actor,tenant_id:tenant,app_id:o.app_id,branch_id:o.branch_id,order_status:'cart',currency:o.currency,total_price:rows.order_items.reduce((n:number,i:any)=>n+i.unit_price*i.quantity,0),metadata:{copied_company_request:source}};
    const {data,error:copyError}=await admin.rpc('copy_company_approval_cart',{_actor:actor,_source:source,_order:order,_rows:rows,_locks:locks});if(copyError)throw copyError;return {cart_id:data};
  }catch(e){if(paths.length)await deleteS3Objects(paths).catch(()=>{});throw e;}
}
