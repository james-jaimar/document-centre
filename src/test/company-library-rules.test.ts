import {describe,it,expect} from 'vitest';
import {companyPaymentMode,companyParty,shelfAccess,assertLibrarySpec,paymentPermission} from '../../supabase/functions/_shared/company-library-rules';
const row=(primary=false)=>({company_id:'a',is_primary_contact:primary,company:{name:'A',is_active:true,require_order_approval:true}});
describe('Company library identity and permissions',()=>{
 it('combines branch memberships and keeps company administrators',()=>{expect(companyParty([row(false),row(true)])).toMatchObject({id:'a',isAdmin:true,requiresApproval:true});});
 it('does not make ordinary members administrators',()=>{expect(companyParty([row()])).toMatchObject({isAdmin:false,requiresApproval:true});});
 it('refuses ambiguous companies rather than picking the first',()=>{expect(()=>companyParty([row(),{...row(),company_id:'b'}])).toThrow('more than one company');});
 it('refuses an inactive company',()=>{expect(()=>companyParty([{...row(),company:{name:'A',is_active:false}}])).toThrow('inactive');});
 it('keeps a personal bookshelf private',()=>{expect(shelfAccess({profile_id:'owner'},'other',[row(true)])).toBe(false);expect(shelfAccess({profile_id:'owner'},'owner',[])).toBe(true);});
 it('lets a member order but not manage shared books',()=>{const b={profile_id:'owner',company_id:'a'};expect(shelfAccess(b,'member',[row()])).toBe(true);expect(shelfAccess(b,'member',[row()],true)).toBe(false);expect(shelfAccess(b,'admin',[row(true)],true)).toBe(true);});
 it('refuses another company even if the original saver is the actor',()=>{expect(shelfAccess({profile_id:'owner',company_id:'b'},'owner',[row(true)])).toBe(false);});
 it('allows quantities and programme labels without changing print specifications',()=>{expect(()=>assertLibrarySpec({quantity:50,weight:{grams:500},programme_document_id:'x',selected_options:{Binding:'wire'}},{quantity:1,selected_options:{Binding:'wire'}})).not.toThrow();});
 it('refuses an altered binding',()=>{expect(()=>assertLibrarySpec({selected_options:{Binding:'perfect'}},{selected_options:{Binding:'wire'}})).toThrow('locked');});
 it('allows payment only after approval and only for an administrator',()=>{expect(()=>paymentPermission({status:'pending'},true)).toThrow();expect(()=>paymentPermission({status:'declined'},true)).toThrow();expect(()=>paymentPermission({status:'approved'},false)).toThrow();expect(()=>paymentPermission({status:'approved'},true)).not.toThrow();});
});

describe('Company upfront payment terms',()=>{
 it('new company upfront terms override an old personal account setting',()=>{expect(companyPaymentMode([{payment_terms_mode:'account',company:{is_active:true,payment_terms_mode:'prepaid'}}])).toBe('prepaid');});
 it('keeps branch memberships on upfront terms',()=>{expect(companyPaymentMode([{payment_terms_mode:'account'},{company:{is_active:true,payment_terms_mode:'prepaid'}}])).toBe('prepaid');});
 it('ignores inactive company and membership terms',()=>{expect(companyPaymentMode([{is_active:false,company:{payment_terms_mode:'prepaid'}},{company:{is_active:false,payment_terms_mode:'prepaid'}}])).toBe('account');});
});
