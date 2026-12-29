export function bookshelfEnabled(value: unknown): boolean {
  return value === true;
}

export function assertBookshelfActor(actor: { is_anonymous?: boolean }, enabled: unknown, membership: boolean) {
  if (actor.is_anonymous) throw new Error("Sign in to use your bookshelf");
  if (!bookshelfEnabled(enabled)) throw new Error("Bookshelf is not enabled for this tenant");
  if (!membership) throw new Error("No active membership for this tenant");
}

export function assertBookshelfQuantity(quantity: unknown): asserts quantity is number {
  if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error("Enter a whole number of copies greater than zero");
  }
}

export function assertBookshelfPdf(snapshot: any) {
  if (!snapshot.documents?.length || !snapshot.sections?.length || !(snapshot.spec?.page_count > 0)) {
    throw new Error("Upload and assign a PDF before saving");
  }
  if (snapshot.spec?.photo_prints || snapshot.spec?.canvas_prints || snapshot.spec?.templated_artwork || snapshot.spec?.uploaded_artwork) {
    throw new Error("The bookshelf currently supports configured PDF documents");
  }
  if (snapshot.documents.some((d: any) => d.mime_type !== "application/pdf" || !["analyzed", "ready"].includes(d.document_status) || !d.file_path)) {
    throw new Error("Wait for all PDF checks to finish before saving");
  }
}

/** Files copied side by side; a failure stops new copies and waits for those in flight, so cleanup sees every destination. */
export const BOOKSHELF_COPY_CONCURRENCY = 4;
async function copyAll(jobs: [string, string][], copy: (from: string, to: string) => Promise<void>) {
  let next = 0, failed = false, failure: unknown;
  const worker = async () => {
    while (!failed && next < jobs.length) {
      const [from, to] = jobs[next++];
      try { await copy(from, to); } catch (error) { if (!failed) { failed = true; failure = error; } }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BOOKSHELF_COPY_CONCURRENCY, jobs.length) }, worker));
  if (failed) throw failure;
}

/**
 * The file a saved document prints from. An upload scaled or converted for print keeps its
 * original beside a prepared version; inside pages must travel as the prepared one, or a
 * resize the customer accepted is lost. Covers stay as uploaded: Cover Studio places them.
 */
export function bookshelfPrintPath(doc: any, isCover: boolean, tenantId?: string | null): string {
  const prepared = doc?.preflight_data?.processed_file_path;
  if (isCover || !tenantId || typeof prepared !== "string" || prepared.includes("..")) return doc.file_path;
  return prepared.startsWith(`tenants/${tenantId}/`) ? prepared : doc.file_path;
}

/** Copy full PDFs, but only shelf/selected-cover thumbnails; keep page indices and independent paths. */
export async function copyBookshelfSnapshot(snapshot: any, prefix: string, copy: (from: string, to: string) => Promise<void>, uuid: () => string = () => crypto.randomUUID(), tenantId?: string | null) {
  const coverDocumentIds = new Set(["front", "back", "wrap"].map((side) => snapshot.spec?.perfect_bound_cover?.[side]?.document_id).filter(Boolean));
  const documents = [];
  const ids = new Map<string, string>();
  const jobs: [string, string][] = [];
  for (const doc of snapshot.documents) {
    const id = uuid();
    const path = `${prefix}/${id}.pdf`;
    const source = bookshelfPrintPath(doc, coverDocumentIds.has(doc.id), tenantId);
    jobs.push([source, path]);
    ids.set(doc.id, id);
    const thumbnailPages = new Set<number>([0]);
    for (const side of ["front", "back", "wrap"]) {
      const source = snapshot.spec?.perfect_bound_cover?.[side];
      if (source?.document_id === doc.id && Number.isSafeInteger(source.page) && source.page >= 0) {
        thumbnailPages.add(source.page);
      }
    }
    const thumbnails: string[] = [];
    for (const [index, thumbnail] of (doc.thumbnail_urls ?? []).entries()) {
      // Empty placeholders prevent selected page numbers shifting and never retain source paths.
      if (!thumbnailPages.has(index) || !thumbnail) { thumbnails.push(""); continue; }
      if (typeof thumbnail !== "string") throw new Error("Invalid PDF thumbnail");
      const clean = thumbnail.split("?")[0];
      const extension = clean.match(/\.(png|jpe?g|webp)$/i)?.[1] ?? "png";
      const thumbnailPath = `${prefix}/${id}-page-${index}.${extension}`;
      jobs.push([thumbnail, thumbnailPath]);
      thumbnails.push(thumbnailPath);
    }
    // Once the prepared file is this copy, the pointer to the upload's own prepared file must not survive.
    const { processed_file_path: _prepared, ...ownPreflight } = (doc.preflight_data ?? {}) as Record<string, unknown>;
    const preflight = source === doc.file_path ? doc.preflight_data : ownPreflight;
    documents.push({ ...doc, id, file_path: path, thumbnail_urls: thumbnails, backend_asset_id: null, preflight_data: preflight });
  }
  await copyAll(jobs, copy);
  const sections = snapshot.sections.map((s: any) => {
    const documentId = s.document_id ? ids.get(s.document_id) : null;
    if (s.document_id && !documentId) throw new Error("A document section references missing artwork");
    return { ...s, document_id: documentId };
  });
  const spec = { ...snapshot.spec };
  if (spec.perfect_bound_cover) {
    const cover = { ...spec.perfect_bound_cover };
    for (const side of ["front", "back", "wrap"]) {
      if (!cover[side]) continue;
      const id = ids.get(cover[side].document_id);
      if (!id) throw new Error("A cover references missing artwork");
      cover[side] = { ...cover[side], document_id: id };
    }
    spec.perfect_bound_cover = cover;
  }
  return { ...snapshot, spec, documents, sections };
}
type FrozenAsset = { id: string; original_filename?: string | null; source_storage_path?: string | null; normalized_storage_path?: string | null; page_count?: number | null; width_pt?: number | null; height_pt?: number | null; boxes?: Record<string, number[]> | null };
type FrozenDerived = { asset_id: string; kind: string; page: number | null; storage_path: string };

