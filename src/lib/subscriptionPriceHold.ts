/**
 * Month-to-month subscriptions with a 12-month price hold.
 *
 * The hold itself is stamped in the database when a subscription first pays
 * (`price_locked_amount`, `price_guaranteed_until`); these helpers only read
 * it for display, whatever payment provider collects the money.
 */
export const PRICE_HOLD_MONTHS = 12;
/** How long before the hold ends we flag a subscription for review and notice. */
export const PRICE_HOLD_NOTICE_DAYS = 60;

export type PriceHoldState = "not_started" | "held" | "ending_soon" | "review_due";

export interface PriceHold {
  price_locked_amount?: number | string | null;
  price_locked_currency?: string | null;
  price_locked_at?: string | null;
  price_guaranteed_until?: string | null;
}

/** The date a price that started on `start` is held until. */
export function priceHeldUntil(start: Date): Date {
  const until = new Date(start.getTime());
  until.setUTCMonth(until.getUTCMonth() + PRICE_HOLD_MONTHS);
  return until;
}

export function priceHoldState(hold: PriceHold | null | undefined, now: Date = new Date()): PriceHoldState {
  if (!hold?.price_guaranteed_until) return "not_started";
  const until = new Date(hold.price_guaranteed_until).getTime();
  if (until <= now.getTime()) return "review_due";
  const noticeFrom = until - PRICE_HOLD_NOTICE_DAYS * 24 * 60 * 60 * 1000;
  return now.getTime() >= noticeFrom ? "ending_soon" : "held";
}

/** True when a catalogue price change may reach this subscriber on `date`. */
export function priceChangeApplies(hold: PriceHold | null | undefined, date: Date): boolean {
  if (!hold?.price_guaranteed_until) return true;
  return date.getTime() >= new Date(hold.price_guaranteed_until).getTime();
}

export function formatHeldPrice(hold: PriceHold | null | undefined): string | null {
  if (hold?.price_locked_amount == null || !hold.price_locked_currency) return null;
  const amount = Number(hold.price_locked_amount);
  if (!Number.isFinite(amount)) return null;
  try {
    return new Intl.NumberFormat("en-ZA", {
      style: "currency",
      currency: hold.price_locked_currency,
      minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${hold.price_locked_currency} ${amount}`;
  }
}

export function formatHoldDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}
