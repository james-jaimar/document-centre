import { describe, expect, it } from "vitest";
import { isAccountPage } from "@/lib/customerPortalArea";

const id = "ba99042b-73bf-4557-8727-73923720d64d";

describe("which customer pages use the calm account frame", () => {
  it("covers orders, bookshelf, quotes, company and account, with or without a branch in the address", () => {
    for (const path of [
      "/t/shop/orders", `/t/shop/main/orders/${id}`, "/t/shop/bookshelf", "/t/shop/main/quotes", "/t/shop/quotes/q1",
      "/t/shop/account", "/t/shop/account/company", `/t/shop/account/approvals/${id}`, "/orders", "/orders/",
    ]) expect(isAccountPage(path), path).toBe(true);
  });
  it("leaves the shop, builders, cart, checkout and Build a Pack on their own layouts", () => {
    for (const path of [
      "/t/shop", "/t/shop/shop", "/t/shop/orders/new", "/t/shop/orders/new/photo-prints", `/t/shop/orders/${id}/build`,
      `/t/shop/orders/${id}/files`, `/t/shop/orders/${id}/confirmation`, "/t/shop/cart", "/t/shop/checkout", "/t/shop/programmes", "/t/shop/programmes/p1",
    ]) expect(isAccountPage(path), path).toBe(false);
  });
});
