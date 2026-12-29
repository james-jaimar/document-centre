import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useAuth } from "@/hooks/useAuth";
import { isAnonymousUser } from "@/lib/tenantSignOut";
import { emptyPlan, normalisePackingPrices, normalisePlan, type PriceEstimate, type ProgrammePlan, type ProgrammeSnapshot } from "@/lib/programmes/rules";

export interface Programme {
  id: string; tenant_id: string; branch_id: string | null; profile_id: string; name: string; reference: string | null; needed_by: string | null;
  status: "draft" | "submitted" | "cancelled"; programme_number: string | null; plan: ProgrammePlan; snapshot: ProgrammeSnapshot | null;
  submitted_at: string | null; created_at: string; updated_at: string;
}
const table = () => (supabase as any).from("print_programmes");
const shape = (row: any): Programme => ({ ...row, plan: normalisePlan(row.plan) });

/** One of the signed-in customer's programmes, read fresh (RLS limits it to their own). */
export async function fetchProgramme(id: string, tenantId: string): Promise<Programme | null> {
  const { data, error } = await table().select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw error;
  return data ? shape(data) : null;
}

export async function fetchPackingPrices(tenantId: string) {
  const { data, error } = await supabase.from("tenant_settings").select("setting_value")
    .eq("tenant_id", tenantId).eq("category", "build_a_pack").eq("setting_key", "packing_prices").maybeSingle();
  if (error) throw error;
  return normalisePackingPrices(data?.setting_value);
}

export function useBuildAPackEnabled() {
  const { tenantId } = useTenantContext();
  return useQuery({
    queryKey: ["build-a-pack-enabled", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("build_a_pack_enabled", { p_tenant_id: tenantId });
      if (error) throw error;
      return data === true;
    },
  });
}

/** The shop's packing options and prices; missing = nothing offered. */
export function usePackingPrices() {
  const { tenantId } = useTenantContext();
  return useQuery({
    queryKey: ["build-a-pack-packing-prices", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      return fetchPackingPrices(tenantId!);
    },
  });
}

/** The signed-in customer's own programmes in this shop. */
export function useProgrammes() {
  const { tenantId } = useTenantContext();
  const { user } = useAuth();
  return useQuery({
    queryKey: ["programmes", tenantId, user?.id],
    enabled: !!tenantId && !!user && !isAnonymousUser(user),
    queryFn: async () => {
      const { data, error } = await table().select("id,name,reference,needed_by,status,programme_number,updated_at,submitted_at,plan,snapshot")
        .eq("tenant_id", tenantId).eq("profile_id", user!.id).order("updated_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map(shape) as Programme[];
    },
  });
}

export function useProgramme(id: string | undefined) {
  const { tenantId } = useTenantContext();
  const { user } = useAuth();
  return useQuery({
    queryKey: ["programme", tenantId, user?.id, id],
    enabled: !!tenantId && !!user && !isAnonymousUser(user) && !!id,
    queryFn: async () => {
      const { data, error } = await table().select("*").eq("id", id).eq("tenant_id", tenantId).eq("profile_id", user!.id).maybeSingle();
      if (error) throw error;
      return data ? shape(data) : null;
    },
  });
}

export function useProgrammeActions() {
  const { tenantId, appId } = useTenantContext();
  const { user } = useAuth();
  const qc = useQueryClient();
  const refresh = () => { qc.invalidateQueries({ queryKey: ["programmes", tenantId] }); qc.invalidateQueries({ queryKey: ["programme", tenantId] }); };
  const create = useMutation({
    mutationFn: async (input: { name: string; branchId: string | null; from?: Programme }) => {
      if (!tenantId || !appId || !user) throw new Error("Sign in to build a pack");
      // A copy keeps documents, packs and locations but never old prices, numbers or approvals.
      const { data, error } = await table().insert({
        tenant_id: tenantId, app_id: appId, branch_id: input.branchId, profile_id: user.id, name: input.name,
        reference: input.from?.reference ?? null, plan: input.from?.plan ?? emptyPlan(),
      }).select("id").single();
      if (error) throw error;
      return data.id as string;
    },
    onSuccess: refresh,
  });
  const save = useMutation({
    mutationFn: async (input: { id: string; name: string; reference: string | null; needed_by: string | null; plan: ProgrammePlan; expectedUpdatedAt: string }) => {
      const { data, error } = await table().update({ name: input.name, reference: input.reference, needed_by: input.needed_by, plan: input.plan })
        .eq("id", input.id).eq("status", "draft").eq("updated_at", input.expectedUpdatedAt).select("id,updated_at");
      if (error) throw error;
      if (!data?.length) throw new Error("This programme changed in another window. Reload before editing.");
      return data[0].updated_at as string;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["programmes", tenantId] }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { const { error } = await table().delete().eq("id", id).eq("status", "draft"); if (error) throw error; },
    onSuccess: refresh,
  });
  const submit = useMutation({
    mutationFn: async (input: { id: string; currency: string; estimates: Record<string, PriceEstimate | null> }) => {
      const { data, error } = await supabase.functions.invoke("order-engine", { body: { action: "programme", operation: "submit", tenant_id: tenantId, ...input } });
      if (error) {
        let detail = error.message;
        try { const result = await error.context?.json(); detail = result?.error || detail; } catch { /* keep the original message */ }
        throw new Error(detail);
      }
      if (data?.error) throw new Error(data.error);
      return data as { id: string; programme_number: string };
    },
    onSuccess: refresh,
  });
  return { create, save, remove, submit };
}

/** Submitted programmes for the shop's staff. Drafts are never visible to staff. */
export function useAdminProgrammes() {
  const { tenantId } = useTenantContext();
  return useQuery({
    queryKey: ["admin-programmes", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await table().select("id,name,reference,needed_by,status,programme_number,submitted_at,snapshot")
        .eq("tenant_id", tenantId).neq("status", "draft").order("submitted_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Programme[];
    },
  });
}

export function useAdminProgramme(id: string | undefined) {
  const { tenantId } = useTenantContext();
  return useQuery({
    queryKey: ["admin-programme", tenantId, id],
    enabled: !!tenantId && !!id,
    queryFn: async () => {
      const { data, error } = await table().select("*").eq("id", id).eq("tenant_id", tenantId).neq("status", "draft").maybeSingle();
      if (error) throw error;
      return (data ?? null) as Programme | null;
    },
  });
}
