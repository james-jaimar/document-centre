// Shared plumbing for the PrintFloor bridge: clients, request signing,
// access checks, secure key storage and the order payload.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import {
  floorJobShape,
  floorOptionDetails,
  jobFactsFromJob,
  planForJob,
  type FloorPlan,
  type FloorProductLink,
  type FloorRule,
  type FloorStage,
  type ResolvedStage,
} from "./printfloor-rules.ts";

export const BRIDGE_VERSION = 1;
export const HEADER_CONNECTION = "x-bridge-connection";
export const HEADER_TIMESTAMP = "x-bridge-timestamp";
export const HEADER_SIGNATURE = "x-bridge-signature";
const MAX_CLOCK_SKEW_SECONDS = 300;

export const bridgeCors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-internal-token, x-bridge-connection, x-bridge-timestamp, x-bridge-signature",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...bridgeCors, "Content-Type": "application/json" },
  });

export type Admin = SupabaseClient<any>;

export function adminClient(): Admin {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
}

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** HMAC-SHA256 of "<timestamp>.<raw body>", hex encoded. */
export async function signBody(secret: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`)));
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifySignature(
  secret: string,
  timestamp: string | null,
  signature: string | null,
  body: string,
): Promise<boolean> {
  if (!timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Date.now() / 1000 - ts) > MAX_CLOCK_SKEW_SECONDS) return false;
  return safeEqual(await signBody(secret, timestamp, body), signature.toLowerCase());
}

export async function readConnectionSecret(admin: Admin, secretId: string | null): Promise<string | null> {
  if (!secretId) return null;
  const { data, error } = await admin.rpc("read_payment_secret", { p_secret_id: secretId });
  if (error || !data) return null;
  try {
    return JSON.parse(data as string)?.secret ?? null;
  } catch {
    return null;
  }
}

/** Signs and sends one request to the print shop's PrintFloor. Never throws. */
export async function callFloor(
  conn: { id: string; endpoint_url: string },
  secret: string,
  body: Record<string, unknown>,
  timeoutMs = 20000,
): Promise<{ ok: boolean; status: number; data: any; error: string | null }> {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(conn.endpoint_url, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        [HEADER_CONNECTION]: conn.id,
        [HEADER_TIMESTAMP]: timestamp,
        [HEADER_SIGNATURE]: await signBody(secret, timestamp, raw),
      },
      body: raw,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch { /* not JSON */ }
    if (!res.ok) {
      return { ok: false, status: res.status, data, error: data?.error ? String(data.error) : `PrintFloor answered ${res.status}` };
    }
    return { ok: true, status: res.status, data, error: null };
  } catch (e) {
    const aborted = (e as Error)?.name === "AbortError";
    return { ok: false, status: 0, data: null, error: aborted ? "PrintFloor did not answer in time" : "PrintFloor could not be reached" };
  } finally {
    clearTimeout(timer);
  }
}

/** The signed-in caller, or a 401 response. */
export async function requireUser(req: Request): Promise<{ userId: string; client: Admin } | Response> {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user }, error } = await userClient.auth.getUser();
  if (error || !user) return json({ error: "Unauthorized" }, 401);
  return { userId: user.id, client: userClient };
}

export async function isPlatformAdmin(admin: Admin, userId: string): Promise<boolean> {
  const { data } = await admin.from("user_roles")
    .select("role").eq("user_id", userId).eq("role", "platform_admin").maybeSingle();
  return !!data;
}

/** Owner/admin of the print shop, or a platform admin. */
export async function isTenantAdmin(admin: Admin, userId: string, tenantId: string): Promise<boolean> {
  if (await isPlatformAdmin(admin, userId)) return true;
  const { data: membership } = await admin.from("tenant_memberships")
    .select("id").eq("profile_id", userId).eq("tenant_id", tenantId).eq("is_active", true)
    .in("role", ["owner", "admin"]).limit(1).maybeSingle();
  return !!membership;
}

async function signedFileUrl(path: string): Promise<{ url: string; expires_in: number | null } | null> {
  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
  const AWS_S3_API_KEY = Deno.env.get("AWS_S3_API_KEY");
  if (!LOVABLE_API_KEY || !AWS_S3_API_KEY) return null;
  try {
    const res = await fetch(
      "https://connector-gateway.lovable.dev/api/v1/sign_storage_url?provider=aws_s3&mode=read",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${LOVABLE_API_KEY}`,
          "X-Connection-Api-Key": AWS_S3_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ object_path: path }),
      },
    );
    if (!res.ok) {
      console.error("[printfloor] file link failed", res.status);
      return null;
    }
    const data = await res.json();
    return data?.url ? { url: data.url, expires_in: data.expires_in ?? null } : null;
  } catch (e) {
    console.error("[printfloor] file link threw", e);
    return null;
  }
}

