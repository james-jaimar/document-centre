import {verifyCopySignature} from "../_shared/company-copy-signature.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { deleteS3Objects } from "../_shared/s3Delete.ts";

const GATEWAY_URL = "https://connector-gateway.lovable.dev";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ── Resilience plumbing ──────────────────────────────────────────────
//
// The connector gateway and S3 itself can both have transient hiccups
// (worker recycles, throttling, momentary 5xx). Wrap every outbound fetch
// in this helper so a single blip doesn't propagate as a hard error to the
// browser. Customers should never see "S3" or status codes in error text.

const DEFAULT_MAX_RETRIES = 6;

function backoffDelay(attempt: number): number {
  const base = Math.min(500 * 2 ** attempt, 5000);
  const jitter = Math.floor(Math.random() * 200);
  return base + jitter;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

interface RetryFetchOpts {
  /** Outbound label for log lines. */
  label: string;
  /** Override max attempts on top of the initial. Defaults to 4. */
  maxRetries?: number;
}

/**
 * fetch() with exponential-backoff retries on transient HTTP failures and
 * network errors. The caller still inspects res.ok for permanent 4xx and
 * decides what to surface.
 */
async function resilientFetch(
  url: string,
  init: RequestInit,
  opts: RetryFetchOpts,
): Promise<Response> {
  const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (networkErr) {
      lastError = networkErr;
      if (attempt < maxRetries) {
        const delay = backoffDelay(attempt);
        console.warn(
          `[s3-storage] ${opts.label} network error, retrying in ${delay}ms (attempt ${attempt + 1}/${maxRetries}):`,
          networkErr instanceof Error ? networkErr.message : networkErr,
        );
        await sleep(delay);
        continue;
      }
      throw networkErr;
    }

    if (res.ok) return res;

    if (isTransientStatus(res.status) && attempt < maxRetries) {
      const delay = backoffDelay(attempt);
      console.warn(
        `[s3-storage] ${opts.label} transient ${res.status}, retrying in ${delay}ms (attempt ${attempt + 1}/${maxRetries})`,
      );
      // Drain body so the connection can be reused.
      try {
        await res.text();
      } catch (_) { /* noop */ }
      await sleep(delay);
      continue;
    }

    return res;
  }

  // Loop exhausted on a network-error path.
  throw lastError ?? new Error(`${opts.label} failed`);
}

/** Sanitise upstream error text so the user never sees raw S3/gateway wording. */
function friendlyError(action: string, ref: string): string {
  return `Storage is temporarily unavailable while ${action}. Please retry shortly. (ref: ${ref})`;
}

