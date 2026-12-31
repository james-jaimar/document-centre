import { useState } from "react";
import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/orders/StatusBadge";
import { JOB_STATUS_CONFIG, PROOF_STATUS_CONFIG, URGENCY_CONFIG } from "@/lib/orders/status-maps";
import { Separator } from "@/components/ui/separator";
import PreviewLightbox from "@/components/order/PreviewLightbox";
import PlacedPerfectBoundPreview from "./PlacedPerfectBoundPreview";
import { resolvePreviewType } from "@/lib/orders/inferPreviewType";
import { bindingArtFromSlug } from "@/lib/orders/selectedBindingArt";
import type { JobConfiguration, ConfigSection } from "@/lib/orders/types";
import PhotoPrintsAdminGallery from "./PhotoPrintsAdminGallery";
import CanvasPrintsAdminGallery from "./CanvasPrintsAdminGallery";
import ArtworkAdminProof from "./ArtworkAdminProof";
import JobWeightCard from "./JobWeightCard";
import CustomerFilesCard, { buildCustomerFiles } from "./CustomerFilesCard";

import { ProductionPanel } from "./ProductionPanel";
import { PrintFloorJobCard } from "./PrintFloorJobCard";
import { formatPrice } from "@/lib/formatCurrency";
import { buildPreviewFallback, chosenPageSizeMm, sourceDocumentsForJob, type PreviewSourceDocument } from "@/lib/orders/previewFallbacks";
import { resolveJobSize, orientationOf, isSizeLabel } from "@/lib/orders/jobSize";
import { withRawProductionOptions } from "@/lib/orders/production-options";
import ArtworkUpdateControl from "@/components/orders/ArtworkUpdateControl";
import { usePSPAccess } from "@/hooks/usePSPAccess";

interface Props {
  job: any;
  documents: any[];
  /** ISO currency for the parent order. Used to render job prices in the
   *  customer's region (GBP/USD/EUR/AUD). Defaults to ZAR for safety. */
  currency?: string;
  /** Parent order's human-readable order number — used for download filenames. */
  orderNumber?: string | null;
  /** Original uploaded customer documents, used when older snapshots lack PDF metadata. */
  sourceDocuments?: PreviewSourceDocument[];
}

