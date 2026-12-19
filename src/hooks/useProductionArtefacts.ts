import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { getDownloadUrls } from "@/lib/s3Storage";
import { invokeEdgeFunctionVerbose } from "@/lib/invokeEdgeFunctionVerbose";
import type { AutoBleedReport } from "@/lib/production/autoBleed";


export interface ImposedComponent {
  component: string;
  label?: string | null;
  template_id?: string | null;
  storage_path: string;
  n_up?: number | null;
  auto_bleed?: AutoBleedReport | null;
  imposed_at?: string | null;
}

export interface ProductionArtefacts {
  print_ready_pdf_path: string | null;
  imposed_pdf_path: string | null;
  job_ticket_pdf_path: string | null;
  imposition_template_id: string | null;
  imposed_components: ImposedComponent[] | null;
  imposition_templates_by_component: Record<string, string> | null;
  product_category: string | null;
  assembly_report: AssemblyReport | null;
  print_ready_assembled_at: string | null;
  print_ready_spec_hash: string | null;
  auto_assemble_error: string | null;
  auto_assemble_failed_at: string | null;
  order_id: string | null;
}

export interface AssemblyReport {
  reused_source?: boolean;
  reused_cache?: boolean;
  steps?: string[];
  warnings?: string[];
  source_count?: number;
  target?: {
    width_mm?: number | null;
    height_mm?: number | null;
    orientation?: string | null;
    colour_mode?: string | null;
    print_to_edge?: boolean;
  };
  detected_size_mm?: number[] | null;
  /**
   * Multi-component jobs (e.g. heavyweight printed cover + body text) emit one
   * print-ready PDF per component so each can be run on its own stock.
   */
  components?: Array<{
    component: string;
    label?: string;
    storage_path: string;
    file_count?: number;
    steps?: string[];
  }>;
}


/**
 * Reads + mutates the three production-PDF paths on `order_jobs`.
 * The actual PDF generation is delegated to the `production-pdf` edge
 * function (assemble / impose / ticket).
 */
