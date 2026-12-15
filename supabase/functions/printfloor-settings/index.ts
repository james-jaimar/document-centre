// A print shop's owner/admin manages their PrintFloor link: address, on/off,
// the shared key (shown once), a connection test and the stage list sync.
import { z } from "https://esm.sh/zod@3.23.8";
import { endpointUrlProblem } from "../_shared/printfloor-rules.ts";
import {
  adminClient,
  bridgeCors,
  callFloor,
  json,
  readConnectionSecret,
  isPlatformAdmin,
  isTenantAdmin,
  requireUser,
  type Admin,
} from "../_shared/printfloor.ts";

const Schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("get"), tenant_id: z.string().uuid() }),
  z.object({
    action: z.literal("save"),
    tenant_id: z.string().uuid(),
    endpoint_url: z.string().trim().max(500).nullable().optional(),
    is_enabled: z.boolean().optional(),
    auto_send: z.boolean().optional(),
  }),
  z.object({ action: z.literal("rotate_key"), tenant_id: z.string().uuid() }),
  z.object({ action: z.literal("test"), tenant_id: z.string().uuid() }),
  z.object({ action: z.literal("sync_stages"), tenant_id: z.string().uuid() }),
  z.object({ action: z.literal("set_available"), tenant_id: z.string().uuid(), available: z.boolean() }),
]);

const StagesSchema = z.object({
  stages: z.array(z.object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(200),
    group: z.string().max(200).nullable().optional(),
    order_index: z.number().int().optional(),
    supports_parts: z.boolean().optional(),
    is_active: z.boolean().optional(),
    speed_unit: z.string().max(60).nullable().optional(),
    // Each stage's options, e.g. "Matt Film Lamination 2 sides".
    specifications: z.array(z.object({
      id: z.string().min(1).max(100),
      name: z.string().min(1).max(200),
      speed_per_hour: z.number().nullable().optional(),
      setup_minutes: z.number().nullable().optional(),
      speed_unit: z.string().max(60).nullable().optional(),
    })).max(200).nullable().optional(),
  })).max(500),
});

const PUBLIC_COLUMNS =
  "id, tenant_id, is_available, is_enabled, auto_send, endpoint_url, secret_hint, stages_synced_at, last_tested_at, last_test_ok, last_error";

async function ensureConnection(admin: Admin, tenantId: string) {
  const { data: existing } = await admin.from("printfloor_connections")
    .select("*").eq("tenant_id", tenantId).maybeSingle();
  if (existing) return existing as any;
  const { data: created, error } = await admin.from("printfloor_connections")
    .insert({ tenant_id: tenantId }).select("*").single();
  if (error) throw new Error(error.message);
  return created as any;
}