export function JobDetailPanel({ job, documents, currency = "ZAR", orderNumber, sourceDocuments = [] }: Props) {
  const isPSP = usePSPAccess();
  const fmt = (amount: number) => formatPrice(Number(amount ?? 0), currency);
  const config: JobConfiguration = job.configuration || {};
  const sections: ConfigSection[] = withRawProductionOptions(config.sections, (config as any).raw_spec);
  const summary = config.summary || {};
  const jobDocs = documents.filter((d: any) => d.job_id === job.id);

  const previewSnap = ((config as any).preview ?? {}) as any;
  const fallbackPreview = buildPreviewFallback((config as any).artwork_revision ? [] : sourceDocumentsForJob(job, sourceDocuments));
  const savedThumbs: string[] = Array.isArray(previewSnap.thumbnails) ? previewSnap.thumbnails : [];
  const previewThumbs = savedThumbs.length > 0 ? savedThumbs : fallbackPreview.thumbnails;
  const previewPdfSources = Array.isArray(previewSnap.pdfSources) && previewSnap.pdfSources.length > 0
    ? previewSnap.pdfSources
    : fallbackPreview.pdfSources;
  const previewPageCount = Math.max(previewThumbs.length, previewPdfSources.length);
  const chosenSize = chosenPageSizeMm(job, resolvePreviewType(job), previewSnap.pdfSizeMm ?? fallbackPreview.pdfSizeMm);
  const hasPreview = previewThumbs.some((t) => !!t) || previewPdfSources.length > 0;
  const isCanvasJob = Boolean((config as any).canvas_prints) || job.product_category === "canvas-prints";
  const jobSize = resolveJobSize(job, config);
  const jobOrientation = orientationOf(jobSize);
  const [previewOpen, setPreviewOpen] = useState(false);
  const perfectCover = (config as any).perfect_bound_cover;
  const [bookOpen, setBookOpen] = useState(false);
  const customerFiles = buildCustomerFiles(
    sourceDocumentsForJob(job, sourceDocuments),
    jobDocs,
    config,
  );
  const uploadedArtwork = (config as any).uploaded_artwork ?? (config as any).raw_spec?.uploaded_artwork;


  return (
    <div className="min-w-0 space-y-2">
      {/* Merged Job header + info card */}
      <div className="rounded-lg border bg-card p-3 space-y-2">
        {/* Header row */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] text-muted-foreground">Job ID</div>
            <div className="text-sm font-bold font-mono">{job.job_number}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-muted-foreground">Job Name</div>
            <div className="break-words text-xs font-semibold">{job.job_name || job.product_name}</div>
          </div>
        </div>

        {/* Status badges inline */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <span className="text-[11px] text-muted-foreground">Status:</span>
            <StatusBadge {...JOB_STATUS_CONFIG[job.job_status as keyof typeof JOB_STATUS_CONFIG]} />
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[11px] text-muted-foreground">Proof:</span>
            <StatusBadge {...PROOF_STATUS_CONFIG[job.proof_status as keyof typeof PROOF_STATUS_CONFIG]} />
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[11px] text-muted-foreground">Urgency:</span>
            <StatusBadge {...URGENCY_CONFIG[job.urgency as keyof typeof URGENCY_CONFIG]} />
          </div>
        </div>

        {/* Document size — deliberately prominent so production staff can't miss it */}
        {jobSize && (
          <div className="rounded-md border-2 border-primary/40 bg-primary/5 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-primary/80">
              Document size
            </div>
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-xl font-extrabold leading-tight text-primary">{jobSize.label}</span>
              {jobOrientation && (
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {jobOrientation}
                </span>
              )}
            </div>
          </div>
        )}

        <JobWeightCard job={job} />

        {/* Preview button */}
        {perfectCover ? (
          <Button variant="default" size="sm" className="w-full h-7 text-xs" onClick={() => setBookOpen(true)}>
            <Eye className="h-3.5 w-3.5 mr-1.5" />
            View book{previewPageCount > 0 ? ` (${previewPageCount} pages)` : ""}
          </Button>
        ) : hasPreview ? (
          <Button
            variant="default"
            size="sm"
            className="w-full h-7 text-xs"
            onClick={() => setPreviewOpen(true)}
          >
            <Eye className="h-3.5 w-3.5 mr-1.5" />
             View preview ({previewPageCount} pages)
          </Button>
        ) : isCanvasJob ? null : (
          <div className="text-[11px] text-muted-foreground italic text-center">
            No customer preview available
          </div>
        )}


        <Separator className="my-1" />

        {/* Job info */}
        <div className="grid grid-cols-[100px_1fr] gap-y-1 text-xs">
          <span className="text-muted-foreground">Product</span>
          <span className="min-w-0 break-words font-medium">{job.product_name}</span>

          {job.product_category && (
            <>
              <span className="text-muted-foreground">Category</span>
               <span className="min-w-0 break-words">{job.product_category}</span>
            </>
          )}

          <span className="text-muted-foreground">Quantity</span>
          <span>
            <span className="text-base font-semibold">{Number(job.quantity).toLocaleString()}</span>
            {job.unit_label && <span className="text-muted-foreground ml-1">{job.unit_label}</span>}
            <span className="text-muted-foreground ml-1.5">
              ({Number(job.qty_sent).toLocaleString()} sent, {Number(job.qty_remaining).toLocaleString()} remaining)
            </span>
          </span>
        </div>

        {/* Summary specs */}
        {(summary.primary_spec_1_label || summary.primary_spec_2_label || summary.primary_spec_3_label) && (
          <div className="grid grid-cols-[100px_1fr] gap-y-1 text-xs">
            {[1, 2, 3].map((n) => {
              const label = (summary as any)[`primary_spec_${n}_label`];
              const value = (summary as any)[`primary_spec_${n}_value`];
              if (!label) return null;
              const emphasise = isSizeLabel(label);
              return (
                <div key={n} className="contents">
                  <span className={emphasise ? "text-primary font-semibold" : "text-muted-foreground"}>{label}</span>
                   <span className={emphasise ? "min-w-0 break-words text-sm font-bold text-primary" : "min-w-0 break-words"}>{value}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Configuration sections */}
        {sections.map((section, idx) => (
          <div key={idx}>
            <Separator className="my-1" />
            <h4 className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">
              {section.title}
            </h4>
            <div className="grid grid-cols-[100px_1fr] gap-y-0.5 text-xs">
              {section.items.map((item, iIdx) => {
                const emphasise = isSizeLabel(item.label);
                return (
                  <div key={iIdx} className="contents">
                    <span className={emphasise ? "text-primary font-semibold" : "text-muted-foreground"}>{item.label}</span>
                     <span className={emphasise ? "min-w-0 break-words text-sm font-bold text-primary" : "min-w-0 break-words"}>{item.value}</span>
                  </div>
                );
              })}
            </div>

          </div>
        ))}

        <Separator className="my-1" />

        {/* Pricing */}
        <div className="grid grid-cols-[100px_1fr] gap-y-0.5 text-xs">
          {!isPSP && <><span className="text-muted-foreground">Net Price</span>
          <span className="font-medium">{fmt(job.net_price)}</span>

          <span className="text-muted-foreground">Cost Price</span>
          <span>{fmt(job.cost_price)}</span></>}

          {job.weight_kg && (
            <>
              <span className="text-muted-foreground">Weight</span>
              <span>{job.weight_kg}kg</span>
            </>
          )}
        </div>
      </div>

      {/* Templated / supplied artwork — admin proof (same render the customer approved) */}
      {job.order_id && <ArtworkUpdateControl orderId={job.order_id} jobs={[job]} staff />}
      {(config as any).artwork_revision?.review_required && (
        <div className="border border-primary/30 bg-primary/5 p-3 text-xs">
          Artwork updated: {(config as any).artwork_revision.file_name}. New proof review required.
        </div>
      )}
      {((config as any).templated_artwork || uploadedArtwork) && (
        <ArtworkAdminProof
          templatedArtwork={(config as any).templated_artwork}
          uploadedArtwork={uploadedArtwork}
        />
      )}

      {/* Canvas Prints — admin proof gallery */}
      {(config as any).canvas_prints || job.product_category === "canvas-prints" ? (
        <CanvasPrintsAdminGallery canvasPrints={(config as any).canvas_prints} />
      ) : /* Photo Prints — admin gallery (replaces both attached files + photo list) */
      (config as any).photo_prints || job.product_category === "photo-prints" ? (
        <PhotoPrintsAdminGallery
          photoPrints={(config as any).photo_prints}
          orderItemId={(config as any).source_order_item_id ?? null}
        />
      ) : (

        /* Uploaded files — hidden for photo prints jobs (gallery shows them visually instead) */
        <CustomerFilesCard
          files={customerFiles}
          orderNumber={orderNumber ?? null}
          jobNumber={job.job_number}
        />
      )}

      <PrintFloorJobCard jobId={job.id} tenantId={job.tenant_id ?? null} />

      <ProductionPanel
        jobId={job.id}
        jobStatus={job.job_status}
        jobNumber={job.job_number}
        orderNumber={orderNumber ?? null}
        productFamilyId={
          ((job as any).product_snapshot?.product_family?.id
            ?? (job as any).product_snapshot?.product_family_id
            ?? (job as any).product_snapshot?.family_id
            ?? null) as string | null
        }
        jobSize={jobSize}
      />

      {bookOpen && perfectCover && (
        <PlacedPerfectBoundPreview
          cover={perfectCover}
          insidePages={() => { setBookOpen(false); setPreviewOpen(true); }}
          onClose={() => setBookOpen(false)}
        />
      )}

      {previewOpen && (
        <PreviewLightbox
          thumbnailPaths={previewThumbs}
          productType={resolvePreviewType(job)}
          effects={previewSnap.effects}
          colorFlags={previewSnap.colorFlags}
          bleedFlags={previewSnap.bleedFlags}
          pageRoles={previewSnap.pageRoles}
          sectionTypes={previewSnap.sectionTypes}
          pageLabels={previewSnap.pageLabels}
          pageColors={previewSnap.pageColors}
          tabPositions={previewSnap.tabPositions}
          displayPageNumbers={previewSnap.displayPageNumbers}
          faceLabels={previewSnap.faceLabels}
          bindingEdge={previewSnap.bindingEdge}
          bindingArt={previewSnap.bindingArt ?? bindingArtFromSlug((config as any)?.raw_spec?.selected_options?.Binding)}
          pageAspectRatio={chosenSize ? chosenSize.widthMm / chosenSize.heightMm : previewSnap.pageAspectRatio ?? fallbackPreview.pageAspectRatio ?? undefined}
          pdfSources={previewPdfSources}
          canvasSizeMm={chosenSize ?? previewSnap.canvasSizeMm ?? fallbackPreview.canvasSizeMm}
          pdfSizeMm={previewSnap.pdfSizeMm ?? fallbackPreview.pdfSizeMm}
          scaleMode={previewSnap.scaleMode}
          trimCrop={previewSnap.trimCrop ?? fallbackPreview.trimCrop}
          pocketCoverPath={previewSnap.pocketCoverThumbnail}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </div>
  );
}