const partFor = (component: unknown) => {
  const c = String(component ?? "").toLowerCase();
  if (c.includes("cover")) return "cover";
  if (c.includes("body") || c.includes("text")) return "text";
  return "whole";
};

export const JOB_COLUMNS =
  "id, order_id, app_id, tenant_id, branch_id, job_number, job_name, product_name, product_category, job_status, " +
  "urgency, quantity, unit_label, product_snapshot, production_specs, configuration, print_ready_pdf_path, " +
  "print_ready_pdf_paths, imposed_pdf_path, imposed_components, job_ticket_pdf_path";

/** Fresh, short-lived download links for every production file the job has right now. */
export async function jobFiles(job: any) {
  const wanted: { kind: string; part: string; path: string; n_up?: number | null }[] = [];
  const printReady: string[] = Array.isArray(job.print_ready_pdf_paths) && job.print_ready_pdf_paths.length
    ? job.print_ready_pdf_paths
    : job.print_ready_pdf_path ? [job.print_ready_pdf_path] : [];
  for (const path of printReady) wanted.push({ kind: "print_ready", part: "whole", path });

  const components: any[] = Array.isArray(job.imposed_components) ? job.imposed_components : [];
  if (components.length) {
    for (const c of components) {
      if (c?.storage_path) wanted.push({ kind: "imposed", part: partFor(c.component), path: c.storage_path, n_up: c.n_up ?? null });
    }
  } else if (job.imposed_pdf_path) {
    wanted.push({ kind: "imposed", part: "whole", path: job.imposed_pdf_path });
  }
  if (job.job_ticket_pdf_path) wanted.push({ kind: "job_ticket", part: "whole", path: job.job_ticket_pdf_path });

  const files = [];
  for (const w of wanted) {
    const signed = await signedFileUrl(w.path);
    if (!signed) continue;
    files.push({
      kind: w.kind,
      part: w.part,
      file_name: w.path.split("/").pop() ?? "file.pdf",
      n_up: w.n_up ?? null,
      url: signed.url,
      expires_in_seconds: signed.expires_in,
    });
  }
  return { files, files_ready: printReady.length > 0 };
}

export async function loadMapping(admin: Admin, tenantId: string) {
  const [{ data: stages }, { data: rules }, { data: links }] = await Promise.all([
    admin.from("printfloor_stages").select("*").eq("tenant_id", tenantId),
    admin.from("printfloor_stage_rules").select("*").eq("tenant_id", tenantId).eq("is_active", true)
      .order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
    admin.from("printfloor_product_links").select("product_family_id, floor_code, use_floor_workflow").eq("tenant_id", tenantId),
  ]);
  return {
    stages: (stages ?? []) as unknown as FloorStage[],
    rules: (rules ?? []) as unknown as FloorRule[],
    links: (links ?? []) as unknown as FloorProductLink[],
  };
}

export function planForJobRow(
  job: any,
  mapping: { stages: FloorStage[]; rules: FloorRule[]; links: FloorProductLink[] },
): FloorPlan {
  return planForJob(jobFactsFromJob(job), mapping.rules, mapping.stages, mapping.links);
}

