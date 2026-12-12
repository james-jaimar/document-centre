export interface StripePriceForComparison {
  active: boolean;
  currency: string;
  unit_amount: number | null;
  recurring: { interval: string; interval_count: number } | null;
}

export function monthlyMinorUnits(amount: number): number {
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Plan price must be a non-negative number");
  return Math.round(amount * 100);
}

export function stripePriceMatchesPlan(
  price: StripePriceForComparison,
  amount: number,
  currency: string,
): boolean {
  return price.active
    && price.currency.toLowerCase() === currency.toLowerCase()
    && price.unit_amount === monthlyMinorUnits(amount)
    && price.recurring?.interval === "month"
    && price.recurring.interval_count === 1;
}