const publicView = async (admin: Admin, tenantId: string) => {
  const { data } = await admin.from("printfloor_connections").select(PUBLIC_COLUMNS).eq("tenant_id", tenantId).maybeSingle();
  return { connection: data, has_key: !!(data as any)?.secret_hint, inbound_url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/printfloor-inbound` };
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: bridgeCors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const parsed = Schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    const input = parsed.data;

    const admin = adminClient();
    const auth = await requireUser(req);
    if (auth instanceof Response) return auth;
    if (!(await isTenantAdmin(admin, auth.userId, input.tenant_id))) return json({ error: "Forbidden" }, 403);

    const platform = await isPlatformAdmin(admin, auth.userId);

    // The system area decides which print shops may use PrintFloor.
    if (input.action === "set_available") {
      if (!platform) return json({ error: "Forbidden" }, 403);
      const row = await ensureConnection(admin, input.tenant_id);
      await admin.from("printfloor_connections")
        .update(input.available ? { is_available: true } : { is_available: false, is_enabled: false })
        .eq("id", row.id);
      return json({ available: input.available, ...(await publicView(admin, input.tenant_id)) });
    }

    if (!platform) {
      const { data: row } = await admin.from("printfloor_connections")
        .select("is_available").eq("tenant_id", input.tenant_id).maybeSingle();
      if (!(row as any)?.is_available) {
        if (input.action === "get") return json({ available: false, connection: null, has_key: false, inbound_url: null });
        return json({ error: "PrintFloor has not been made available to this print shop yet" }, 403);
      }
    }

    const conn = await ensureConnection(admin, input.tenant_id);

    if (input.action === "get") return json({ available: !!conn.is_available, ...(await publicView(admin, input.tenant_id)) });

    if (input.action === "save") {
      const patch: Record<string, unknown> = {};
      if (input.endpoint_url !== undefined) {
        const url = input.endpoint_url ? input.endpoint_url : null;
        if (url) {
          const problem = endpointUrlProblem(url);
          if (problem) return json({ error: problem }, 400);
        }
        patch.endpoint_url = url;
      }
      if (input.auto_send !== undefined) patch.auto_send = input.auto_send;
      if (input.is_enabled !== undefined) {
        const endpoint = patch.endpoint_url !== undefined ? patch.endpoint_url : conn.endpoint_url;
        if (input.is_enabled && !conn.is_available) {
          return json({ error: "Make PrintFloor available to this print shop first" }, 400);
        }
        if (input.is_enabled && (!endpoint || !conn.secret_id)) {
          return json({ error: "Add the PrintFloor address and create a key before switching the link on" }, 400);
        }
        patch.is_enabled = input.is_enabled;
      }
      // A link can't stay on without an address.
      if (patch.endpoint_url === null) patch.is_enabled = false;
      if (Object.keys(patch).length) {
        await admin.from("printfloor_connections").update(patch).eq("id", conn.id);
      }
      return json(await publicView(admin, input.tenant_id));
    }

    if (input.action === "rotate_key") {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const secret = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
      const { data: secretId, error } = await admin.rpc("create_payment_secret", {
        p_name: `printfloor_${input.tenant_id}_${Date.now()}`,
        p_secret: JSON.stringify({ secret }),
      });
      if (error || !secretId) return json({ error: "Could not store the key" }, 500);
      await admin.from("printfloor_connections")
        .update({ secret_id: secretId, secret_hint: secret.slice(-4), last_test_ok: null, last_tested_at: null })
        .eq("id", conn.id);
      if (conn.secret_id) await admin.rpc("delete_payment_secret", { p_secret_id: conn.secret_id });
      // The only time the key is ever returned.
      return json({ ...(await publicView(admin, input.tenant_id)), connection_id: conn.id, key: secret });
    }

    const secret = await readConnectionSecret(admin, conn.secret_id);
    if (!conn.endpoint_url || !secret) {
      return json({ error: "Add the PrintFloor address and create a key first" }, 400);
    }

    if (input.action === "test") {
      const result = await callFloor(conn, secret, { type: "ping", version: 1, connection_id: conn.id }, 10000);
      const ok = result.ok && result.data?.ok === true;
      await admin.from("printfloor_connections").update({
        last_tested_at: new Date().toISOString(),
        last_test_ok: ok,
        last_error: ok ? null : (result.error ?? "PrintFloor did not confirm the connection"),
      }).eq("id", conn.id);
      return json({ ok, error: ok ? null : (result.error ?? "PrintFloor did not confirm the connection"), ...(await publicView(admin, input.tenant_id)) }, ok ? 200 : 502);
    }

    // sync_stages
    const result = await callFloor(conn, secret, { type: "stages", version: 1, connection_id: conn.id }, 15000);
    const list = StagesSchema.safeParse(result.data);
    if (!result.ok || !list.success) {
      const error = result.error ?? "PrintFloor sent a stage list this system could not read";
      await admin.from("printfloor_connections").update({ last_error: error }).eq("id", conn.id);
      return json({ error }, 502);
    }

    const now = new Date().toISOString();
    const rows = list.data.stages.map((s, i) => ({
      tenant_id: input.tenant_id,
      external_stage_id: s.id,
      name: s.name,
      group_name: s.group ?? null,
      order_index: s.order_index ?? i,
      supports_parts: s.supports_parts ?? false,
      is_active: s.is_active ?? true,
      speed_unit: s.speed_unit ?? null,
      specifications: (s.specifications ?? []).map((x) => ({
        id: x.id,
        name: x.name.trim(),
        speed_per_hour: x.speed_per_hour ?? null,
        setup_minutes: x.setup_minutes ?? null,
        speed_unit: x.speed_unit ?? s.speed_unit ?? null,
      })),
      synced_at: now,
    }));
    if (rows.length) {
      // Status choices and mapping rules on existing stages are kept.
      const { error } = await admin.from("printfloor_stages")
        .upsert(rows, { onConflict: "tenant_id,external_stage_id" });
      if (error) return json({ error: "Could not save the stage list" }, 500);
    }
    // Stages PrintFloor no longer has are switched off, never deleted, so rules survive.
    const keep = new Set(rows.map((r) => r.external_stage_id));
    const { data: current } = await admin.from("printfloor_stages")
      .select("id, external_stage_id").eq("tenant_id", input.tenant_id).eq("is_active", true);
    const gone = ((current ?? []) as any[]).filter((s) => !keep.has(s.external_stage_id)).map((s) => s.id);
    if (gone.length) await admin.from("printfloor_stages").update({ is_active: false }).in("id", gone);

    await admin.from("printfloor_connections").update({ stages_synced_at: now, last_error: null }).eq("id", conn.id);
    const optionCount = rows.reduce((n, r) => n + r.specifications.length, 0);
    return json({ ok: true, stage_count: rows.length, option_count: optionCount, switched_off: gone.length, ...(await publicView(admin, input.tenant_id)) });
  } catch (e) {
    console.error("[printfloor-settings]", e);
    return json({ error: "Unexpected error" }, 500);
  }
});