/** The full order hand-off sent to PrintFloor. */
export async function buildOrderPayload(
  admin: Admin,
  conn: { id: string },
  job: any,
  stages: ResolvedStage[],
  sku: string | null = null,
) {
  const [{ data: order }, { data: addresses }, { data: consignments }, { data: tenant }] = await Promise.all([
    admin.from("orders").select(
      "id, order_number, customer_name, company_name, customer_email, date_required, turnaround_time_text, " +
        "fulfillment_type, notes_customer, notes_internal, po_number, submitted_at",
    ).eq("id", job.order_id).maybeSingle(),
    admin.from("order_addresses").select("*").eq("order_id", job.order_id),
    admin.from("order_consignments").select(
      "sequence_no, reference, contact_name, company_name, phone, line1, line2, suburb, city, province, postal_code, country, instructions, allocations, method_label",
    ).eq("order_id", job.order_id).order("sequence_no", { ascending: true }),
    admin.from("tenants").select("id, name").eq("id", job.tenant_id).maybeSingle(),
  ]);

  const o: any = order ?? {};
  const delivery = ((addresses ?? []) as any[]).find((a) => a.address_type === "delivery") ?? null;
  const snapshot = job.product_snapshot ?? {};
  const specs = job.production_specs ?? {};
  const firstDoc = Array.isArray(specs.documents) ? specs.documents[0] : null;
  const shape = floorJobShape(job);
  const { files, files_ready } = await jobFiles(job);
  const functionsBase = `${Deno.env.get("SUPABASE_URL")}/functions/v1`;

  return {
    type: "order",
    version: BRIDGE_VERSION,
    connection_id: conn.id,
    sent_at: new Date().toISOString(),
    source: {
      system: "printshopsoftware",
      tenant_id: job.tenant_id,
      tenant_name: (tenant as any)?.name ?? null,
      order_id: job.order_id,
      order_number: o.order_number ?? null,
      job_id: job.id,
      job_number: job.job_number,
    },
    customer: {
      name: o.customer_name ?? null,
      company: o.company_name ?? null,
      email: o.customer_email ?? null,
      po_number: o.po_number ?? null,
    },
    job: {
      name: job.job_name ?? job.product_name,
      product_name: job.product_name,
      product_slug: snapshot.product_family?.slug ?? job.product_category ?? null,
      sku,
      quantity: Number(job.quantity ?? 0),
      unit_label: job.unit_label ?? null,
      urgency: job.urgency ?? "normal",
      due_date: o.date_required ?? null,
      turnaround: o.turnaround_time_text ?? null,
      ordered_at: o.submitted_at ?? null,
      notes: o.notes_customer ?? null,
      internal_notes: o.notes_internal ?? null,
      page_count: shape.page_count,
      page_width_mm: firstDoc?.page_width_mm ?? null,
      page_height_mm: firstDoc?.page_height_mm ?? null,
      print_colour: specs.print_colour ?? null,
      print_sides: specs.print_sides ?? null,
      n_up: shape.n_up,
      sections: shape.sections,
      options: (Array.isArray(snapshot.selected_options) ? snapshot.selected_options : []).map((op: any) => ({
        name: op?.name ?? null,
        value: op?.label ?? null,
        code: op?.slug ?? null,
        group: op?.group ?? null,
        details: floorOptionDetails(op ?? {}),
      })),
    },
    delivery: {
      method: o.fulfillment_type ?? null,
      address: delivery
        ? {
          contact_name: delivery.contact_name,
          company_name: delivery.company_name,
          phone: delivery.phone,
          line1: delivery.line1,
          line2: delivery.line2,
          suburb: delivery.suburb,
          city: delivery.city,
          province: delivery.province,
          postal_code: delivery.postal_code,
          country: delivery.country,
          instructions: delivery.instructions,
        }
        : null,
      consignments: consignments ?? [],
    },
    files_ready,
    files,
    // The factory's own stage option is named only when a rule chose one.
    stages: stages.map((s) => ({
      sequence: s.sequence,
      stage_id: s.stage_id,
      stage_name: s.stage_name,
      group: s.group,
      part: s.part,
      quantity: s.quantity,
      ...(s.specification_id ? { specification_id: s.specification_id } : {}),
    })),
    callbacks: {
      url: `${functionsBase}/printfloor-inbound`,
    },
  };
}

export async function addTimeline(admin: Admin, job: any, description: string, metadata: Record<string, unknown> = {}) {
  await admin.from("timeline_events").insert({
    app_id: job.app_id,
    tenant_id: job.tenant_id,
    branch_id: job.branch_id ?? null,
    order_id: job.order_id,
    job_id: job.id,
    event_type: "printfloor",
    visibility: "admin",
    actor_type: "integration",
    actor_name: "PrintFloor",
    description,
    metadata,
  });
}
