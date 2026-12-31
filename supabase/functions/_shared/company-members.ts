// tenant_memberships.profile_id references auth.users, so PostgREST cannot
// embed public.profiles from it (PGRST200). Load profiles in a second query.
const PROFILE_COLUMNS = 'id,display_name,email,first_name,last_name';
export async function withProfiles<T extends { profile_id: string }>(admin: any, rows: T[] | null | undefined): Promise<(T & { profile: any })[]> {
  const list = rows ?? [];
  const ids = [...new Set(list.map(r => r.profile_id).filter(Boolean))];
  if (!ids.length) return [];
  const { data, error } = await admin.from('profiles').select(PROFILE_COLUMNS).in('id', ids);
  if (error) throw new Error(error.message);
  const byId = new Map<string, any>((data ?? []).map((p: any) => [p.id, p]));
  return list.map(r => ({ ...r, profile: byId.get(r.profile_id) ?? null }));
}
