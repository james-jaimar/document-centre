import { z } from 'npm:zod@3.25.76';
const text = z.string().trim().max(200);
export const CompanyDetails = z.object({
  name: text.min(1, 'Enter the company name'), trading_name: text.optional(),
  email: z.string().trim().email('Enter a valid contact email').max(254), phone: text.min(5, 'Enter a contact phone number'),
  registration_number: text.optional(), vat_number: text.optional(),
  billing_line1: text.min(1, 'Enter the billing street address'), billing_line2: text.optional(), billing_suburb: text.optional(),
  billing_city: text.min(1, 'Enter the billing city'), billing_province: text.min(1, 'Enter the billing province or region'),
  billing_postal_code: text.min(1, 'Enter the billing postal code'), billing_country: text.min(1, 'Enter the billing country'),
});
const uuid = z.string().uuid();
export const CompanyRequest = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('create'), tenant_id: uuid, details: CompanyDetails }),
  z.object({ operation: z.literal('update'), tenant_id: uuid, company_id: uuid, details: CompanyDetails }),
  z.object({ operation: z.literal('list'), tenant_id: uuid, company_id: uuid }),
  z.object({ operation: z.literal('invite'), tenant_id: uuid, company_id: uuid, email: z.string().trim().email().max(254), make_admin: z.boolean() }),
  z.object({ operation: z.literal('revoke'), tenant_id: uuid, company_id: uuid, invitation_id: uuid }),
  z.object({ operation: z.literal('role'), tenant_id: uuid, company_id: uuid, member_id: uuid, make_admin: z.boolean() }),
  z.object({ operation: z.literal('remove'), tenant_id: uuid, company_id: uuid, member_id: uuid }),
  z.object({ operation: z.literal('accept'), tenant_id: uuid, token: z.string().regex(/^[a-f0-9]{64}$/) }),
]);
export async function hashToken(token: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export function newToken() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
}
export function requireRealAccount(user: any) {
  if (!user || user.is_anonymous || !user.email) throw new Error('Sign in with your own account first.');
  if (!user.email_confirmed_at) throw new Error('Confirm your email address first.');
}
export function invitationUrl(tenant: { slug: string; custom_domain?: string | null }, token: string) {
  // Only shop-owned, saved domains; never accept an origin from the request.
  const host = tenant.custom_domain?.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const origin = host && /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : 'https://document-centre.com';
  return `${origin}/t/${encodeURIComponent(tenant.slug)}/account/company?invite=${token}`;
}
