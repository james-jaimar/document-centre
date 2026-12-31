import { isDocumentCentreTenant, renderDocumentCentreEmail, emailEscape } from "../_shared/document-centre-email.ts";
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { enqueueEmail } from '../_shared/email-queue.ts';
import { kickEmailWorker } from '../_shared/email-kick.ts';
import { withProfiles } from '../_shared/company-members.ts';
import { CompanyRequest, hashToken, newToken, requireRealAccount, invitationUrl } from './rules.ts';
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
export async function handleCompanyRequest(req: Request) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return json({ error: 'Sign in first' }, 401);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: { user }, error: authError } = await caller.auth.getUser();
    if (authError || !user) return json({ error: 'Sign in first' }, 401);
    requireRealAccount(user);
    const parsed = CompanyRequest.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: parsed.error.issues.map(i => i.message).join('. ') }, 400);
    const input = parsed.data;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const rpc = async (name: string, args: any) => {
      const { data, error } = await admin.rpc(name, args);
      if (error) throw new Error(error.message);
      return data;
    };
    if (input.operation === 'create') {
      const company_id = await rpc('create_customer_company', { _actor: user.id, _tenant: input.tenant_id, _details: input.details });
      return json({ company_id });
    }
    if (input.operation === 'accept') {
      const hash = await hashToken(input.token);
      const { data: invite, error } = await admin.from('company_invitations').select('id').eq('token_hash', hash).eq('tenant_id', input.tenant_id).maybeSingle();
      if (error || !invite) throw new Error('This invitation is not valid for this shop.');
      return json({ company_id: await rpc('accept_company_invitation', { _actor: user.id, _token_hash: hash }) });
    }
    // Authorisation uses the caller's client, not elevated credentials.
    const { data: isAdmin, error: permissionError } = await caller.rpc('is_company_admin', { _company_id: input.company_id });
    const { data: company, error: companyError } = await caller.from('customer_companies').select('id,name,app_id,tenant_id,branch_id,is_active').eq('id', input.company_id).eq('tenant_id', input.tenant_id).maybeSingle();
    if (permissionError || companyError || !isAdmin || !company?.is_active) return json({ error: 'Only an active company administrator can manage this company.' }, 403);
    if (input.operation === 'list') {
      const [{ data: rows, error: memberError }, { data: invitations, error: inviteError }] = await Promise.all([
        admin.from('tenant_memberships').select('profile_id,is_primary_contact').eq('company_id', company.id).eq('tenant_id', input.tenant_id).eq('is_active', true),
        admin.from('company_invitations').select('id,email,make_admin,status,expires_at,created_at').eq('company_id', company.id).eq('status', 'pending').order('created_at', { ascending: false }),
      ]);
      if (memberError || inviteError) { console.error('company team list failed', memberError?.message ?? inviteError?.message); throw new Error('Could not load your team.'); }
      const members = new Map<string, any>();
      for (const m of await withProfiles(admin, rows)) {
        const old = members.get(m.profile_id);
        const p: any = m.profile;
        members.set(m.profile_id, { id: m.profile_id, email: p?.email, name: p?.display_name || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || p?.email, isAdmin: !!old?.isAdmin || m.is_primary_contact });
      }
      return json({ members: [...members.values()], invitations });
    }
    if (input.operation === 'update') {
      const { error } = await admin.from('customer_companies').update(input.details).eq('id', company.id).eq('tenant_id', input.tenant_id);
      if (error) throw new Error('Could not save the company details.');
      return json({ ok: true });
    }
    if (input.operation === 'role') {
      await rpc('set_company_member_admin', { _actor: user.id, _company: company.id, _member: input.member_id, _admin: input.make_admin });
      return json({ ok: true });
    }
    if (input.operation === 'remove') {
      await rpc('remove_company_member', { _actor: user.id, _company: company.id, _member: input.member_id });
      return json({ ok: true });
    }
    if (input.operation === 'revoke') {
      await rpc('revoke_company_invitation', { _actor: user.id, _company: company.id, _invite: input.invitation_id });
      return json({ ok: true });
    }
    const token = newToken();
    const invitation_id = await rpc('issue_company_invitation', { _actor: user.id, _company: company.id, _email: input.email, _admin: input.make_admin, _hash: await hashToken(token) });
    const { data: tenant, error: tenantError } = await admin.from('tenants').select('slug,custom_domain').eq('id', input.tenant_id).single();
    try {
      if (tenantError || !tenant) throw new Error('Shop not found');
      await enqueueEmail(admin, { tenant_id: input.tenant_id, app_id: company.app_id, branch_id: company.branch_id,
        to: input.email, subject: `Join ${company.name} on your printing shop`, category: 'transactional',
        html: isDocumentCentreTenant(input.tenant_id) ? renderDocumentCentreEmail({
          heading: `You’re invited to join ${company.name}`,
          bodyHtml: `<p>You have been invited as ${input.make_admin ? 'a company administrator' : 'a team member'}.</p><p>Sign in or create an account using <strong>${emailEscape(input.email)}</strong>, then accept your invitation.</p><p>This invitation expires in <strong>seven days</strong>. Administrators can manage colleagues, shared documents, company addresses and order approvals.</p><p style="font-size:13px;color:#5F6E85">If you weren’t expecting this invitation, you can safely ignore this email.</p>`,
          ctaLabel: 'Accept your invitation', ctaUrl: invitationUrl(tenant, token),
        }) : undefined,
        text: `You have been invited to join ${company.name} as ${input.make_admin ? 'a company administrator' : 'a team member'}.\n\nSign in or create an account using ${input.email}, then accept your invitation:\n${invitationUrl(tenant, token)}\n\nThis invitation expires in seven days. Administrators can manage colleagues, shared documents, company addresses and order approvals. If you were not expecting this invitation, ignore this email.`,
        metadata: { company_invitation_id: invitation_id },
      });
      kickEmailWorker();
    } catch {
      await rpc('revoke_company_invitation', { _actor: user.id, _company: company.id, _invite: invitation_id });
      return json({ error: 'The invitation email could not be queued. No active link was left behind. Please try again or ask the shop to check email sending.' }, 400);
    }
    return json({ ok: true });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Could not update your company.' }, 400);
  }
}
Deno.serve(handleCompanyRequest);
