export type CompanyParty = { id: string; name: string; isAdmin: boolean; requiresApproval: boolean; company: any };
/** Branch memberships are one company identity, never an arbitrary first row. */
export function companyParty(rows: any[]): CompanyParty | null {
  const grouped = new Map<string, any[]>();
  for (const row of rows) if (row.company_id && row.company) {
    const list = grouped.get(row.company_id) ?? []; list.push(row); grouped.set(row.company_id, list);
  }
  if (grouped.size > 1) throw new Error('Your account is linked to more than one company. Ask the shop to confirm the correct company.');
  const entry = [...grouped.entries()][0]; if (!entry) return null;
  const [id, memberships] = entry; const c = memberships[0].company;
  if (c.is_active === false) throw new Error('Your company account is inactive. Contact the shop.');
  return { id, name: c.trading_name || c.name, isAdmin: memberships.some(m => m.is_primary_contact === true), requiresApproval: c.require_order_approval === true, company: c };
}
export function shelfAccess(row: any, actor: string, memberships: any[], manage = false): boolean {
  if (!row.company_id) return row.profile_id === actor;
  return memberships.some(m => m.company_id === row.company_id && m.company?.is_active !== false && (!manage || m.is_primary_contact === true));
}
export function withoutQuantity(spec: any) { const { quantity: _q, weight: _w, programme_document_id: _p, ...rest } = spec ?? {}; return rest; }
export function stableValue(value: any): string {
  if (Array.isArray(value)) return '[' + value.map(stableValue).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+stableValue(value[k])).join(',') + '}';
  return JSON.stringify(value);
}
export function assertLibrarySpec(current: any, frozen: any) {
  if (stableValue(withoutQuantity(current)) !== stableValue(withoutQuantity(frozen))) throw new Error('Company book specifications are locked. Open a fresh company bookshelf copy.');
}
export function paymentPermission(approval: any, admin: boolean) {
  if (approval && (approval.status !== 'approved' || !admin)) throw new Error('Only a company administrator can pay an approved company order.');
}

/** An upfront-only company cannot be bypassed by an older branch membership. */
export function companyPaymentMode(rows: any[]): string {
  const active = rows.filter(m => m.is_active !== false);
  if (active.some(m => m.company?.is_active !== false && m.company?.payment_terms_mode === 'prepaid')) return 'prepaid';
  const row = active.find(m => m.payment_terms_mode != null) ?? active[0];
  return row?.payment_terms_mode ?? (row?.company?.is_active !== false ? row?.company?.payment_terms_mode : null) ?? 'account';
}
