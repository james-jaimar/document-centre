import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { withProfiles } from './company-members.ts';
const client = (profiles: any[], seen: string[]) => ({ from: (table: string) => ({ select: (cols: string) => { seen.push(`${table}:${cols}`); return { in: (_k: string, ids: string[]) => Promise.resolve({ data: profiles.filter(p => ids.includes(p.id)), error: null }) }; } }) });
Deno.test('company members get their profile from a separate profiles lookup, never an embedded join', async () => {
  const seen: string[] = [];
  const rows = await withProfiles(client([{ id: 'a', email: 'a@example.test' }], seen), [{ profile_id: 'a' }, { profile_id: 'a' }, { profile_id: 'b' }]);
  assertEquals(rows.map(r => r.profile?.email ?? null), ['a@example.test', 'a@example.test', null]);
  assertEquals(seen.length, 1); assertEquals(seen[0].startsWith('profiles:'), true); assertEquals(seen[0].includes('('), false);
});
Deno.test('no members means no profiles lookup', async () => {
  const seen: string[] = []; assertEquals(await withProfiles(client([], seen), []), []); assertEquals(seen.length, 0);
});
