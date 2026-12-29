import {requireCompanyProduction} from "../_shared/company-library-access.ts";
// Production PDF orchestrator (thin proxy).
//
// All real PDF work happens on the pdf-server (VPS) where Ghostscript,
// pikepdf, qpdf, ICC profiles, fonts and ReportLab live. This function
// only:
//   1. Authorises the caller (tenant staff or platform admin)
//   2. Forwards { job_id } to the matching pdf-server endpoint
//   3. Polls the pdf-server job until it completes
//   4. Returns the resulting storage path
//
// The pdf-server itself writes the path back to order_jobs.{column} via
// service-role Supabase access, so this function doesn't need to update
// the DB on success.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const ENDPOINTS: Record<string, string> = {
  assemble: "/v1/operations/assemble-print-ready",
  impose: "/v1/operations/assemble-imposed-sheet",
  ticket: "/v1/operations/render-job-ticket",
};

const COLUMN: Record<string, string> = {
  assemble: "print_ready_pdf_path",
  impose: "imposed_pdf_path",
  ticket: "job_ticket_pdf_path",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const token = authHeader.slice("Bearer ".length).trim();
    const isInternal = token === serviceRoleKey;

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey);

    const body = await req.json();
    const { action, job_id, imposition_template_id, force, component, wait, pdf_job_id } = body ?? {};
    const isStatus = action === "status";
    // `wait: false` → dispatch and return immediately. The caller polls
    // order_jobs for the artefact path instead of holding the request open.
    const waitForResult = wait !== false;
    if (!job_id || (!ENDPOINTS[action] && !isStatus)) return json({ error: "Invalid request" }, 400);
    if (action === "impose" && !imposition_template_id) {
      return json({ error: "imposition_template_id is required for impose action" }, 400);
    }

    const { data: job, error: jobErr } = await admin
      .from("order_jobs")
      .select("id, tenant_id, order_id")
      .eq("id", job_id)
      .single();
    if (jobErr || !job) return json({ error: "Job not found" }, 404);
    if(!isStatus){try{await requireCompanyProduction(admin,job.order_id);}catch(e){return json({error:e instanceof Error?e.message:"Company production is not approved"},403);}}

    if (!isInternal) {
      // User-initiated call (operator clicking a button) — verify staff role.
      const supabase = createClient(
        Deno.env.get("SUPABASE_URL")!,
        serviceRoleKey,
        { global: { headers: { Authorization: authHeader } } }
      );
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      if (userErr || !userData?.user) return json({ error: "Unauthorized" }, 401);
      const userId = userData.user.id;

      // Any active tenant_membership counts — owners/admins/etc work tenant-wide,
      // branch-scoped members only on orders in their own branch. Branch admins
      // can tighten this later via app-level role restrictions if needed.
      const { data: memberships } = await admin
        .from("tenant_memberships")
        .select("role, branch_id")
        .eq("profile_id", userId)
        .eq("tenant_id", job.tenant_id)
        .eq("is_active", true);

      let allowed = false;
      if (memberships?.length) {
        // Load the order's branch for branch-scoped membership matching.
        const { data: order } = await admin
          .from("orders")
          .select("branch_id")
          .eq("id", job.order_id)
          .maybeSingle();
        const orderBranchId = order?.branch_id ?? null;

        allowed = memberships.some((m: any) =>
          m.branch_id == null ? true : m.branch_id === orderBranchId
        );
      }

      if (!allowed) {
        const { data: roles } = await admin
          .from("user_roles")
          .select("role")
          .eq("user_id", userId);
        const isPlatformAdmin = (roles ?? []).some((r: any) => r.role === "platform_admin");
        if (!isPlatformAdmin) return json({ error: "Forbidden" }, 403);
      }
    }


    // Use the same Cloud Run base URL as the pdf-api proxy (single source of truth).
    const apiUrl = requireCloudRunApiBase();
    const apiKey = Deno.env.get("VPS_PDF_API_KEY");
    if (!apiUrl) return json({ error: "PDF API not configured (DOCUMENT_CENTRE_API_URL missing)" }, 500);

    // Status check for a job dispatched with `wait: false`. Returns only the
    // state (never storage paths) — the caller re-reads order_jobs itself.
    if (isStatus) {
      if (typeof pdf_job_id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(pdf_job_id)) {
        return json({ error: "pdf_job_id is required" }, 400);
      }
      const statusRes = await fetch(`${apiUrl}/v1/jobs/${pdf_job_id}`, {
        headers: apiKey ? { "x-api-key": apiKey } : {},
      });
      if (!statusRes.ok) return json({ status: "unknown" });
      const sd = await statusRes.json();
      return json({
        status: sd.status ?? "unknown",
        error: sd.status === "failed" ? (sd.error ?? "Unknown failure") : null,
        reused_cache: !!sd.result?.reused_cache,
      });
    }

    // Persist the chosen template on the job so the worker can read it.
    // For per-component imposition the pdf-server route persists the choice
    // into imposition_templates_by_component, so only write the job-level
    // column for whole-job (single component) runs.
    if (action === "impose" && imposition_template_id && !component) {
      await admin
        .from("order_jobs")
        .update({ imposition_template_id })
        .eq("id", job_id);
    }

    const upstreamHeaders: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) upstreamHeaders["x-api-key"] = apiKey;

    const dispatchRes = await fetch(`${apiUrl}${ENDPOINTS[action]}`, {
      method: "POST",
      headers: upstreamHeaders,
      body: JSON.stringify({
        job_id,
        imposition_template_id: imposition_template_id ?? null,
        component: component ?? null,
        force: !!force,
      }),
    });
    if (!dispatchRes.ok) {
      const txt = await dispatchRes.text();
      return json({ error: `pdf-server dispatch failed: ${dispatchRes.status} ${txt}` }, 502);
    }
    const { job_id: pdfJobId } = await dispatchRes.json();
    if (!pdfJobId) return json({ error: "pdf-server returned no job id" }, 502);

    if (!waitForResult) {
      return json({ ok: true, queued: true, pdf_job_id: pdfJobId, action });
    }

    // Poll up to 90s
    let storagePath: string | null = null;
    let lastError: string | null = null;
    let reusedCache = false;
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const statusRes = await fetch(`${apiUrl}/v1/jobs/${pdfJobId}`, {
        headers: apiKey ? { "x-api-key": apiKey } : {},
      });
      if (!statusRes.ok) continue;
      const statusData = await statusRes.json();
      if (statusData.status === "completed") {
        storagePath = statusData.result?.storage_path ?? null;
        reusedCache = !!statusData.result?.reused_cache;
        break;
      }
      if (statusData.status === "failed") {
        lastError = statusData.error ?? "Unknown failure";
        break;
      }
    }

    if (!storagePath) {
      return json({ error: lastError ?? "Operation timed out" }, lastError ? 502 : 504);
    }

    // Defensive: ensure the column is updated even if the worker raced us.
    // Per-component imposition writes into imposed_components (handled by the
    // worker), so don't clobber the job-level column here.
    if (!component) {
      await admin
        .from("order_jobs")
        .update({ [COLUMN[action]]: storagePath })
        .eq("id", job_id);
    }

    return json({
      ok: true,
      path: storagePath,
      action,
      component: component ?? null,
      reused_cache: reusedCache,
    });

  } catch (e) {
    console.error("[production-pdf] error", e);
    return json({ error: (e as Error).message ?? "Internal error" }, 500);
  }
});

function requireCloudRunApiBase(): string {
  const raw = (Deno.env.get("DOCUMENT_CENTRE_API_URL") ?? "").replace(/\/+$/, "");
  if (!raw) return "";
  const host = new URL(raw).hostname;
  if (host === "api.document-centre.com" || host.endsWith(".run.app")) return raw;
  throw new Error(`DOCUMENT_CENTRE_API_URL must point to Cloud Run, got ${host}`);
}