/** Short opaque ref id (8 chars) included in log lines and error responses. */
function newRefId(): string {
  return Math.random().toString(36).slice(2, 10);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const ref = newRefId();

  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
  if (!LOVABLE_API_KEY) return json({ error: "LOVABLE_API_KEY not configured" }, 500);

  const AWS_S3_API_KEY = Deno.env.get("AWS_S3_API_KEY");
  if (!AWS_S3_API_KEY) return json({ error: "AWS_S3_API_KEY not configured" }, 500);

  // Auth
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return json({ error: "Unauthorized" }, 401);
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );

  const { data: claimsData, error: claimsErr } = await supabase.auth.getUser();
  if (claimsErr || !claimsData?.user) {
    return json({ error: "Unauthorized" }, 401);
  }

  const gatewayHeaders = {
    Authorization: `Bearer ${LOVABLE_API_KEY}`,
    "X-Connection-Api-Key": AWS_S3_API_KEY,
    "Content-Type": "application/json",
  };

  try {
    const body = await req.json();
    const { action } = body;
    console.log(`[s3-storage] (ref: ${ref}) action=${action}`);
    const internalCopy = await verifyCopySignature(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",claimsData.user.id,body,req.headers.get("X-Company-Copy-Time"),req.headers.get("X-Company-Copy-Signature"));
    const admin = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const check = async (path:unknown,write:boolean) => {
      if(typeof path!=="string")throw new Error("Invalid file path");
      const shelf=path.match(/^tenants\/([^/]+)\/bookshelf\/([^/]+)\//);
      const order=path.match(/^tenants\/([^/]+)\/company-orders\/([^/]+)\//);
      const item=path.match(/^order-items\/([^/]+)\//);
      if((shelf||order||item)&&path.includes(".."))throw new Error("Invalid file path");
      if(write&&internalCopy)return;
      if(shelf){
        const {data:b}=await supabase.from("bookshelf_items").select("id").eq("id",shelf[2]).eq("tenant_id",shelf[1]).maybeSingle();
        if(!b)throw new Error("This bookshelf file is not available to your account");
        if(write&&!/^tenants\/[^/]+\/bookshelf\/[^/]+\/cover-thumb-[^/]+\.jpg$/.test(path))throw new Error("Bookshelf print files cannot be changed directly");
      }
      if(order){
        const {data:o}=await supabase.from("orders").select("id").eq("id",order[2]).eq("tenant_id",order[1]).maybeSingle();
        if(!o||write)throw new Error("Frozen company order files cannot be changed or accessed by this account");
      }
      if(item){
        const {data:locked,error}=await admin.from("company_library_copies").select("profile_id,frozen_snapshot").eq("item_id",item[1]).maybeSingle();
        if(error)throw new Error("Could not check company file access");
        if(locked&&(write||locked.profile_id!==claimsData.user.id))throw new Error("Company book files are protected");
      }
    };
    try {
      if(action==="copy"){await check(body.source_path,false);await check(body.dest_path,true);}
      else if(["sign-upload","download"].includes(action))await check(body.object_path,action==="sign-upload");
      else if(["sign-download","stat","delete"].includes(action))for(const path of body.object_paths??[])await check(path,action==="delete");
    }catch(error){return json({error:error instanceof Error?error.message:"File access denied"},403);}


    if (action === "sign-upload") {
      const { object_path } = body;
      if (!object_path) return json({ error: "object_path required" }, 400);

      const signRes = await resilientFetch(
        `${GATEWAY_URL}/api/v1/sign_storage_url?provider=aws_s3&mode=write`,
        {
          method: "POST",
          headers: gatewayHeaders,
          body: JSON.stringify({ object_path }),
        },
        { label: "sign-upload" },
      );

      if (!signRes.ok) {
        const errText = await signRes.text().catch(() => "");
        console.error(`[s3-storage] (ref: ${ref}) sign-upload failed [${signRes.status}]: ${errText}`);
        return json({ error: friendlyError("preparing your upload", ref) }, 503);
      }

      const data = await signRes.json();
      return json({ url: data.url, expires_in: data.expires_in, method: data.method });
    }

    // Object metadata (size / content-type) without downloading the body.
    // Used by the admin download UI to decide between an in-memory blob
    // download and streaming the presigned URL straight to disk.
    if (action === "stat") {
      const { object_paths } = body;
      if (!Array.isArray(object_paths) || object_paths.length === 0) {
        return json({ error: "object_paths array required" }, 400);
      }
      const sizes: Record<string, number | null> = {};
      await Promise.all(
        object_paths.map(async (path: string) => {
          try {
            const res = await resilientFetch(
              `${GATEWAY_URL}/aws_s3/${path.replace(/^\/+/, "")}`,
              { method: "HEAD", headers: gatewayHeaders },
              { label: `stat(${path})`, maxRetries: 2 },
            );
            if (!res.ok) {
              console.error(`[s3-storage] stat ${path} [${res.status}]`);
              sizes[path] = null;
              return;
            }
            const len = res.headers.get("content-length");
            sizes[path] = len ? Number(len) : null;
          } catch (err) {
            console.error(`[s3-storage] stat ${path} threw:`, err);
            sizes[path] = null;
          }
        }),
      );
      return json({ sizes });
    }

    if (action === "sign-download") {

      const { object_paths } = body;
      if (!Array.isArray(object_paths) || object_paths.length === 0) {
        return json({ error: "object_paths array required" }, 400);
      }

      // Sign each path (gateway only supports one at a time)
      const results: Record<string, string> = {};
      const batchSize = 10;
      let anyHardFailure = false;

      for (let i = 0; i < object_paths.length; i += batchSize) {
        const batch = object_paths.slice(i, i + batchSize);
        const promises = batch.map(async (path: string) => {
          try {
            const signRes = await resilientFetch(
              `${GATEWAY_URL}/api/v1/sign_storage_url?provider=aws_s3&mode=read`,
              {
                method: "POST",
                headers: gatewayHeaders,
                body: JSON.stringify({ object_path: path }),
              },
              { label: `sign-download(${path})` },
            );
            if (!signRes.ok) {
              const txt = await signRes.text().catch(() => "");
              console.error(`[s3-storage] sign-download ${path} [${signRes.status}]: ${txt}`);
              anyHardFailure = true;
              return { path, url: "" };
            }
            const data = await signRes.json();
            return { path, url: data.url };
          } catch (err) {
            console.error(`[s3-storage] sign-download ${path} threw:`, err);
            anyHardFailure = true;
            return { path, url: "" };
          }
        });

        const batchResults = await Promise.all(promises);
        for (const r of batchResults) {
          results[r.path] = r.url;
        }
      }

      // Always return whatever URLs we got — partial success is better than
      // total failure. Caller can detect empty URLs and re-request.
      return json({ signed_urls: results, partial_failure: anyHardFailure });
    }

    if (action === "download") {
      const { object_path, filename } = body;
      if (!object_path || typeof object_path !== "string") {
        return json({ error: "object_path required" }, 400);
      }

      const signRes = await resilientFetch(
        `${GATEWAY_URL}/api/v1/sign_storage_url?provider=aws_s3&mode=read`,
        {
          method: "POST",
          headers: gatewayHeaders,
          body: JSON.stringify({ object_path }),
        },
        { label: `download.sign(${object_path})` },
      );
      if (!signRes.ok) {
        const txt = await signRes.text().catch(() => "");
        console.error(`[s3-storage] download sign ${object_path} [${signRes.status}]: ${txt}`);
        return json({ error: friendlyError("loading your preview", ref) }, 503);
      }

      const { url } = await signRes.json();
      const fileRes = await resilientFetch(url, { method: "GET" }, {
        label: `download.fetch(${object_path})`,
      });
      if (!fileRes.ok) {
        const txt = await fileRes.text().catch(() => "");
        console.error(`[s3-storage] download fetch ${object_path} [${fileRes.status}]: ${txt}`);
        if (fileRes.status === 404 || fileRes.status === 403 && txt.includes("NoSuchKey") || txt.includes("NoSuchKey")) {
          return json({ error: `File not found in storage (ref: ${ref})`, code: "not_found" }, 404);
        }
        return json({ error: friendlyError("loading your preview", ref) }, 503);
      }

      // When a filename is supplied the caller wants a real "save file"
      // download rather than an inline preview: attach a Content-Disposition
      // so the browser never renders the PDF in a tab.
      const headers: Record<string, string> = {
        ...corsHeaders,
        "Content-Type": fileRes.headers.get("Content-Type") || "application/octet-stream",
        "Cache-Control": "private, max-age=600",
      };
      const len = fileRes.headers.get("Content-Length");
      if (len) headers["Content-Length"] = len;
      if (typeof filename === "string" && filename.trim()) {
        const safe = filename.replace(/[^a-zA-Z0-9._ -]+/g, "_").slice(0, 180);
        headers["Content-Disposition"] = `attachment; filename="${safe}"`;
      }

      return new Response(fileRes.body, { status: 200, headers });
    }


    if (action === "copy") {
      const { source_path, dest_path } = body;
      if (!source_path || !dest_path) {
        return json({ error: "source_path and dest_path required" }, 400);
      }

      // Sign a read URL for the source, download the bytes, then PUT to dest.
      const signReadRes = await resilientFetch(
        `${GATEWAY_URL}/api/v1/sign_storage_url?provider=aws_s3&mode=read`,
        {
          method: "POST",
          headers: gatewayHeaders,
          body: JSON.stringify({ object_path: source_path }),
        },
        { label: "copy.sign-read" },
      );
      if (!signReadRes.ok) {
        const errText = await signReadRes.text().catch(() => "");
        console.error(`[s3-storage] (ref: ${ref}) copy sign-read [${signReadRes.status}]: ${errText}`);
        return json({ error: friendlyError("copying your file", ref) }, 503);
      }
      const { url: readUrl } = await signReadRes.json();

      const signWriteRes = await resilientFetch(
        `${GATEWAY_URL}/api/v1/sign_storage_url?provider=aws_s3&mode=write`,
        {
          method: "POST",
          headers: gatewayHeaders,
          body: JSON.stringify({ object_path: dest_path }),
        },
        { label: "copy.sign-write" },
      );
      if (!signWriteRes.ok) {
        const errText = await signWriteRes.text().catch(() => "");
        console.error(`[s3-storage] (ref: ${ref}) copy sign-write [${signWriteRes.status}]: ${errText}`);
        return json({ error: friendlyError("copying your file", ref) }, 503);
      }
      const { url: writeUrl } = await signWriteRes.json();

      // Stream bytes from source → dest, with retries on each leg.
      const getRes = await resilientFetch(readUrl, { method: "GET" }, {
        label: "copy.fetch-source",
      });
      if (!getRes.ok) {
        const errText = await getRes.text().catch(() => "");
        console.error(`[s3-storage] (ref: ${ref}) copy fetch-source [${getRes.status}]: ${errText}`);
        return json({ error: friendlyError("copying your file", ref) }, 503);
      }
      const bytes = await getRes.arrayBuffer();
      const contentType = getRes.headers.get("Content-Type") || "application/octet-stream";

      const putRes = await resilientFetch(
        writeUrl,
        { method: "PUT", headers: { "Content-Type": contentType }, body: bytes },
        { label: "copy.put-dest" },
      );
      if (!putRes.ok) {
        const errText = await putRes.text().catch(() => "");
        console.error(`[s3-storage] (ref: ${ref}) copy put-dest [${putRes.status}]: ${errText}`);
        return json({ error: friendlyError("copying your file", ref) }, 503);
      }

      console.log(`[s3-storage] copy ok: ${source_path} -> ${dest_path} (${bytes.byteLength}b)`);
      return json({ success: true, dest_path });
    }

    if (action === "delete") {
      const { object_paths } = body;
      if (!Array.isArray(object_paths) || object_paths.length === 0) {
        return json({ error: "object_paths array required" }, 400);
      }

      // The connector gateway does not support DELETE for S3 — sign directly with SigV4.
      const result = await deleteS3Objects(object_paths);
      console.log(
        `[s3-storage] delete: ${result.deleted} ok, ${result.failed.length} failed`,
      );
      if (result.failed.length > 0) {
        return json(
          { error: "Some files could not be removed", details: result.failed, deleted: result.deleted },
          207,
        );
      }
      return json({ success: true, deleted: result.deleted });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (err: unknown) {
    console.error(`[s3-storage] (ref: ${ref}) unhandled error:`, err);
    return json({ error: friendlyError("processing your request", ref) }, 500);
  }
});
