import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useCatalogBackedOptions } from "@/hooks/useCatalogBackedOptions";
import { useItemPricing } from "@/hooks/useItemPricing";
import { buildPricingSpec } from "@/lib/pricing/pricingSpec";
import { getFamilyKind, isSingleSheetKind } from "@/lib/products/familyKind";
import type { ItemSpec } from "@/lib/calculatePrice";
import type { BookshelfItem } from "@/hooks/useBookshelf";
import type { PriceEstimate } from "@/lib/programmes/rules";

/**
 * Prices one saved document at its combined copy count through the shop's
 * normal pricing engine, so the real volume tier applies. Renders nothing;
 * reports the estimate (or null when it cannot be priced here) to the parent.
 */
export function ProgrammeDocPrice({ docId, item, quantity, currency, baseCurrency, branchId, onPrice }: {
  docId: string; item: BookshelfItem; quantity: number; currency: string; baseCurrency: string; branchId: string | null;
  onPrice: (docId: string, estimate: PriceEstimate | null, loading: boolean) => void;
}) {
  const { tenantId } = useTenantContext();
  const familyId = item.snapshot.product_family_id;
  const family = useQuery({
    queryKey: ["programme-family", familyId],
    enabled: !!familyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("product_families").select("id,slug,kind,quantity_mode").eq("id", familyId).maybeSingle();
      if (error) throw error;
      return data as { id: string; slug: string | null; kind: string | null; quantity_mode: string | null } | null;
    },
  });
  const options = useCatalogBackedOptions(familyId, branchId);
  const spec = useMemo<ItemSpec>(() => buildPricingSpec(
    { ...(item.snapshot.spec as unknown as ItemSpec), quantity: Math.max(1, quantity) },
    (item.snapshot.sections ?? []) as any, (item.snapshot.documents ?? []) as any,
    isSingleSheetKind(getFamilyKind(family.data)),
  ), [item, quantity, family.data]);
  const { unitPrice, total } = useItemPricing({ tenantId, branchId, productFamilyId: familyId, currency, spec, options: (options.data ?? []) as any, baseCurrency });
  const loading = family.isLoading || options.isLoading;
  // Fixed-pack products are priced from pack rows, not per copy: leave those to be confirmed.
  const priced = !loading && quantity > 0 && total > 0 && family.data?.quantity_mode !== "blocks";
  useEffect(() => {
    onPrice(docId, priced ? { unit: unitPrice, total } : null, loading);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, priced, unitPrice, total, loading]);
  return null;
}
