import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { monthlyMinorUnits, stripePriceMatchesPlan } from "../_shared/subscription-pricing.ts";

const monthlyPrice = {
  active: true,
  currency: "zar",
  unit_amount: 399500,
  recurring: { interval: "month", interval_count: 1 },
};

Deno.test("converts the agreed major-unit prices to Stripe minor units", () => {
  assertEquals(monthlyMinorUnits(3995), 399500);
  assertEquals(monthlyMinorUnits(179), 17900);
  assertEquals(monthlyMinorUnits(349), 34900);
  assertEquals(monthlyMinorUnits(319), 31900);
  assertEquals(monthlyMinorUnits(559), 55900);
});

Deno.test("accepts only the exact active monthly amount and currency", () => {
  assertEquals(stripePriceMatchesPlan(monthlyPrice, 3995, "ZAR"), true);
});

Deno.test("replaces a Stripe price when the amount differs", () => {
  assertEquals(stripePriceMatchesPlan({ ...monthlyPrice, unit_amount: 249900 }, 3995, "ZAR"), false);
});

Deno.test("replaces a Stripe price when the currency differs", () => {
  assertEquals(stripePriceMatchesPlan({ ...monthlyPrice, currency: "usd" }, 3995, "ZAR"), false);
});

Deno.test("replaces annual or inactive prices", () => {
  assertEquals(stripePriceMatchesPlan({ ...monthlyPrice, recurring: { interval: "year", interval_count: 1 } }, 3995, "ZAR"), false);
  assertEquals(stripePriceMatchesPlan({ ...monthlyPrice, active: false }, 3995, "ZAR"), false);
});
