/**
 * Split-delivery helpers: one print run per cart line (tier price on the full
 * quantity), with copies shared out across several delivery addresses.
 */

export interface SplitLine {
  id: string;
  quantity: number;
}

/** allocations[addressId][lineId] = copies going to that address. */
export type SplitAllocations = Record<string, Record<string, number>>;

export interface LineCheck {
  lineId: string;
  ordered: number;
  allocated: number;
  /** ordered - allocated: positive = still to place, negative = too many. */
  remaining: number;
}

export function allocatedFor(alloc: SplitAllocations, lineId: string): number {
  return Object.values(alloc).reduce((sum, perLine) => {
    const n = Math.floor(Number(perLine?.[lineId] ?? 0));
    return sum + (Number.isFinite(n) && n > 0 ? n : 0);
  }, 0);
}

export function checkLines(lines: SplitLine[], alloc: SplitAllocations): LineCheck[] {
  return lines.map((l) => {
    const allocated = allocatedFor(alloc, l.id);
    return { lineId: l.id, ordered: l.quantity, allocated, remaining: l.quantity - allocated };
  });
}

/** Addresses that actually receive at least one copy. */
export function activeDestinations(alloc: SplitAllocations): string[] {
  return Object.keys(alloc).filter((addr) =>
    Object.values(alloc[addr] ?? {}).some((n) => Math.floor(Number(n)) > 0),
  );
}

/**
 * Checkout may continue only when every copy of every line has exactly one
 * destination and at least two addresses receive copies.
 */
export function isSplitComplete(lines: SplitLine[], alloc: SplitAllocations): boolean {
  if (!lines.length) return false;
  if (activeDestinations(alloc).length < 2) return false;
  return checkLines(lines, alloc).every((c) => c.remaining === 0);
}

/** Cart lines re-quantified for one destination (for weight-based shipping quotes). */
export function itemsForDestination<T extends { id: string; quantity: number }>(
  items: T[],
  alloc: SplitAllocations,
  addressId: string,
): T[] {
  const perLine = alloc[addressId] ?? {};
  return items
    .map((i) => ({ ...i, quantity: Math.max(0, Math.floor(Number(perLine[i.id] ?? 0))) }))
    .filter((i) => i.quantity > 0);
}

/** DN-<order>-A, -B … -Z, -AA … for the nth (0-based) consignment. */
export function consignmentSuffix(index: number): string {
  let n = index;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}
