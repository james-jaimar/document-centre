import { describe, expect, it } from "vitest";
import {
  DEFAULT_TENANT_PLAN_SLUG,
  PUBLIC_MONTHLY_PLAN_PRICES,
  PUBLIC_TENANT_PLAN_SLUGS,
  getPublicOnboardingFee,
  getPublicPlanFallbacks,
  resolvePublicPricingRegionCode,
} from "@/lib/subscriptionPlans";

describe("public tenant subscription plans", () => {
  it("offers only Core and Multi-Branch, with Core as the new-tenant default", () => {
    expect(PUBLIC_TENANT_PLAN_SLUGS).toEqual(["core", "multi_branch"]);
    expect(DEFAULT_TENANT_PLAN_SLUG).toBe("core");
  });

  it("matches the monthly prices the owner set per region", () => {
    expect(PUBLIC_MONTHLY_PLAN_PRICES.ZA).toEqual({ core: 4995, multi_branch: 9995 });
    expect(PUBLIC_MONTHLY_PLAN_PRICES.UK).toEqual({ core: 249, multi_branch: 499 });
    expect(PUBLIC_MONTHLY_PLAN_PRICES.US).toEqual({ core: 299, multi_branch: 599 });
    expect(PUBLIC_MONTHLY_PLAN_PRICES.EU).toEqual({ core: 249, multi_branch: 499 });
    expect(PUBLIC_MONTHLY_PLAN_PRICES.AU).toEqual({ core: 399, multi_branch: 799 });
    expect(PUBLIC_MONTHLY_PLAN_PRICES.CA).toEqual({ core: 399, multi_branch: 799 });
    expect(resolvePublicPricingRegionCode("CA")).toBe("CA");
    expect(getPublicPlanFallbacks("CA").map((plan) => plan.price)).toEqual([399, 799]);
  });

  it("charges a one-off onboarding fee of R2,500, £125 and $150", () => {
    expect(getPublicOnboardingFee("ZA")).toBe(2500);
    expect(getPublicOnboardingFee("UK")).toBe(125);
    expect(getPublicOnboardingFee("US")).toBe(150);
  });

  it("uses the fee saved in settings over the default, including no fee", () => {
    expect(getPublicOnboardingFee("ZA", 3000)).toBe(3000);
    expect(getPublicOnboardingFee("ZA", 0)).toBe(0);
    expect(getPublicOnboardingFee("ZA", null)).toBe(2500);
  });
});
