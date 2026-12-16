import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  callPrintFloor,
  type PrintFloorProductLink,
  type PrintFloorRule,
  type PrintFloorStage,
  type PrintFloorView,
} from "@/lib/printfloor/api";

const db = supabase as any;

export const printFloorKeys = {
  connection: (tenantId: string) => ["printfloor", "connection", tenantId],
  stages: (tenantId: string) => ["printfloor", "stages", tenantId],
  rules: (tenantId: string) => ["printfloor", "rules", tenantId],
  links: (tenantId: string) => ["printfloor", "links", tenantId],
  products: (tenantId: string) => ["printfloor", "products", tenantId],
  options: (tenantId: string) => ["printfloor", "options", tenantId],
  jobs: (tenantId: string) => ["printfloor", "recent-jobs", tenantId],
  dispatch: (jobId: string) => ["printfloor", "dispatch", jobId],
  switchedOn: (tenantId: string, jobId?: string) => jobId
    ? ["printfloor", "switched-on", tenantId, jobId]
    : ["printfloor", "switched-on", tenantId],
};

export function usePrintFloorConnection(tenantId: string) {
  return useQuery({
    queryKey: printFloorKeys.connection(tenantId),
    queryFn: () => callPrintFloor<PrintFloorView>("printfloor-settings", { action: "get", tenant_id: tenantId }),
    retry: false,
  });
}

export function usePrintFloorStages(tenantId: string) {
  return useQuery({
    queryKey: printFloorKeys.stages(tenantId),
    queryFn: async (): Promise<PrintFloorStage[]> => {
      const { data, error } = await db.from("printfloor_stages").select("*").eq("tenant_id", tenantId)
        .order("order_index").order("name");
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

export function usePrintFloorRules(tenantId: string) {
  return useQuery({
    queryKey: printFloorKeys.rules(tenantId),
    queryFn: async (): Promise<PrintFloorRule[]> => {
      const { data, error } = await db.from("printfloor_stage_rules").select("*").eq("tenant_id", tenantId)
        .order("created_at");
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

export function usePrintFloorLinks(tenantId: string) {
  return useQuery({
    queryKey: printFloorKeys.links(tenantId),
    queryFn: async (): Promise<PrintFloorProductLink[]> => {
      const { data, error } = await db.from("printfloor_product_links")
        .select("id, product_family_id, floor_code, use_floor_workflow").eq("tenant_id", tenantId);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

export interface ShopProduct {
  id: string;
  name: string;
  slug: string | null;
}

/** The shop's own products; the master catalogue only when the shop has none of its own. */
export function useShopProducts(tenantId: string) {
  return useQuery({
    queryKey: printFloorKeys.products(tenantId),
    queryFn: async (): Promise<ShopProduct[]> => {
      const { data, error } = await db.from("product_families").select("id, name, slug, tenant_id")
        .or(`tenant_id.eq.${tenantId},tenant_id.is.null`).order("name");
      if (error) throw new Error(error.message);
      const rows: any[] = data ?? [];
      const own = rows.filter((r) => r.tenant_id === tenantId);
      return (own.length ? own : rows).map((r) => ({ id: r.id, name: r.name, slug: r.slug }));
    },
  });
}

/** Option names and the values customers have actually chosen, from the shop's recent jobs. */
export function useChosenOptions(tenantId: string) {
  return useQuery({
    queryKey: printFloorKeys.options(tenantId),
    queryFn: async (): Promise<Record<string, string[]>> => {
      const { data, error } = await db.from("order_jobs").select("opts:product_snapshot->selected_options")
        .eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(300);
      if (error) throw new Error(error.message);
      const found = new Map<string, Set<string>>();
      for (const row of (data ?? []) as any[]) {
        if (!Array.isArray(row.opts)) continue;
        for (const o of row.opts) {
          const name = String(o?.name ?? o?.group ?? "").trim();
          const value = String(o?.label ?? o?.slug ?? "").trim();
          if (!name) continue;
          if (!found.has(name)) found.set(name, new Set());
          if (value) found.get(name)!.add(value);
        }
      }
      return Object.fromEntries([...found].map(([name, values]) => [name, [...values].sort()]));
    },
  });
}

export interface RecentJob {
  id: string;
  job_number: string;
  product_name: string | null;
}

export function useRecentJobs(tenantId: string) {
  return useQuery({
    queryKey: printFloorKeys.jobs(tenantId),
    queryFn: async (): Promise<RecentJob[]> => {
      const { data, error } = await db.from("order_jobs").select("id, job_number, product_name")
        .eq("tenant_id", tenantId).neq("job_status", "draft").order("created_at", { ascending: false }).limit(25);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

export interface PrintFloorDispatch {
  id: string;
  status: "pending" | "sending" | "sent" | "failed" | "skipped";
  floor_reference: string | null;
  floor_status: string | null;
  floor_progress: { stage_id: string; stage_name: string | null; part: string; status: string; at: string }[];
  stages: { stage_name: string; part: string; specification_name?: string | null; added_by_factory?: boolean }[];
  /** Notes from the factory about anything it could not match exactly. */
  warnings: string[] | null;
  last_error: string | null;
  sent_at: string | null;
}

/** Null for staff who may not see factory hand-offs, or when the job was never queued. */
export function usePrintFloorDispatch(jobId: string) {
  return useQuery({
    queryKey: printFloorKeys.dispatch(jobId),
    queryFn: async (): Promise<PrintFloorDispatch | null> => {
      const { data, error } = await db.from("printfloor_dispatches")
        .select("id, status, floor_reference, floor_status, floor_progress, stages, warnings, last_error, sent_at")
        .eq("job_id", jobId).maybeSingle();
      if (error) throw new Error(error.message);
      return data ?? null;
    },
  });
}

export function usePrintFloorSwitchedOn(tenantId: string | null | undefined, jobId: string) {
  return useQuery({
    queryKey: printFloorKeys.switchedOn(tenantId ?? "none", jobId),
    enabled: !!tenantId && !!jobId,
    staleTime: 60_000,
    queryFn: async (): Promise<boolean> => {
      const { data, error } = await db.rpc("printfloor_job_enabled", { p_job_id: jobId });
      if (error) throw new Error(error.message);
      return data === true;
    },
  });
}
