import { describe, expect, it } from "vitest";
import { priceChangeApplies, priceHeldUntil, priceHoldState } from "@/lib/subscriptionPriceHold";

describe("12-month subscription price hold", () => {
  const startedJan2027 = new Date("2027-01-15T10:00:00Z");
  const hold = { price_guaranteed_until: priceHeldUntil(startedJan2027).toISOString() };

  it("holds a January 2027 starter's price until January 2028", () => {
    expect(priceHeldUntil(startedJan2027).toISOString()).toBe("2028-01-15T10:00:00.000Z");
  });

  it("keeps a price or VAT increase away from them through December 2027", () => {
    expect(priceChangeApplies(hold, new Date("2027-12-31T23:59:59Z"))).toBe(false);
    expect(priceChangeApplies(hold, new Date("2028-01-15T10:00:00Z"))).toBe(true);
  });

  it("gives a June 2027 starter until June 2028", () => {
    const june = { price_guaranteed_until: priceHeldUntil(new Date("2027-06-10T00:00:00Z")).toISOString() };
    expect(priceChangeApplies(june, new Date("2028-01-20T00:00:00Z"))).toBe(false);
    expect(priceChangeApplies(june, new Date("2028-06-10T00:00:00Z"))).toBe(true);
  });

  it("flags the hold for review in its last 60 days and once it has run out", () => {
    expect(priceHoldState(null)).toBe("not_started");
    expect(priceHoldState(hold, new Date("2027-06-01T00:00:00Z"))).toBe("held");
    expect(priceHoldState(hold, new Date("2027-12-01T00:00:00Z"))).toBe("ending_soon");
    expect(priceHoldState(hold, new Date("2028-02-01T00:00:00Z"))).toBe("review_due");
  });
});
