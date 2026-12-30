import { assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { CompanyRequest, requireRealAccount, hashToken, newToken, invitationUrl } from './rules.ts';
const id = '6532059c-3f63-4485-a351-d2e82c3ecffd';
Deno.test('anonymous browsing cannot create or join a company', () => {
  assertThrows(() => requireRealAccount({ email: 'guest@example.test', is_anonymous: true, email_confirmed_at: 'now' }));
  assertThrows(() => requireRealAccount(null));
});
Deno.test('company setup requires a confirmed email but no staff role', () => {
  assertThrows(() => requireRealAccount({ email: 'member@example.test', is_anonymous: false }));
  requireRealAccount({ email: 'member@example.test', is_anonymous: false, email_confirmed_at: 'now' });
});
Deno.test('company creation needs name contact and billing address and ignores credit or staff input', () => {
  const details = { name: 'Example', email: 'member@example.test', phone: '0211234567', billing_line1: '12 Road', billing_city: 'Cape Town', billing_province: 'Western Cape', billing_postal_code: '8001', billing_country: 'South Africa', credit_limit: 999999, role: 'owner' };
  const parsed = CompanyRequest.parse({ operation: 'create', tenant_id: id, details });
  assertEquals('details' in parsed && 'credit_limit' in parsed.details, false);
  assertEquals(CompanyRequest.safeParse({ operation: 'create', tenant_id: id, details: { ...details, name: '' } }).success, false);
  assertEquals(CompanyRequest.safeParse({ operation: 'create', tenant_id: id, details: { ...details, billing_city: '' } }).success, false);
});
Deno.test('company administrator promotion cannot grant a shop role', () => {
  const parsed = CompanyRequest.parse({ operation: 'role', tenant_id: id, company_id: id, member_id: id, make_admin: true, role: 'owner', actor: id });
  assertEquals('role' in parsed, false); assertEquals('actor' in parsed, false);
});
Deno.test('invitation links have strong random tokens and only their hashes are persisted', async () => {
  const token = newToken(); assertEquals(/^[a-f0-9]{64}$/.test(token), true);
  assertEquals(token === newToken(), false);
  const hash = await hashToken(token); assertEquals(hash === token, false); assertEquals(hash.length, 64);
  assertEquals(hash, await hashToken(token));
});
Deno.test('invitation links use the saved shop host and never an arbitrary URL', () => {
  const token = 'a'.repeat(64);
  assertEquals(invitationUrl({ slug: 'document-centre' }, token), `https://document-centre.com/t/document-centre/account/company?invite=${token}`);
  assertEquals(invitationUrl({ slug: 'shop', custom_domain: 'shop.example.com' }, token), `https://shop.example.com/t/shop/account/company?invite=${token}`);
  assertEquals(invitationUrl({ slug: 'shop', custom_domain: 'example.com/evil' }, token).startsWith('https://document-centre.com/'), true);
});
Deno.test('acceptance requires a valid token and every action a tenant', () => {
  assertEquals(CompanyRequest.safeParse({ operation: 'accept', tenant_id: id, token: 'guess' }).success, false);
  assertEquals(CompanyRequest.safeParse({ operation: 'invite', company_id: id, email: 'x@example.test', make_admin: false }).success, false);
});
