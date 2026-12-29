import {requireCompanyProduction} from "../_shared/company-library-access.ts";
// Sends one job to the print shop's PrintFloor.
//
// Two callers:
//  1. The database, when a job becomes approved for production (internal
//     token header + { dispatch_id }).
//  2. Authorised shop staff: { action: "preview" | "send", job_id, force? }.
import { z } from "https://esm.sh/zod@3.23.8";
import {
  addTimeline,
  adminClient,
  bridgeCors,
  buildOrderPayload,
  callFloor,
  JOB_COLUMNS,
  json,
  loadMapping,
  readConnectionSecret,
  requireUser,
  safeEqual,
  planForJobRow,
  type Admin,
} from "../_shared/printfloor.ts";
import { canAccessPrintFloorJob } from "../_shared/printfloor-access.ts";

const InternalSchema = z.object({ dispatch_id: z.string().uuid() });
const UserSchema = z.object({
  action: z.enum(["preview", "send"]),
  job_id: z.string().uuid(),
  force: z.boolean().optional(),
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sendDispatch(admin: Admin, dispatchId: string, claimFrom: string[]) {
  // Claim the row so two callers can never send the same job at once.
  const { data: claimed } = await admin
    .from("printfloor_dispatches")
    .update({ status: "sending", last_error: null })
    .eq("id", dispatchId)
    .in("status", claimFrom)
    .select("id, job_id, tenant_id, attempts")
    .maybeSingle();
  if (!claimed) return { status: "not_claimed" as const };
  const dispatch: any = claimed;

  const finish = async (patch: Record<string, unknown>) => {
    await admin.from("printfloor_dispatches")
      .update({ attempts: Number(dispatch.attempts ?? 0) + 1, ...patch })
      .eq("id", dispatch.id);
  };

  const { data: job } = await admin.from("order_jobs").select(JOB_COLUMNS).eq("id", dispatch.job_id).maybeSingle();
  if (!job) {
    await finish({ status: "failed", last_error: "Job no longer exists" });
    return { status: "failed" as const, error: "Job no longer exists" };
  }

  try{await requireCompanyProduction(admin,job.order_id);}catch(e){const error=e instanceof Error?e.message:"Company production is not approved";await finish({status:"failed",last_error:error});return {status:"failed" as const,error};}
  const { data: conn } = await admin.from("printfloor_connections")
    .select("id, endpoint_url, secret_id, is_enabled")
    .eq("tenant_id", dispatch.tenant_id).maybeSingle();
  const secret = await readConnectionSecret(admin, (conn as any)?.secret_id ?? null);
  if (!conn || !(conn as any).is_enabled || !(conn as any).endpoint_url || !secret) {
    const error = "PrintFloor is not switched on for this print shop";
    await finish({ status: "failed", last_error: error });
    return { status: "failed" as const, error };
  }

  const plan = planForJobRow(job, await loadMapping(admin, dispatch.tenant_id));
  if (plan.mode === "none") {
    const error = "No factory stages or factory product code are set up for this product yet";
    await finish({ status: "skipped", last_error: error, stages: [] });
    await addTimeline(admin, job, `Not sent to PrintFloor — ${error.toLowerCase()}.`);
    return { status: "skipped" as const, error };
  }
  let stages: any[] = plan.stages;

  const payload = await buildOrderPayload(admin, conn as any, job, plan.stages, plan.sku);

  let result = await callFloor(conn as any, secret, payload);
  // Brief retries for a factory that is momentarily unreachable or erroring.
  for (const wait of [1500, 4000]) {
    if (result.ok || (result.status !== 0 && result.status < 500)) break;
    await sleep(wait);
    result = await callFloor(conn as any, secret, payload);
  }

  const summary = {
    job_number: (job as any).job_number,
    files_ready: payload.files_ready,
    file_count: payload.files.length,
    stage_count: stages.length,
    mode: plan.mode,
    sku: plan.sku,
  };

  if (!result.ok || result.data?.ok === false) {
    const error = result.error ?? String(result.data?.error ?? "PrintFloor rejected the job");
    await finish({ status: "failed", last_error: error, stages, warnings: [], request_summary: summary });
    await addTimeline(admin, job, `Could not send to PrintFloor — ${error}.`, { error });
    return { status: "failed" as const, error };
  }

  // What the factory says it will run: its preset's stages, the option it
  // settled on for each stage, and any step it added itself (such as trimming).
  if (Array.isArray(result.data?.stages) && (result.data.stages.length || plan.mode === "preset")) {
    stages = (result.data.stages as any[]).slice(0, 200).map((st, i) => {
      const name = String(st?.name ?? st?.stage_name ?? "Stage").slice(0, 200);
      const part = st?.part === "cover" || st?.part === "text" ? st.part : "whole";
      const sent = plan.stages.find((p) => p.stage_name === name && p.part === part);
      return {
        sequence: i + 1,
        stage_id: sent?.stage_id ?? null,
        stage_name: name,
        group: sent?.group ?? null,
        part,
        quantity: Number(st?.quantity ?? sent?.quantity ?? 0) || 0,
        specification_name: st?.specification ? String(st.specification).slice(0, 200) : null,
        added_by_factory: st?.added_by_factory === true,
      };
    });
  }
  const warnings = (Array.isArray(result.data?.warnings) ? (result.data.warnings as unknown[]) : [])
    .filter((w): w is string => typeof w === "string" && !!w.trim())
    .slice(0, 50)
    .map((w) => w.trim().slice(0, 500));
  const presetName = result.data?.preset ? String(result.data.preset).slice(0, 200) : null;

  const floorJobId = result.data?.floor_job_id ? String(result.data.floor_job_id) : null;
  const floorRef = result.data?.reference ? String(result.data.reference) : null;
  await finish({
    status: "sent",
    last_error: null,
    stages,
    warnings,
    request_summary: { ...summary, stage_count: stages.length },
    floor_job_id: floorJobId,
    floor_reference: floorRef,
    floor_status: "received",
    sent_at: new Date().toISOString(),
  });
  await addTimeline(
    admin,
    job,
    `Sent to PrintFloor${floorRef ? ` as ${floorRef}` : ""}${plan.mode === "preset" ? ` using factory product ${presetName ?? plan.sku}` : ""} with ${stages.length} stage${stages.length === 1 ? "" : "s"}.${warnings.length ? ` The factory raised ${warnings.length} note${warnings.length === 1 ? "" : "s"} to check.` : ""}`,
    { floor_job_id: floorJobId, floor_reference: floorRef, stages, warnings },
  );
  return { status: "sent" as const, floor_job_id: floorJobId, reference: floorRef, stages, warnings };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: bridgeCors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const admin = adminClient();
    const body = await req.json().catch(() => null);

    // 1. Database trigger.
    const internalToken = req.headers.get("x-internal-token");
    if (internalToken) {
      const { data: expected } = await admin.rpc("printfloor_internal_token");
      if (!expected || !safeEqual(String(expected), internalToken)) return json({ error: "Unauthorized" }, 401);
      const parsed = InternalSchema.safeParse(body);
      if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
      return json(await sendDispatch(admin, parsed.data.dispatch_id, ["pending"]));
    }

    // 2. Signed-in staff, scoped to the order or assigned production branch.
    const parsed = UserSchema.safeParse(body);
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    const { action, job_id, force } = parsed.data;

    // Sign-in is checked before anything about the job is revealed.
    const auth = await requireUser(req);
    if (auth instanceof Response) return auth;
    if (!(await canAccessPrintFloorJob(auth.client, job_id))) {
      return json({ error: "Job not found" }, 404);
    }
    const { data: job } = await admin.from("order_jobs").select(JOB_COLUMNS).eq("id", job_id).maybeSingle();
    if (!job) {
      return json({ error: "Job not found" }, 404);
    }

    if (action === "preview") {
      return json(planForJobRow(job, await loadMapping(admin, (job as any).tenant_id)));
    }

    const { data: existing } = await admin.from("printfloor_dispatches")
      .select("id, status").eq("job_id", job_id).maybeSingle();
    if ((existing as any)?.status === "sent" && !force) {
      return json({ error: "This job was already sent to PrintFloor" }, 409);
    }
    if ((existing as any)?.status === "sending") {
      return json({ error: "This job is being sent right now" }, 409);
    }

    let dispatchId = (existing as any)?.id as string | undefined;
    if (!dispatchId) {
      const { data: created, error } = await admin.from("printfloor_dispatches")
        .insert({
          tenant_id: (job as any).tenant_id,
          order_id: (job as any).order_id,
          job_id,
          status: "pending",
          requested_by: auth.userId,
        })
        .select("id").single();
      if (error || !created) return json({ error: "Could not queue this job" }, 500);
      dispatchId = (created as any).id;
    } else {
      await admin.from("printfloor_dispatches").update({ requested_by: auth.userId }).eq("id", dispatchId);
    }

    const result = await sendDispatch(admin, dispatchId!, ["pending", "failed", "skipped", "sent"]);
    return json(result, result.status === "sent" ? 200 : result.status === "not_claimed" ? 409 : 422);
  } catch (e) {
    console.error("[printfloor-dispatch]", e);
    return json({ error: "Unexpected error" }, 500);
  }
});
