export const PUBLIC_TENANT_PLAN_SLUGS = ["core", "multi_branch"] as const;
export type PublicTenantPlanSlug = (typeof PUBLIC_TENANT_PLAN_SLUGS)[number];

export const DEFAULT_TENANT_PLAN_SLUG: PublicTenantPlanSlug = "core";

export const PUBLIC_MONTHLY_PLAN_PRICES = {
  ZA: { core: 4995, multi_branch: 9995 },
  UK: { core: 249, multi_branch: 499 },
  US: { core: 299, multi_branch: 599 },
  CA: { core: 399, multi_branch: 799 },
  EU: { core: 249, multi_branch: 499 },
  AU: { core: 399, multi_branch: 799 },
} as const;

/**
 * One-off concierge onboarding fee per region, in that region's currency.
 * Display fallback only: the live value is `platform_pricing_regions.onboarding_fee`,
 * edited under Platform → Pricing Regions.
 */
export const PUBLIC_ONBOARDING_FEES = {
  ZA: 2500,
  UK: 125,
  US: 150,
  CA: 200,
  EU: 125,
  AU: 200,
} as const;

export type PublicPricingRegionCode = keyof typeof PUBLIC_MONTHLY_PLAN_PRICES;

export function resolvePublicPricingRegionCode(regionCode?: string | null): PublicPricingRegionCode {
  const normalized = regionCode?.toUpperCase();
  return normalized && normalized in PUBLIC_MONTHLY_PLAN_PRICES
    ? normalized as PublicPricingRegionCode
    : "UK";
}

export function getPublicPlanFallbacks(regionCode?: string | null) {
  const resolvedRegion = resolvePublicPricingRegionCode(regionCode);
  const prices = PUBLIC_MONTHLY_PLAN_PRICES[resolvedRegion];
  return PUBLIC_TENANT_PLAN_SLUGS.map((planSlug, index) => ({
    id: `fallback-${resolvedRegion}-${planSlug}`,
    region_id: "",
    plan_slug: planSlug,
    plan_name: planSlug === "core" ? "Core" : "Multi-Branch",
    price: prices[planSlug],
    sort_order: index + 1,
  }));
}

/**
 * The onboarding fee to show for a region. A saved amount always wins, including
 * 0 (no fee charged); the code default is used only while nothing has loaded.
 */
export function getPublicOnboardingFee(regionCode?: string | null, savedFee?: number | string | null): number {
  const saved = savedFee === null || savedFee === undefined || savedFee === "" ? NaN : Number(savedFee);
  if (Number.isFinite(saved) && saved >= 0) return saved;
  return PUBLIC_ONBOARDING_FEES[resolvePublicPricingRegionCode(regionCode)];
}
