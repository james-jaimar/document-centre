import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import type { PrintFloorProductLink } from "@/lib/printfloor/api";
import { printFloorKeys, usePrintFloorLinks, useShopProducts, type ShopProduct } from "@/hooks/usePrintFloor";

function ProductRow({
  tenantId,
  product,
  link,
}: {
  tenantId: string;
  product: ShopProduct;
  link: PrintFloorProductLink | undefined;
}) {
  const qc = useQueryClient();
  const [code, setCode] = useState(link?.floor_code ?? "");
  const [useFloor, setUseFloor] = useState(link?.use_floor_workflow ?? true);
  useEffect(() => {
    setCode(link?.floor_code ?? "");
    setUseFloor(link?.use_floor_workflow ?? true);
  }, [link?.floor_code, link?.use_floor_workflow]);

  const save = useMutation({
    mutationFn: async (next: { code: string; useFloor: boolean }) => {
      const table = (supabase as any).from("printfloor_product_links");
      const trimmed = next.code.trim();
      const { error } = trimmed
        ? await table.upsert(
            { tenant_id: tenantId, product_family_id: product.id, floor_code: trimmed, use_floor_workflow: next.useFloor },
            { onConflict: "tenant_id,product_family_id" },
          )
        : await table.delete().eq("tenant_id", tenantId).eq("product_family_id", product.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: printFloorKeys.links(tenantId) });
      toast.success(`${product.name} saved`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const changed = code.trim() !== (link?.floor_code ?? "") || (!!code.trim() && useFloor !== (link?.use_floor_workflow ?? true));

  return (
    <tr className="border-b last:border-0">
      <td className="py-2 pr-3">{product.name}</td>
      <td className="py-2 pr-3">
        <Input
          className="h-8 w-44"
          aria-label={`Factory product code for ${product.name}`}
          placeholder="e.g. BC-500-GLOSS"
          maxLength={100}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </td>
      <td className="py-2 pr-3">
        <Switch
          checked={useFloor && !!code.trim()}
          disabled={!code.trim()}
          aria-label={`Use the factory's workflow for ${product.name}`}
          onCheckedChange={setUseFloor}
        />
      </td>
      <td className="py-2 text-right">
        <Button size="sm" variant="outline" disabled={!changed || save.isPending} onClick={() => save.mutate({ code, useFloor })}>
          Save
        </Button>
      </td>
    </tr>
  );
}

export function ProductsCard({ tenantId }: { tenantId: string }) {
  const products = useShopProducts(tenantId);
  const links = usePrintFloorLinks(tenantId);
  const linkByProduct = new Map((links.data ?? []).map((l) => [l.product_family_id, l]));

  return (
    <section className="space-y-4 rounded-lg border bg-card p-5">
      <div>
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <Package className="h-5 w-5 text-primary" aria-hidden /> Products with a factory preset
        </h3>
        <p className="text-sm text-muted-foreground">
          Optional. Give a product the code of its matching product preset in PrintFloor. With “Use the factory's
          workflow” on, the job is sent with that code only and PrintFloor applies its own preset stages. With it off,
          your stage rules are sent and the code is used to file the job under that preset.
        </p>
      </div>
      {products.isLoading || links.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : products.isError || links.isError ? (
        <p className="text-sm text-destructive">Could not load the products.</p>
      ) : !products.data?.length ? (
        <p className="text-sm text-muted-foreground">This print shop has no products yet.</p>
      ) : (
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Product</th>
                <th className="py-2 pr-3 font-medium">Factory product code</th>
                <th className="py-2 pr-3 font-medium">Use the factory's workflow</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {products.data.map((p) => (
                <ProductRow key={p.id} tenantId={tenantId} product={p} link={linkByProduct.get(p.id)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
