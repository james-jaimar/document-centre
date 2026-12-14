// Receives signed calls from a print shop's PrintFloor: stage and job
// progress, and requests for fresh production file links.
import { z } from "https://esm.sh/zod@3.23.8";
import { foldProgress, nextJobStatus, type FloorEvent } from "../_shared/printfloor-rules.ts";
import {
  addTimeline,
  adminClient,
  bridgeCors,
  HEADER_CONNECTION,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  JOB_COLUMNS,
  jobFiles,
  json,
  readConnectionSecret,
  verifySignature,
} from "../_shared/printfloor.ts";

const Schema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ping") }),
  z.object({ type: z.literal("files"), source_job_id: z.string().uuid() }),
  z.object({
    type: z.literal("stage_event"),
    event_id: z.string().min(1).max(200),
    source_job_id: z.string().uuid(),
    stage_id: z.string().min(1).max(100),
    stage_name: z.string().max(200).optional(),
    part: z.enum(["whole", "cover", "text"]).optional(),
    status: z.enum(["started", "completed", "held", "resumed", "skipped"]),
    occurred_at: z.string().datetime({ offset: true }).optional(),
    note: z.string().max(1000).optional(),
  }),
  z.object({
    type: z.literal("job_event"),
    event_id: z.string().min(1).max(200),
    source_job_id: z.string().uuid(),
    status: z.enum(["completed", "on_hold", "released", "cancelled", "shipped"]),
    occurred_at: z.string().datetime({ offset: true }).optional(),
    note: z.string().max(1000).optional(),
    tracking: z.object({
      carrier: z.string().max(100).optional(),
      number: z.string().max(100).optional(),
    }).optional(),
  }),
]);

const STAGE_WORDS: Record<string, string> = {
  started: "started",
  completed: "completed",
  held: "put on hold",
  resumed: "resumed",
  skipped: "skipped",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: bridgeCors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const raw = await req.text();
    const connectionId = req.headers.get(HEADER_CONNECTION) ?? "";
    if (!z.string().uuid().safeParse(connectionId).success) return json({ error: "Unauthorized" }, 401);

    const admin = adminClient();
    const { data: conn } = await admin.from("printfloor_connections")
      .select("id, tenant_id, secret_id, is_enabled").eq("id", connectionId).maybeSingle();
    const secret = await readConnectionSecret(admin, (conn as any)?.secret_id ?? null);
    const valid = !!secret && await verifySignature(
      secret,
      req.headers.get(HEADER_TIMESTAMP),
      req.headers.get(HEADER_SIGNATURE),
      raw,
    );
    if (!conn || !valid) return json({ error: "Unauthorized" }, 401);
    const tenantId = (conn as any).tenant_id as string;

    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch { /* handled by validation */ }
    const parsed = Schema.safeParse(body);
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    const input = parsed.data;

    if (input.type === "ping") return json({ ok: true });
    if (!(conn as any).is_enabled) return json({ error: "This link is switched off" }, 409);

    // Every job-level call is scoped to the calling print shop.
    const { data: job } = await admin.from("order_jobs").select(JOB_COLUMNS)
      .eq("id", input.source_job_id).eq("tenant_id", tenantId).maybeSingle();
    if (!job) return json({ error: "Job not found" }, 404);
    const { data: dispatch } = await admin.from("printfloor_dispatches")
      .select("id").eq("job_id", (job as any).id).eq("tenant_id", tenantId).maybeSingle();
    if (!dispatch) return json({ error: "Job was never sent to PrintFloor" }, 404);

    if (input.type === "files") return json({ ok: true, ...(await jobFiles(job)) });

    const occurredAt = input.occurred_at ?? new Date().toISOString();
    const { error: insertError } = await admin.from("printfloor_events").insert({
      tenant_id: tenantId,
      dispatch_id: (dispatch as any).id,
      event_id: input.event_id,
      event_type: input.type,
      payload: { ...input, occurred_at: occurredAt },
    });
    if (insertError) {
      // Same update delivered twice: acknowledge without repeating its effects.
      if ((insertError as any).code === "23505") return json({ ok: true, duplicate: true });
      return json({ error: "Could not record the update" }, 500);
    }

    // Progress is rebuilt from every update received, so order of arrival never matters.
    const { data: events } = await admin.from("printfloor_events")
      .select("event_type, payload").eq("dispatch_id", (dispatch as any).id);
    const folded = foldProgress(((events ?? []) as any[]).map((e): FloorEvent => ({
      type: e.event_type,
      stage_id: e.payload?.stage_id ?? null,
      stage_name: e.payload?.stage_name ?? null,
      part: e.payload?.part ?? null,
      status: e.payload?.status,
      at: e.payload?.occurred_at ?? "",
    })));

    let targetStatus: string | null = null;
    let floorStatus: string;
    let description: string;

    if (input.type === "stage_event") {
      const { data: stage } = await admin.from("printfloor_stages")
        .select("name, on_start_status, on_complete_status")
        .eq("tenant_id", tenantId).eq("external_stage_id", input.stage_id).maybeSingle();
      const stageName = input.stage_name ?? (stage as any)?.name ?? "A stage";
      const partLabel = input.part && input.part !== "whole" ? ` (${input.part})` : "";
      if (input.status === "started") targetStatus = (stage as any)?.on_start_status ?? null;
      if (input.status === "completed") targetStatus = (stage as any)?.on_complete_status ?? null;
      floorStatus = `${stageName}${partLabel} ${STAGE_WORDS[input.status]}`;
      description = `PrintFloor: ${floorStatus}${input.note ? ` — ${input.note}` : ""}.`;
    } else {
      if (input.status === "completed") targetStatus = "ready";
      const words: Record<string, string> = {
        completed: "Production complete",
        on_hold: "Job put on hold",
        released: "Job released from hold",
        cancelled: "Job cancelled on the factory floor",
        shipped: "Shipped",
      };
      floorStatus = words[input.status];
      const tracking = input.tracking?.number
        ? ` — ${input.tracking.carrier ? `${input.tracking.carrier} ` : ""}${input.tracking.number}`
        : "";
      description = `PrintFloor: ${floorStatus}${tracking}${input.note ? ` — ${input.note}` : ""}.`;
    }

    await admin.from("printfloor_dispatches")
      .update({ floor_progress: folded, floor_status: floorStatus })
      .eq("id", (dispatch as any).id);

    // Forward only, in production only, never past "ready" — dispatch stays with staff.
    const newStatus = nextJobStatus((job as any).job_status, targetStatus);
    if (newStatus) {
      const { data: moved } = await admin.from("order_jobs")
        .update({ job_status: newStatus, ...(newStatus === "ready" ? { ready_at: new Date().toISOString() } : {}) })
        .eq("id", (job as any).id).eq("job_status", (job as any).job_status)
        .select("id").maybeSingle();
      if (moved) {
        await admin.from("status_history").insert({
          app_id: (job as any).app_id,
          tenant_id: tenantId,
          order_id: (job as any).order_id,
          job_id: (job as any).id,
          entity_type: "job",
          from_status: (job as any).job_status,
          to_status: newStatus,
          reason: floorStatus,
          changed_by: null,
        });
      }
    }

    await addTimeline(admin, job, description, {
      event_id: input.event_id,
      type: input.type,
      status: input.status,
      job_status: newStatus,
      ...(input.type === "job_event" && input.tracking ? { tracking: input.tracking } : {}),
    });

    return json({ ok: true, job_status: newStatus ?? (job as any).job_status });
  } catch (e) {
    console.error("[printfloor-inbound]", e);
    return json({ error: "Unexpected error" }, 500);
  }
});