export function useProductionArtefacts(jobId: string | null) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [generating, setGenerating] = useState<"print_ready" | "impose" | "ticket" | null>(null);

  const query = useQuery({
    queryKey: ["production-artefacts", jobId],
    enabled: !!jobId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("order_jobs")
        .select(
          "print_ready_pdf_path, imposed_pdf_path, job_ticket_pdf_path, imposition_template_id, imposed_components, imposition_templates_by_component, product_category, assembly_report, print_ready_assembled_at, print_ready_spec_hash, auto_assemble_error, auto_assemble_failed_at, order_id",
        )
        .eq("id", jobId!)
        .single();
      if (error) throw error;
      return data as unknown as ProductionArtefacts;
    },
  });

  /** Retry the auto-assemble fan-out for the whole order (clears error on success). */
  const retryAutoAssemble = useCallback(async () => {
    if (!jobId) return;
    const orderId = query.data?.order_id;
    if (!orderId) return;
    setGenerating("print_ready");
    try {
      const { data, error } = await supabase.functions.invoke("enqueue-print-ready", {
        body: { order_id: orderId, force: true },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      toast({ title: "Auto-assemble retried", description: "Generating print-ready PDFs and tickets." });
      qc.invalidateQueries({ queryKey: ["production-artefacts", jobId] });
      qc.invalidateQueries({ queryKey: ["production-queue"] });
    } catch (e: any) {
      toast({
        title: "Retry failed",
        description: e?.message ?? "Unknown error",
        variant: "destructive",
      });
    } finally {
      setGenerating(null);
    }
  }, [jobId, query.data?.order_id, qc, toast]);

  /**
   * Print-ready assembly can take minutes on large books, so dispatch with
   * `wait: false` and poll the worker status from the browser instead of
   * holding the edge function open (which times out at ~90s).
   */
  const generatePrintReady = useCallback(async (opts?: { force?: boolean }) => {
    if (!jobId) return;
    setGenerating("print_ready");
    const before = query.data?.print_ready_assembled_at ?? null;
    try {
      const res = await invokeEdgeFunctionVerbose("production-pdf", {
        action: "assemble",
        job_id: jobId,
        force: !!opts?.force,
        wait: false,
      });
      if (!res.ok) throw new Error(res.error ?? "Unknown error");
      const pdfJobId = (res.data as any)?.pdf_job_id as string | undefined;
      if (!pdfJobId) throw new Error("The PDF server did not return a job reference");

      // Poll for up to 15 minutes.
      let status = "queued";
      let failure: string | null = null;
      let reused = false;
      for (let i = 0; i < 180; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        const { data, error } = await supabase.functions.invoke("production-pdf", {
          body: { action: "status", job_id: jobId, pdf_job_id: pdfJobId },
        });
        if (error) continue; // transient — keep polling
        status = (data as any)?.status ?? "unknown";
        if (status === "completed") { reused = !!(data as any)?.reused_cache; break; }
        if (status === "failed") { failure = (data as any)?.error ?? "Unknown failure"; break; }
      }

      qc.invalidateQueries({ queryKey: ["production-artefacts", jobId] });
      if (failure) throw new Error(failure);

      if (status !== "completed") {
        toast({
          title: "Still generating",
          description: "This is a big job and the PDF server is still working. Refresh in a few minutes.",
        });
      } else if (reused) {
        const at = before ? new Date(before).toLocaleString() : null;
        toast({
          title: "Already assembled for this job",
          description: at
            ? `This job's print-ready PDF was built on ${at} and is up to date. Use Force rebuild to re-render it.`
            : "This job's print-ready PDF is already up to date. Use Force rebuild to re-render it.",
        });
      } else {
        toast({ title: "Print-ready PDF generated", description: "Available for download below." });
      }
    } catch (e: any) {
      toast({
        title: "Could not generate print-ready PDF",
        description: e?.message ?? "Unknown error",
        variant: "destructive",
      });
    } finally {
      setGenerating(null);
    }
  }, [jobId, qc, toast, query.data?.print_ready_assembled_at]);

  const generateImposition = useCallback(async (
    impositionTemplateId?: string | null,
    component?: string | null,
  ) => {
    if (!jobId) return;
    setGenerating("impose");
    try {
      const { data, error } = await supabase.functions.invoke("production-pdf", {
        body: {
          action: "impose",
          job_id: jobId,
          imposition_template_id: impositionTemplateId ?? null,
          component: component ?? null,
        },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      toast({ title: "Imposed sheet PDF generated" });
      qc.invalidateQueries({ queryKey: ["production-artefacts", jobId] });
    } catch (e: any) {
      toast({
        title: "Could not impose",
        description: e?.message ?? "Unknown error",
        variant: "destructive",
      });
    } finally {
      setGenerating(null);
    }
  }, [jobId, qc, toast]);

  /**
   * Job tickets are queued (own Celery queue) and polled, so asking for a
   * ticket never blocks — or gets blocked by — print-ready assembly.
   */
  const generateJobTicket = useCallback(async (opts?: { force?: boolean }) => {
    if (!jobId) return;
    setGenerating("ticket");
    try {
      // Verbose invoke so an upstream failure (e.g. a PDF-API dispatch error)
      // surfaces its real message instead of "non-2xx status code".
      const res = await invokeEdgeFunctionVerbose("production-pdf", {
        action: "ticket",
        job_id: jobId,
        force: !!opts?.force,
        wait: false,
      });
      if (!res.ok) throw new Error(res.error ?? "Unknown error");
      toast({ title: "Job ticket queued", description: "It will appear here shortly." });

      // Poll order_jobs for the ticket path (up to ~2 minutes).
      const before = query.data?.job_ticket_pdf_path ?? null;
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const { data: row } = await supabase
          .from("order_jobs")
          .select("job_ticket_pdf_path")
          .eq("id", jobId)
          .maybeSingle();
        const path = (row as any)?.job_ticket_pdf_path ?? null;
        if (path && (opts?.force ? true : path !== before)) {
          qc.invalidateQueries({ queryKey: ["production-artefacts", jobId] });
          toast({ title: "Job ticket ready" });
          return;
        }
      }
      qc.invalidateQueries({ queryKey: ["production-artefacts", jobId] });
      toast({
        title: "Job ticket still generating",
        description: "Refresh in a moment to download it.",
      });
    } catch (e: any) {
      toast({
        title: "Could not generate job ticket",
        description: e?.message ?? "Unknown error",
        variant: "destructive",
      });
    } finally {
      setGenerating(null);
    }
  }, [jobId, qc, toast, query.data?.job_ticket_pdf_path]);

  /** Sign a storage path (S3) so the operator can download it. */
  const signedUrl = useCallback(async (path: string | null): Promise<string | null> => {
    if (!path) return null;
    try {
      const urls = await getDownloadUrls([path]);
      return urls[path] ?? null;
    } catch (e) {
      console.error("[production-artefacts] sign failed", e);
      return null;
    }
  }, []);


  return {
    artefacts: query.data,
    isLoading: query.isLoading,
    generating,
    generatePrintReady,
    generateImposition,
    generateJobTicket,
    retryAutoAssemble,
    signedUrl,
  };
}