/** Rebuild an editable bookshelf snapshot from a placed job's frozen production assets (the cart draft may already be gone). */
export function placedJobBookshelfSnapshot(job: any, assets: FrozenAsset[], derived: FrozenDerived[], uuid: () => string = () => crypto.randomUUID()) {
  const config = job?.configuration ?? {};
  const raw = config.raw_spec ?? {};
  const frozenCover = config.perfect_bound_cover;
  const byAsset = new Map(assets.map((a) => [a.id, a]));
  const docIds = new Map<string, string>();
  const documents: any[] = [];
  const mm = 25.4 / 72;
  // Covers keep the customer's original upload: Cover Studio places that file and size-normalised copies distort it.
  const addDoc = (assetId: string | null | undefined, fileName?: string | null, cover = false) => {
    if (!assetId) return null;
    if (docIds.has(assetId)) return docIds.get(assetId)!;
    const asset = byAsset.get(assetId);
    const path = cover ? asset?.source_storage_path || asset?.normalized_storage_path : asset?.normalized_storage_path || asset?.source_storage_path;
    if (!asset || !path) throw new Error("This order's print files are no longer available");
    const pages = Number(asset.page_count ?? 0);
    const pick = (kind: string) => new Map(derived.filter((d) => d.asset_id === assetId && d.kind === kind && d.page != null).map((d) => [d.page as number, d.storage_path]));
    const thumbs = pick("thumbnail_page"), previews = pick("preview_page");
    const box = asset.boxes?.TrimBox ?? asset.boxes?.CropBox ?? asset.boxes?.MediaBox;
    const id = uuid();
    docIds.set(assetId, id);
    documents.push({
      id, file_name: fileName || asset.original_filename || "document.pdf", file_path: path, mime_type: "application/pdf", document_status: "ready",
      page_count: pages, sort_order: documents.length,
      page_width_mm: box ? Math.abs(box[2] - box[0]) * mm : null, page_height_mm: box ? Math.abs(box[3] - box[1]) * mm : null,
      preflight_data: { boxes: asset.boxes ?? null }, thumbnail_urls: Array.from({ length: pages }, (_, i) => thumbs.get(i + 1) ?? previews.get(i + 1) ?? ""),
    });
    return id;
  };
  // New snapshots keep editable chapters/inserts, not the sliced production instructions.
  const frozenSections = job?.product_snapshot?.sections;
  const editableSections = Array.isArray(frozenSections) && frozenSections.some((s: any) => s.asset_id)
    ? frozenSections : (config.merge_directives ?? []).filter((d: any) => d?.asset_id);
  const sections = editableSections.map((d: any, i: number) => ({
    document_id: addDoc(d.asset_id, d.file_name), section_type: d.section_type ?? "body", page_range_start: d.page_range_start ?? null, page_range_end: d.page_range_end ?? null,
    paper_stock: d.paper_stock ?? null, paper_weight_gsm: d.paper_weight_gsm ?? null, is_color: d.is_color ?? false, is_duplex: d.is_duplex ?? true, sort_order: d.sort_order ?? i,
    start_on_right: d.start_on_right ?? true, label: d.label ?? null, color: d.color ?? null,
  }));
  const spec = { ...raw };
  if (raw.perfect_bound_cover) {
    const cover = { ...raw.perfect_bound_cover };
    for (const side of ["front", "back", "wrap"]) {
      if (!cover[side]) continue;
      const id = addDoc(frozenCover?.[side]?.asset_id, null, true);
      if (!id) throw new Error("This order's cover file is no longer available");
      cover[side] = { ...cover[side], document_id: id };
    }
    spec.perfect_bound_cover = cover;
  }
  const family = job?.product_snapshot?.product_family ?? {};
  return { product_family_id: family.id, product_name: family.name ?? job?.product_name ?? "Document", spec, documents, sections };
}
