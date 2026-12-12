export const PUBLIC_TENANT_PLAN_SLUGS = ["core", "multi_branch"] as const;
export type PublicTenantPlanSlug = (typeof PUBLIC_TENANT_PLAN_SLUGS)[number];

export const DEFAULT_TENANT_PLAN_SLUG: PublicTenantPlanSlug = "core";

export const PUBLIC_MONTHLY_PLAN_PRICES = {
  ZA: { core: 3995, multi_branch: 6995 },
  UK: { core: 179, multi_branch: 319 },
  US: { core: 229, multi_branch: 399 },
  CA: { core: 319, multi_branch: 559 },
  EU: { core: 209, multi_branch: 369 },
  AU: { core: 349, multi_branch: 599 },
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
