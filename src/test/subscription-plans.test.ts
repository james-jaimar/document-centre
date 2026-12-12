import { describe, expect, it } from "vitest";
import {
  DEFAULT_TENANT_PLAN_SLUG,
  PUBLIC_MONTHLY_PLAN_PRICES,
  PUBLIC_TENANT_PLAN_SLUGS,
  getPublicPlanFallbacks,
  resolvePublicPricingRegionCode,
} from "@/lib/subscriptionPlans";

describe("public tenant subscription plans", () => {
  it("offers only Core and Multi-Branch, with Core as the new-tenant default", () => {
    expect(PUBLIC_TENANT_PLAN_SLUGS).toEqual(["core", "multi_branch"]);
    expect(DEFAULT_TENANT_PLAN_SLUG).toBe("core");
  });

  it("sets South African Core to R3,995 and Multi-Branch to R6,995", () => {
    expect(PUBLIC_MONTHLY_PLAN_PRICES.ZA).toEqual({ core: 3995, multi_branch: 6995 });
  });

  it("sets UK Core to £179 and Multi-Branch to £319", () => {
    expect(PUBLIC_MONTHLY_PLAN_PRICES.UK).toEqual({ core: 179, multi_branch: 319 });
  });

  it("sets US Core to $229 and Multi-Branch to $399", () => {
    expect(PUBLIC_MONTHLY_PLAN_PRICES.US).toEqual({ core: 229, multi_branch: 399 });
  });

  it("sets European Core to €209 and Multi-Branch to €369", () => {
    expect(PUBLIC_MONTHLY_PLAN_PRICES.EU).toEqual({ core: 209, multi_branch: 369 });
  });

  it("sets Australian Core to A$349 and Multi-Branch to A$599", () => {
    expect(PUBLIC_MONTHLY_PLAN_PRICES.AU).toEqual({ core: 349, multi_branch: 599 });
  });

  it("sets Canadian Core to C$319 and Multi-Branch to C$559", () => {
    expect(PUBLIC_MONTHLY_PLAN_PRICES.CA).toEqual({ core: 319, multi_branch: 559 });
    expect(resolvePublicPricingRegionCode("CA")).toBe("CA");
    expect(getPublicPlanFallbacks("CA").map((plan) => plan.price)).toEqual([319, 559]);
  });
});
