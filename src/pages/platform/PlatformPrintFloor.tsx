import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, Factory } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useTenants } from "@/hooks/useTenants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PrintFloorPanel } from "@/components/printfloor/PrintFloorPanel";

interface Row {
  tenant_id: string;
  is_available: boolean;
  is_enabled: boolean;
  endpoint_url: string | null;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
}

export default function PlatformPrintFloor() {
  const [params, setParams] = useSearchParams();
  const shop = params.get("shop");
  const tenants = useTenants();
  const connections = useQuery({
    queryKey: ["printfloor", "all-connections"],
    queryFn: async (): Promise<Record<string, Row>> => {
      const { data, error } = await (supabase as any).from("printfloor_connections")
        .select("tenant_id, is_available, is_enabled, endpoint_url, last_tested_at, last_test_ok");
      if (error) throw new Error(error.message);
      return Object.fromEntries(((data ?? []) as Row[]).map((r) => [r.tenant_id, r]));
    },
  });

  const openShop = (id: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set("shop", id);
      else next.delete("shop");
      return next;
    });

  const selected = shop ? tenants.data?.find((t) => t.id === shop) : null;

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
          <Factory className="h-6 w-6" aria-hidden /> PrintFloor
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose which print shops can send their jobs to a PrintFloor factory, and set up or check each connection.
        </p>
      </div>

      {shop ? (
        <div className="space-y-4">
          <Button variant="outline" size="sm" onClick={() => openShop(null)}>
            <ArrowLeft className="mr-2 h-4 w-4" /> All print shops
          </Button>
          {tenants.isLoading ? (
            <Skeleton className="h-16 w-full rounded-lg" />
          ) : selected ? (
            <>
              <h2 className="text-xl font-semibold">{selected.name}</h2>
              <PrintFloorPanel tenantId={selected.id} canSetAvailability />
            </>
          ) : (
            <p className="text-sm text-destructive">That print shop was not found.</p>
          )}
        </div>
      ) : tenants.isLoading || connections.isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 w-full rounded-lg" />)}
        </div>
      ) : tenants.isError || connections.isError ? (
        <p className="text-sm text-destructive">Could not load the print shops.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Print shop</th>
                <th className="px-4 py-2 font-medium">PrintFloor</th>
                <th className="px-4 py-2 font-medium">Last connection test</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {(tenants.data ?? []).map((t) => {
                const c = connections.data?.[t.id];
                return (
                  <tr key={t.id} className="border-t">
                    <td className="px-4 py-3 font-medium">{t.name}</td>
                    <td className="px-4 py-3">
                      {!c?.is_available ? (
                        <Badge variant="outline">Not available</Badge>
                      ) : c.is_enabled ? (
                        <Badge>Sending jobs</Badge>
                      ) : (
                        <Badge variant="secondary">{c.endpoint_url ? "Available — switched off" : "Available — not set up"}</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {c?.last_tested_at
                        ? `${c.last_test_ok ? "Worked" : "Failed"} · ${new Date(c.last_tested_at).toLocaleString()}`
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="outline" onClick={() => openShop(t.id)}>Manage</Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
