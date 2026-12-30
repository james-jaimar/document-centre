import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Building2, Users, Mail, ShieldCheck, BookOpen, Loader2 } from 'lucide-react';
import { useMyCompany } from '@/hooks/useMyCompany';
import { useCompanyAccount, type CompanyDetails } from '@/hooks/useCompanyAccount';
import { useCompanyApprovals } from '@/hooks/useCompanyApprovals';
import { useTenantSlug } from '@/hooks/useTenantSlug';
import { useAuth } from '@/hooks/useAuth';
import { CompanyAddressBook } from './CompanyAddressBook';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
const fields: [string, string, boolean][] = [
  ['name','Company name',true], ['trading_name','Trading name (optional)',false], ['email','Contact email',true], ['phone','Contact phone',true],
  ['registration_number','Registration number (optional)',false], ['vat_number','VAT number (optional)',false],
  ['billing_line1','Billing street address',true], ['billing_line2','Address line 2 (optional)',false], ['billing_suburb','Suburb (optional)',false],
  ['billing_city','Billing city',true], ['billing_province','Province / region',true], ['billing_postal_code','Postal code',true], ['billing_country','Country',true],
];
function DetailsForm({ initial, pending, onSave, creating }: { initial: CompanyDetails; pending: boolean; onSave: (d: CompanyDetails) => void; creating: boolean }) {
  const [values, setValues] = useState(initial);
  return <form onSubmit={e => { e.preventDefault(); onSave(values); }} className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2">{fields.map(([key,label,required]) => <div key={key} className={key==='billing_line1'?'sm:col-span-2':''}>
      <Label htmlFor={`company-${key}`}>{label}</Label><Input id={`company-${key}`} required={required} maxLength={key==='email'?254:200} type={key==='email'?'email':'text'} value={values[key]??''} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}/>
    </div>)}</div>
    {creating && <p className="text-sm text-muted-foreground">You become the company administrator. No credit account is opened — orders are paid before printing. You can add colleagues and switch on order approval when you are ready.</p>}
    <Button disabled={pending} type="submit">{pending&&<Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{creating?'Create company':'Save company details'}</Button>
  </form>;
}
export default function CompanyAccountPanel() {
  const companyQuery=useMyCompany(); const c=companyQuery.data;
  const team=useCompanyAccount(c?.companyId,!!c?.isAdmin); const approvals=useCompanyApprovals();
  const {tenantPath}=useTenantSlug(); const {user}=useAuth(); const [params,setParams]=useSearchParams();
  const token=params.get('invite'); const [email,setEmail]=useState(''); const [makeAdmin,setMakeAdmin]=useState(false); const [editing,setEditing]=useState(false);
  const busy=team.operation.isPending;
  const initial=Object.fromEntries(fields.map(([key])=>[key,String(c?.billing?.[key]??(key==='email'?user?.email??'':key==='billing_country'?'South Africa':''))]));
  async function mutate(input: Record<string,unknown>, success: string) {
    try { await team.operation.mutateAsync({company_id:c?.companyId,...input}); toast.success(success); return true; } catch { return false; }
  }
  if(companyQuery.isLoading)return <p>Loading your company…</p>;
  if(companyQuery.error)return <p role="alert" className="text-destructive">{companyQuery.error.message} <Button variant="outline" onClick={()=>companyQuery.refetch()}>Retry</Button></p>;
  return <div className="min-w-0 space-y-6">
    <header><p className="text-sm font-medium text-primary">Your company's printing, together</p><h1 className="mt-1 flex items-center gap-3 text-2xl font-bold"><Building2 className="h-7 w-7"/>{c?c.companyName:'Set up a company'}</h1><p className="mt-2 text-sm text-muted-foreground">One shared bookshelf, your team and your approved delivery addresses. No shop-admin setup needed.</p></header>
    {token&&<Card className="border-primary/30 bg-primary/5 p-5 space-y-3"><h2 className="text-lg font-semibold">Join your company</h2><p className="text-sm">You are signed in as <strong>{user?.email}</strong>. Accept using the same email address that received this invitation. The link expires after seven days.</p><Button disabled={busy} onClick={async()=>{if(await mutate({operation:'accept',token},'You have joined the company'))setParams(prev=>{const next=new URLSearchParams(prev);next.delete('invite');return next;},{replace:true});}}>Accept invitation</Button></Card>}
    {!c?<Card className="p-5 sm:p-6"><h2 className="mb-4 text-lg font-semibold">Company & billing details</h2><DetailsForm key="create" initial={initial} creating pending={busy} onSave={d=>mutate({operation:'create',details:d},'Company created — you are the administrator')}/><p className="mt-5 text-sm text-muted-foreground">Joining an existing company? Ask its administrator to invite your email address instead of creating a second company.</p></Card>:<>
      <div className="grid gap-3 sm:grid-cols-3">{[
        ['bookshelf?shelf=company','Company bookshelf',BookOpen],['account/approvals','Company approvals',ShieldCheck],['account','My account',Users],
      ].map(([path,label,Icon]:any)=><Button key={path} variant="outline" className="h-auto justify-start py-4" asChild><Link to={tenantPath(path)}><Icon className="mr-2 h-5 w-5"/>{label}</Link></Button>)}</div>
      {!c.isAdmin?<Card className="p-5 space-y-2"><h2 className="font-semibold">You are a team member</h2><p className="text-sm text-muted-foreground">Your company administrators manage colleagues, shared titles and addresses.{c.requiresApproval?' Every order you send waits for company approval and upfront payment.':''}</p></Card>:<>
        <Card className="p-5 sm:p-6 space-y-4"><div className="flex flex-wrap justify-between gap-3"><h2 className="text-lg font-semibold">Company details</h2><Button variant="ghost" onClick={()=>setEditing(!editing)}>{editing?'Cancel editing':'Edit company details'}</Button></div>
          {editing?<DetailsForm key={c.companyId} initial={initial} creating={false} pending={busy} onSave={async d=>{if(await mutate({operation:'update',details:d},'Company details saved'))setEditing(false);}}/>:<div className="text-sm text-muted-foreground"><p>{c.billing.email} · {c.billing.phone}</p><p>{[c.billing.billing_line1,c.billing.billing_city,c.billing.billing_province,c.billing.billing_postal_code].filter(Boolean).join(', ')}</p></div>}
        </Card>
        <Card className="p-5 sm:p-6 space-y-4"><h2 className="flex items-center gap-2 text-lg font-semibold"><Users className="h-5 w-5"/>Your team</h2>
          <form className="rounded-lg bg-muted/40 p-4 space-y-3" onSubmit={async e=>{e.preventDefault();if(await mutate({operation:'invite',email,make_admin:makeAdmin},'Invitation queued for email delivery')){setEmail('');setMakeAdmin(false);}}}>
            <Label htmlFor="company-invite-email">Colleague's email</Label><div className="flex flex-col sm:flex-row gap-2"><Input id="company-invite-email" type="email" required maxLength={254} placeholder="colleague@company.co.za" value={email} onChange={e=>setEmail(e.target.value)}/><Button type="submit" disabled={busy}><Mail className="mr-2 h-4 w-4"/>Invite colleague</Button></div>
            <div className="flex items-center gap-2"><Checkbox id="company-invite-admin" checked={makeAdmin} onCheckedChange={v=>setMakeAdmin(v===true)}/><Label htmlFor="company-invite-admin">Invite as a company administrator</Label></div><p className="text-xs text-muted-foreground">Administrators can invite and remove colleagues, manage shared documents and addresses, and approve and pay for orders.</p>
          </form>
          {team.isLoading?<p>Loading your team…</p>:team.error?<p role="alert" className="text-destructive">{team.error.message} <Button variant="outline" onClick={()=>team.refetch()}>Retry</Button></p>:<>
            <div className="divide-y">{team.data?.members.map(m=><div key={m.id} className="py-4 flex flex-wrap justify-between items-center gap-3"><div className="min-w-0"><p className="font-medium break-words">{m.name}{m.id===user?.id?' (you)':''}</p><p className="text-xs text-muted-foreground break-all">{m.email} · {m.isAdmin?'Administrator':'Team member'}</p></div><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={()=>{if(window.confirm(m.isAdmin?'Make this colleague a team member?':'Give this colleague company-administrator access?'))mutate({operation:'role',member_id:m.id,make_admin:!m.isAdmin},'Team role updated');}}>{m.isAdmin?'Make team member':'Make administrator'}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>{if(window.confirm('Remove this person from the company? Their existing orders will remain.'))mutate({operation:'remove',member_id:m.id},'Colleague removed from company');}}>Remove</Button></div></div>)}</div>
            {!!team.data?.invitations.length&&<div className="space-y-3"><h3 className="font-semibold">Pending invitations</h3>{team.data.invitations.map(i=><div key={i.id} className="rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="text-sm break-all">{i.email}</p><p className="text-xs text-muted-foreground">{i.make_admin?'Administrator':'Team member'} · {new Date(i.expires_at)<new Date()?'Expired':`Expires ${new Date(i.expires_at).toLocaleDateString()}`}</p></div><div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={()=>mutate({operation:'invite',email:i.email,make_admin:i.make_admin},'New invitation queued; the old link no longer works')}>Resend</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>mutate({operation:'revoke',invitation_id:i.id},'Invitation withdrawn')}>Withdraw</Button></div></div>)}</div>}
          </>}
          <p className="text-xs text-muted-foreground">Your company always needs at least one administrator. Add a backup administrator before removing or changing the last one.</p>
        </Card>
        <Card className="p-5 sm:p-6 space-y-3"><div className="flex justify-between gap-4 items-center"><Label htmlFor="company-team-approval">Team orders need approval</Label><Switch id="company-team-approval" checked={c.requiresApproval} disabled={approvals.operation.isPending} onCheckedChange={required=>approvals.operation.mutate({operation:'settings',company_id:c.companyId,required})}/></div><p className="text-sm text-muted-foreground">When on, every team-member order waits for an administrator to approve it and arrange upfront payment. Add at least one approved company delivery address below before switching this on.</p></Card>
      </>}
      <CompanyAddressBook/>
    </>}
  </div>;
}
