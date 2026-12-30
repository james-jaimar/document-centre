function isStructuredValues(values) {
  if (!Array.isArray(values) || values.length === 0) return false;
  return typeof values[0] === "object" && values[0] !== null && "label" in values[0];
}
const ROLE_RANK = {
  front_cover: 0,
  body: 1,
  back_cover: 2,
  // Tabs and inserts are anchored into the body sequence at render time —
  // their relative order vs. body sections is decided by `page_range_start`,
  // not this rank, but they sit logically after covers.
  insert: 3,
  tab: 3
};
function rankFor(type) {
  return ROLE_RANK[type] ?? 1;
}
function sortSectionsByRole(sections) {
  return [...sections].map((s, originalIndex) => ({ s, originalIndex })).sort((a, b) => {
    const ra = rankFor(a.s.section_type);
    const rb = rankFor(b.s.section_type);
    if (ra !== rb) return ra - rb;
    const sa = a.s.sort_order ?? a.originalIndex;
    const sb = b.s.sort_order ?? b.originalIndex;
    if (sa !== sb) return sa - sb;
    return a.originalIndex - b.originalIndex;
  }).map((x) => x.s);
}
function rightHandStartBlanks(sections, documents, ringBinder = false) {
  const ordered = sortSectionsByRole(sections);
  const files = ordered.filter((s) => s.section_type !== "tab" && s.section_type !== "insert");
  const anchors = /* @__PURE__ */ new Map();
  for (const s of ordered.filter((s2) => s2.section_type === "tab" || s2.section_type === "insert")) {
    const anchor = s.page_range_start ?? 0;
    anchors.set(anchor, (anchors.get(anchor) ?? 0) + 1);
  }
  const blanks = /* @__PURE__ */ new Set();
  let faces = 0, sourcePages = 0, pending = 0;
  const flush = () => {
    if (faces % 2 === 0) {
      faces += pending * 2;
      pending = 0;
    }
  };
  for (const [idx, s] of files.entries()) {
    const doc = documents.find((d) => d.id === s.document_id);
    if (!doc) continue;
    const count = doc.page_count ?? 0;
    const start = s.page_range_start ?? 0;
    const end = Math.min(s.page_range_end ?? count - 1, count - 1);
    if (end < start) continue;
    const cover = s.section_type === "front_cover" || s.section_type === "back_cover";
    const simplexCover = cover && !s.is_duplex && end - start + 1 === 1;
    if (simplexCover && s.section_type === "back_cover") faces++;
    flush();
    if (s.section_type === "body" && s.start_on_right === true && faces % 2) {
      blanks.add(s.id);
      faces++;
      flush();
    }
    for (let page = start; page <= end; page++) {
      sourcePages++;
      flush();
      faces++;
      pending += anchors.get(sourcePages) ?? 0;
      const last = page === end;
      const next = files[idx + 1];
      const boundary = last && (!next || next.document_id && next.document_id !== doc.id);
      if (!s.is_duplex && !cover && (ringBinder || !boundary || pending > 0)) faces++;
    }
    if (simplexCover && s.section_type === "front_cover") faces++;
  }
  return blanks;
}
function rightHandProductionBlanks(sections, documents) {
  var _a;
  const blanks = /* @__PURE__ */ new Set();
  let faces = 0;
  for (const s of sortSectionsByRole(sections).filter((s2) => s2.section_type !== "tab" && s2.section_type !== "insert")) {
    const count = ((_a = documents.find((d) => d.id === s.document_id)) == null ? void 0 : _a.page_count) ?? 0;
    const start = s.page_range_start ?? 0;
    const end = Math.min(s.page_range_end ?? count - 1, count - 1);
    const pages = Math.max(0, end - start + 1);
    if (!pages) continue;
    if (s.section_type === "body" && s.start_on_right === true && faces % 2) {
      blanks.add(s.id);
      faces++;
    }
    faces += pages;
    if (!s.is_duplex && pages % 2) faces++;
  }
  return blanks;
}
function perfectBodyLayout(sections, documents) {
  var _a;
  const faces = [];
  const ordered = sortSectionsByRole(sections.map((s) => ({ ...s, sort_order: s.sort_order ?? 0 })));
  const anchors = /* @__PURE__ */ new Map();
  for (const s of ordered.filter((s2) => s2.section_type === "insert")) {
    const anchor = Math.max(0, s.page_range_start ?? 0);
    anchors.set(anchor, [...anchors.get(anchor) ?? [], s]);
  }
  const emitInserts = (anchor) => {
    for (const s of anchors.get(anchor) ?? []) {
      if (s.is_duplex === false) {
        faces.push({ kind: "blank", section: s, reason: "user_blank" });
      } else {
        if (faces.length % 2) faces.push({ kind: "blank", section: s, reason: "insert_alignment" });
        for (const back of [false, true]) faces.push({ kind: "insert", section: s, back, color: s.color ?? "white" });
      }
    }
    anchors.delete(anchor);
  };
  let sourcePage = 0;
  emitInserts(0);
  for (const s of ordered.filter((s2) => s2.section_type === "body")) {
    const count = ((_a = documents.find((d) => d.id === s.document_id)) == null ? void 0 : _a.page_count) ?? 0;
    const start = Math.max(0, s.page_range_start ?? 0);
    const end = Math.min(count - 1, s.page_range_end ?? count - 1);
    if (end < start) continue;
    if (s.start_on_right !== false && faces.length % 2) faces.push({ kind: "blank", section: s, reason: "chapter_recto" });
    for (let page = start; page <= end; page++) {
      faces.push({ kind: "page", section: s, page });
      if (s.is_duplex === false) faces.push({ kind: "blank", section: s, reason: "simplex_body_back" });
      emitInserts(++sourcePage);
    }
  }
  for (const anchor of [...anchors.keys()].sort((a, b) => a - b)) emitInserts(anchor);
  return faces;
}
function isPerfectBoundFamily(family, bindingMethod) {
  const rules = family == null ? void 0 : family.printing_rules;
  if ((rules == null ? void 0 : rules.binding_method) === "perfect") return true;
  return /^(perf|perfect)[-_]bound(?:[-_]books?)?$/.test(((family == null ? void 0 : family.slug) ?? "").toLowerCase());
}
const SIZE_DIMS = {
  a3: "A3 (297×420mm)",
  a4: "A4 (210×297mm)",
  a5: "A5 (148×210mm)",
  a6: "A6 (105×148mm)",
  letter: "US Letter (216×279mm)",
  legal: "US Legal (216×356mm)",
  tabloid: "US Tabloid (279×432mm)"
};
const niceSize = (slug, label) => SIZE_DIMS[slug == null ? void 0 : slug.toLowerCase()] ?? label;
const formatBytes = (bytes) => {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};
const titleCase = (s) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
function resolveSelectedOptions(selected, productOptions) {
  const resolved = [];
  const consumed = /* @__PURE__ */ new Set();
  for (const opt of productOptions) {
    const optionSlug = opt.name.toLowerCase().replace(/\s+/g, "_");
    const raw = selected[opt.id] ?? selected[optionSlug] ?? selected[opt.name];
    if (!raw) continue;
    for (const key of [opt.id, optionSlug, opt.name]) consumed.add(key);
    const values = opt.values;
    const slugs = Array.isArray(raw) ? raw : [raw];
    for (const slug of slugs) {
      let label = String(slug);
      let group = opt.name;
      let priceImpact = 0;
      let metadata = {};
      if (isStructuredValues(values)) {
        const match = values.find(
          (v) => v.slug === slug || v.label === slug
        );
        if (match) {
          label = match.label;
          group = match.group || opt.name;
          priceImpact = match.price_impact || 0;
          metadata = match.metadata || {};
        } else {
          label = titleCase(String(slug));
        }
      } else {
        label = titleCase(String(slug));
      }
      resolved.push({
        option_id: opt.id,
        option_name: opt.name,
        option_slug: optionSlug,
        group,
        selected_label: label,
        selected_slug: String(slug),
        price_impact: priceImpact,
        metadata
      });
    }
  }
  for (const [name, raw] of Object.entries(selected)) {
    if (consumed.has(name) || !raw) continue;
    for (const value of Array.isArray(raw) ? raw : [raw]) {
      if (typeof value !== "string" || !value.trim()) continue;
      resolved.push({
        option_id: "",
        option_name: name,
        option_slug: name.toLowerCase().replace(/\s+/g, "_"),
        group: /finish|laminat|corner|padd/i.test(name) ? "Finishing" : "Selected options",
        selected_label: value,
        selected_slug: value,
        price_impact: 0,
        metadata: {}
      });
    }
  }
  return resolved;
}
const SECTION_ORDER = [
  "Size & Format",
  "Binding",
  "Covers",
  "Paper & Print",
  "Finishing"
];
function groupResolvedIntoSections(resolved, spec, documents) {
  const sections = /* @__PURE__ */ new Map();
  const totalPages = documents.reduce((s, d) => s + (d.page_count ?? 0), 0);
  if (totalPages > 0 || (spec == null ? void 0 : spec.page_count)) {
    sections.set("Document", [
      { label: "Pages", value: String((spec == null ? void 0 : spec.page_count) ?? totalPages) }
    ]);
  }
  for (const r of resolved) {
    const arr = sections.get(r.group) ?? [];
    let value = r.selected_label;
    if (r.option_name.toLowerCase().includes("size")) {
      value = niceSize(r.selected_slug, r.selected_label);
    }
    arr.push({ label: r.option_name, value });
    sections.set(r.group, arr);
  }
  const ordered = [];
  if (sections.has("Document")) {
    ordered.push({ title: "Document", items: sections.get("Document") });
    sections.delete("Document");
  }
  for (const key of SECTION_ORDER) {
    if (sections.has(key)) {
      ordered.push({ title: key, items: sections.get(key) });
      sections.delete(key);
    }
  }
  for (const [title, items] of sections) {
    ordered.push({ title, items });
  }
  return ordered;
}
function buildPrintColourSection(sections) {
  if (!sections.length) return null;
  const items = [];
  const allBW = sections.every((s) => !s.is_color);
  const allColour = sections.every((s) => s.is_color);
  items.push({
    label: "Print Colour",
    value: allBW ? "Black & White" : allColour ? "Full Colour" : "Mixed (Colour + B&W)"
  });
  const allSimplex = sections.every((s) => !s.is_duplex);
  const allDuplex = sections.every((s) => s.is_duplex);
  items.push({
    label: "Print Sides",
    value: allSimplex ? "Simplex (Single-sided)" : allDuplex ? "Duplex (Double-sided)" : "Mixed"
  });
  return { title: "Print", items };
}
function buildPerSectionDetail(sections) {
  if (!sections.length) return null;
  const items = sections.sort((a, b) => a.sort_order - b.sort_order).map((s) => {
    const parts = [];
    if (s.paper_stock) parts.push(s.paper_stock);
    if (s.paper_weight_gsm) parts.push(`${s.paper_weight_gsm}gsm`);
    parts.push(s.is_color ? "Colour" : "Mono");
    parts.push(s.is_duplex ? "Duplex" : "Simplex");
    if (s.lamination && s.lamination !== "none") parts.push(`Lam: ${s.lamination}`);
    const range = s.page_range_start && s.page_range_end ? ` (p${s.page_range_start}–${s.page_range_end})` : "";
    return {
      label: s.label || titleCase(s.section_type),
      value: parts.join(" · ") + range
    };
  });
  return { title: "Document Sections", items };
}
function buildFilesSection(documents) {
  if (!documents.length) return null;
  return {
    title: "Files",
    items: documents.map((d) => ({
      label: d.file_name,
      value: [
        d.page_count ? `${d.page_count}p` : null,
        formatBytes(d.file_size),
        d.page_width_mm && d.page_height_mm ? `${Math.round(d.page_width_mm)}×${Math.round(d.page_height_mm)}mm` : null
      ].filter(Boolean).join(" · ")
    }))
  };
}
function buildTabDividersSection(sections) {
  const tabs = sections.filter((s) => s.section_type === "tab");
  if (!tabs.length) return null;
  const items = [];
  const packs = /* @__PURE__ */ new Map();
  for (const t of tabs) {
    const slot = t.bank_position ?? null;
    if (slot == null) continue;
    const packNo = Math.ceil(slot / 10);
    const list = packs.get(packNo) ?? [];
    list.push({ slot, label: t.label || `Tab`, afterPage: t.page_range_start });
    packs.set(packNo, list);
  }
  if (packs.size === 0) {
    items.push({ label: "Tabs", value: `${tabs.length} placed (no physical slot assigned)` });
  } else {
    for (const [packNo, list] of [...packs.entries()].sort(([a], [b]) => a - b)) {
      list.sort((a, b) => a.slot - b.slot);
      const slotsCsv = list.map((e) => e.slot - (packNo - 1) * 10).join(", ");
      items.push({
        label: `Pack ${packNo}`,
        value: `Use slots ${slotsCsv} of 10 (${list.length} tab${list.length === 1 ? "" : "s"})`
      });
      for (const e of list) {
        items.push({
          label: `  Slot ${e.slot}`,
          value: e.afterPage ? `${e.label} — after page ${e.afterPage}` : e.label
        });
      }
    }
  }
  return { title: "Tab Dividers", items };
}
function buildSummary(resolved, spec, totalPages) {
  const summary = {};
  const findByGroup = (group) => resolved.find((r) => r.group === group);
  const findByName = (substr) => resolved.find((r) => r.option_name.toLowerCase().includes(substr));
  const size = findByName("size");
  const binding = findByGroup("Binding") ?? findByName("binding");
  const pages = (spec == null ? void 0 : spec.page_count) || totalPages;
  if (size) {
    summary.primary_spec_1_label = "Size";
    summary.primary_spec_1_value = niceSize(size.selected_slug, size.selected_label);
  }
  if (binding) {
    summary.primary_spec_2_label = binding.option_name;
    summary.primary_spec_2_value = binding.selected_label;
  }
  if (pages) {
    summary.primary_spec_3_label = "Pages";
    summary.primary_spec_3_value = String(pages);
  }
  return summary;
}
function perfectMergeDirectives(sections, documents) {
  const out = [];
  for (const face of perfectBodyLayout(sections, documents)) {
    const s = face.section;
    if (face.kind === "blank") {
      out.push({ kind: "blank_page", reason: face.reason });
      continue;
    }
    if (face.kind === "insert") {
      out.push({ kind: "insert_page", section_id: s.id, color: face.color, paper_stock: s.paper_stock, paper_weight_gsm: s.paper_weight_gsm });
      continue;
    }
    const doc = documents.find((d) => d.id === s.document_id);
    const last = out[out.length - 1];
    if ((last == null ? void 0 : last.kind) === "section" && last.section_id === s.id && last.page_range_end === face.page - 1) {
      last.page_range_end = face.page;
    } else {
      out.push({
        kind: "section",
        section_id: s.id,
        section_type: "body",
        asset_id: doc == null ? void 0 : doc.asset_id,
        storage_path: doc == null ? void 0 : doc.storage_path,
        file_name: doc == null ? void 0 : doc.file_name,
        page_count: doc == null ? void 0 : doc.page_count,
        page_range_start: face.page,
        page_range_end: face.page,
        is_color: s.is_color,
        is_duplex: s.is_duplex,
        paper_stock: s.paper_stock,
        paper_weight_gsm: s.paper_weight_gsm,
        layout_explicit: true
      });
    }
  }
  return out;
}
function buildMergeDirectives(sections, documents, isSaddleStitched = false, isPresentation = false) {
  var _a;
  const directives = [];
  const rightStartBlanks = isPresentation ? rightHandProductionBlanks(sections, documents) : /* @__PURE__ */ new Set();
  const ordered = sortSectionsByRole(
    sections.filter((s) => s.section_type !== "tab" && s.section_type !== "insert")
  );
  const pagesForSection = (s, doc) => {
    const docPages = (doc == null ? void 0 : doc.page_count) ?? 0;
    const start = s.page_range_start ?? 0;
    const end = s.page_range_end ?? docPages - 1;
    return Math.max(0, Math.min(end, docPages - 1) - start + 1);
  };
  let bodyPad = 0;
  if (isSaddleStitched) {
    const bodyPages = ordered.filter((s) => s.section_type !== "front_cover" && s.section_type !== "back_cover").reduce(
      (sum, s) => sum + pagesForSection(s, s.document_id ? documents.find((d) => d.id === s.document_id) : void 0),
      0
    );
    const remainder = bodyPages % 4;
    if (bodyPages > 0 && remainder !== 0) bodyPad = 4 - remainder;
  }
  const lastBodyId = (_a = [...ordered].reverse().find((s) => s.section_type !== "front_cover" && s.section_type !== "back_cover")) == null ? void 0 : _a.id;
  for (const s of ordered) {
    const isCover = s.section_type === "front_cover" || s.section_type === "back_cover";
    const doc = s.document_id ? documents.find((d) => d.id === s.document_id) : void 0;
    const docPages = (doc == null ? void 0 : doc.page_count) ?? 0;
    const isSimplexCover = isCover && docPages === 1 && !s.is_duplex;
    if (isSimplexCover && s.section_type === "back_cover") {
      directives.push({ kind: "blank_page", reason: "simplex_back_cover_front" });
    }
    if (rightStartBlanks.has(s.id)) directives.push({ kind: "blank_page", reason: "chapter_recto" });
    directives.push({
      kind: "section",
      section_id: s.id,
      section_type: s.section_type,
      asset_id: (doc == null ? void 0 : doc.asset_id) ?? null,
      file_name: (doc == null ? void 0 : doc.file_name) ?? null,
      storage_path: (doc == null ? void 0 : doc.storage_path) ?? null,
      page_count: (doc == null ? void 0 : doc.page_count) ?? null,
      page_range_start: s.page_range_start,
      page_range_end: s.page_range_end,
      is_color: s.is_color ?? null,
      is_duplex: s.is_duplex ?? null,
      paper_stock: s.paper_stock ?? null,
      paper_weight_gsm: s.paper_weight_gsm ?? null
    });
    if (bodyPad > 0 && s.id === lastBodyId) {
      for (let i = 0; i < bodyPad; i++) {
        directives.push({ kind: "blank_page", reason: "booklet_pad" });
      }
    }
    if (isSimplexCover && s.section_type === "front_cover") {
      directives.push({ kind: "blank_page", reason: "simplex_cover_back" });
    }
  }
  return directives;
}
function buildSourceAssets(documents) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const d of documents) {
    if (!d.storage_path) continue;
    const key = d.storage_path;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      asset_id: d.asset_id ?? null,
      file_name: d.file_name,
      storage_path: d.storage_path,
      page_count: d.page_count
    });
  }
  return out;
}
const SECTION_CONTROLLED_KEYS = /* @__PURE__ */ new Set(["Print Colour", "Print Sides"]);
function buildJobSnapshot(input) {
  var _a, _b, _c, _d, _e, _f, _g, _h, _i;
  const { item, productOptions, documents } = input;
  const sections = sortSectionsByRole(input.sections);
  const spec = item.spec || {};
  const rawSelected = spec.selected_options || {};
  const selected = Object.fromEntries(
    Object.entries(rawSelected).filter(([k]) => !SECTION_CONTROLLED_KEYS.has(k))
  );
  const resolved = resolveSelectedOptions(selected, productOptions);
  const isPhotoPrints = ((_a = item.product_families) == null ? void 0 : _a.slug) === "photo-prints";
  const isCanvasPrints = ((_b = item.product_families) == null ? void 0 : _b.slug) === "canvas-prints";
  const isTemplatedArtwork = !!((_c = spec == null ? void 0 : spec.templated_artwork) == null ? void 0 : _c.template_id);
  const isRasterProduct = isPhotoPrints || isCanvasPrints || isTemplatedArtwork;
  const totalPages = documents.reduce((s, d) => s + (d.page_count ?? 0), 0);
  const summary = buildSummary(resolved, spec, totalPages);
  const groupedSections = groupResolvedIntoSections(resolved, spec, documents);
  if (!isRasterProduct) {
    const printColourSection = buildPrintColourSection(sections);
    if (printColourSection) groupedSections.push(printColourSection);
    const perSection = buildPerSectionDetail(sections);
    if (perSection) groupedSections.push(perSection);
    const tabsSection = buildTabDividersSection(sections);
    if (tabsSection) groupedSections.push(tabsSection);
    const filesSection = buildFilesSection(documents);
    if (filesSection) groupedSections.push(filesSection);
  }
  const isSaddleStitched = ((_d = item.product_families) == null ? void 0 : _d.kind) === "saddle_stitched" || ((_e = item.product_families) == null ? void 0 : _e.slug) === "booklets";
  const mergeDirectives = isRasterProduct ? [] : spec.perfect_bound_cover || isPerfectBoundFamily(item.product_families) ? perfectMergeDirectives(sections, documents) : buildMergeDirectives(sections, documents, isSaddleStitched, ((_f = item.product_families) == null ? void 0 : _f.slug) === "presentations");
  const sourceAssets = isRasterProduct ? [] : buildSourceAssets(documents);
  if (spec.perfect_bound_cover) {
    for (const side of ["front", "back", "wrap"]) {
      const ref = spec.perfect_bound_cover[side];
      const doc = ref && documents.find((d) => d.id === ref.document_id);
      if (doc && !sourceAssets.some((a) => doc.asset_id && a.asset_id === doc.asset_id || doc.file_path && a.storage_path === doc.file_path)) {
        sourceAssets.push({ asset_id: doc.asset_id ?? null, file_name: doc.file_name, storage_path: doc.asset_id ? null : doc.storage_path ?? doc.file_path ?? null, page_count: doc.page_count });
      }
    }
  }
  return {
    configuration: {
      summary,
      sections: groupedSections,
      // Shipping weight stamped when the item entered the cart, so production
      // and courier bookings read the same number the customer was quoted on.
      ...((_g = spec == null ? void 0 : spec.weight) == null ? void 0 : _g.grams) ? { weight: spec.weight } : {},
      // Surface the full photo_prints block so PhotoPrintsAdminGallery can render
      // cropped tile previews + the print-ready PDF download button.
      ...isPhotoPrints && (spec == null ? void 0 : spec.photo_prints) ? { photo_prints: spec.photo_prints } : {},
      // Surface the full canvas_prints block so the print-ready assembler
      // (and admin gallery) can render / render one CMYK PDF per canvas.
      ...isCanvasPrints && (spec == null ? void 0 : spec.canvas_prints) ? { canvas_prints: spec.canvas_prints } : {},
      // Surface the templated-artwork block so the PDF server can stamp the
      // customer's images / text into the base template at full resolution.
      ...isTemplatedArtwork ? { templated_artwork: spec.templated_artwork } : {},
      // Ordered instructions for the print-shop merge worker.
      // See `MergeDirective` for the contract.
      ...mergeDirectives.length > 0 ? { merge_directives: mergeDirectives } : {},
      // Flat de-duped list of source PDFs (resolved at snapshot time) so the
      // worker can assemble without depending on the cart tables.
      ...sourceAssets.length > 0 ? { source_assets: sourceAssets } : {},
      // Source order_item_id — used by the admin gallery to poll for the
      // merged PDF if the background render hasn't completed yet.
      source_order_item_id: item.id,
      // preserve raw spec for debugging/integration
      ...(spec == null ? void 0 : spec.perfect_bound_cover) ? { perfect_bound_cover: {
        ...spec.perfect_bound_cover,
        ...Object.fromEntries(["front", "back", "wrap"].map((side) => {
          const source = spec.perfect_bound_cover[side];
          const doc = source && documents.find((d) => d.id === source.document_id);
          if (source && !(doc == null ? void 0 : doc.asset_id) && !(doc == null ? void 0 : doc.storage_path) && !(doc == null ? void 0 : doc.file_path)) throw new Error("Cover source PDF is missing");
          return [side, source ? { ...source, asset_id: (doc == null ? void 0 : doc.asset_id) ?? null, storage_path: (doc == null ? void 0 : doc.asset_id) ? null : (doc == null ? void 0 : doc.storage_path) ?? (doc == null ? void 0 : doc.file_path) ?? null } : void 0];
        }))
      } } : {},
      raw_spec: spec
    },
    product_snapshot: {
      product_family: {
        id: item.product_family_id,
        slug: ((_h = item.product_families) == null ? void 0 : _h.slug) ?? null,
        name: ((_i = item.product_families) == null ? void 0 : _i.name) ?? item.title ?? "Document"
      },
      selected_options: resolved.map((r) => ({
        option_id: r.option_id,
        name: r.option_name,
        slug: r.selected_slug,
        label: r.selected_label,
        group: r.group,
        price_impact: r.price_impact,
        metadata: r.metadata
      })),
      sections: sections.map((s) => {
        var _a2;
        return {
          asset_id: ((_a2 = documents.find((d) => d.id === s.document_id)) == null ? void 0 : _a2.asset_id) ?? null,
          sort_order: s.sort_order,
          start_on_right: s.start_on_right ?? true,
          label: s.label,
          section_type: s.section_type,
          page_range_start: s.page_range_start,
          page_range_end: s.page_range_end,
          paper_stock: s.paper_stock,
          paper_weight_gsm: s.paper_weight_gsm,
          is_color: s.is_color,
          is_duplex: s.is_duplex,
          lamination: s.lamination,
          color: s.color,
          bank_position: s.bank_position ?? null
        };
      }),
      documents: documents.map((d) => ({
        file_name: d.file_name,
        page_count: d.page_count,
        file_size: d.file_size,
        page_width_mm: d.page_width_mm,
        page_height_mm: d.page_height_mm
      }))
    }
  };
}
const PT_TO_MM$1 = 25.4 / 72;
function hasStaleBoxes(preflight, pageWidthMm, pageHeightMm) {
  const pf = preflight ?? {};
  if (typeof pf.size_action !== "string" || !pf.size_action.startsWith("scaled_to_")) return false;
  const boxes = pf.boxes ?? {};
  const box = [pf.trim_box_pt, boxes.TrimBox, boxes.CropBox, boxes.MediaBox].find((b) => Array.isArray(b) && b.length === 4);
  const w = Number(pageWidthMm), h = Number(pageHeightMm);
  if (!box || !(w > 0) || !(h > 0)) return false;
  const bw = Math.abs(Number(box[2]) - Number(box[0])) * PT_TO_MM$1;
  const bh = Math.abs(Number(box[3]) - Number(box[1])) * PT_TO_MM$1;
  const near = (a, b) => Math.abs(a - b) <= 1.5;
  return !(near(bw, w) && near(bh, h) || near(bw, h) && near(bh, w));
}
const CLEAR_MATERIALS = ["clear_pvc", "matte_pvc", "frosted_pvc"];
const asMaterial = (v) => typeof v === "string" && CLEAR_MATERIALS.includes(v) ? v : null;
const frontSheetMaterial = (meta) => asMaterial(meta == null ? void 0 : meta.front_sheet);
const coverHasClearFront = (coverMeta) => asMaterial(coverMeta == null ? void 0 : coverMeta.front) !== null;
function selectedMeta(option, selected) {
  if (!isStructuredValues(option.values)) return null;
  const key = Object.keys(selected).find((k) => k.toLowerCase() === option.name.toLowerCase());
  const slug = key ? selected[key] : null;
  if (typeof slug !== "string" || !slug) return null;
  const value = option.values.find((v) => v.slug === slug);
  return (value == null ? void 0 : value.metadata) ?? null;
}
function selectedCoverMeta(options, selected) {
  const covers = options.find((o) => o.name.trim().toLowerCase() === "covers");
  return covers ? selectedMeta(covers, selected) : null;
}
function activeFrontSheet(options, selected) {
  if (coverHasClearFront(selectedCoverMeta(options, selected))) return null;
  for (const option of options) {
    const material = frontSheetMaterial(selectedMeta(option, selected));
    if (material) return material;
  }
  return null;
}
const DEFAULT_PREVIEW_EFFECTS = {
  bleed: "none",
  frontCover: "none",
  backCover: "none",
  paperColor: "white",
  holePunch: 0,
  coverLamination: "none"
};
const TAB_COLORS = ["#3b82f6", "#ef4444", "#f97316", "#eab308", "#22c55e"];
function selectedBindingArt(selectedOptions, productOptions) {
  var _a, _b;
  const bindingOpt = productOptions.find(
    (o) => o.name.toLowerCase() === "binding"
  );
  const key = bindingOpt ? Object.keys(selectedOptions).find(
    (k) => k.toLowerCase() === bindingOpt.name.toLowerCase()
  ) ?? bindingOpt.name : Object.keys(selectedOptions).find((k) => k.toLowerCase() === "binding");
  const slug = key ? selectedOptions[key] : void 0;
  if (!slug) return void 0;
  if (bindingOpt && isStructuredValues(bindingOpt.values)) {
    const matched = bindingOpt.values.find(
      (v) => v.slug === slug
    );
    const method = (_a = matched == null ? void 0 : matched.metadata) == null ? void 0 : _a.binding_method;
    const color = ((_b = matched == null ? void 0 : matched.metadata) == null ? void 0 : _b.color) ?? "black";
    if (method === "spiral" || method === "comb" || method === "twin_loop") {
      return { method, color };
    }
  }
  return bindingArtFromSlug(slug);
}
const SLUG_TO_ART = {
  "comb-black": { method: "comb", color: "Black" },
  "spiral-black": { method: "spiral", color: "Black" },
  "spiral-white": { method: "spiral", color: "White" },
  "spiral-clear": { method: "spiral", color: "Clear" },
  "wire-black": { method: "twin_loop", color: "Black" },
  "wire-silver": { method: "twin_loop", color: "Silver" }
};
function bindingArtFromSlug(slug) {
  if (!slug) return void 0;
  return SLUG_TO_ART[slug];
}
const BOUND_TYPES = /* @__PURE__ */ new Set([
  "wire_bound",
  "comb_bound",
  "saddle_stitched",
  "perfect_bound",
  "ring_binder"
]);
const NON_CONTENT_ROLES = /* @__PURE__ */ new Set([
  "tab",
  "tab_back",
  "insert",
  "insert_back",
  "blank_back",
  "pvc_cover_front",
  "pvc_cover_back",
  "inside_back_cover_card",
  "back_cover_card",
  "inside_back_blank"
]);
const PT_TO_MM = 25.4 / 72;
function asNumberBox(value) {
  return Array.isArray(value) && value.length === 4 && value.every((n) => Number.isFinite(Number(n))) ? value.map((n) => Number(n)) : void 0;
}
function getPreflight(doc) {
  return (doc == null ? void 0 : doc.preflight_data) ?? {};
}
function getProcessedPdfPath(doc) {
  const preflight = getPreflight(doc);
  const processed = typeof preflight.processed_file_path === "string" ? preflight.processed_file_path : null;
  return processed || doc.file_path || null;
}
function getBoxes(doc) {
  const boxes = getPreflight(doc).boxes;
  return boxes && typeof boxes === "object" ? boxes : {};
}
function getTrimBox(doc) {
  const preflight = getPreflight(doc);
  if (hasStaleBoxes(preflight, doc == null ? void 0 : doc.page_width_mm, doc == null ? void 0 : doc.page_height_mm)) return void 0;
  const explicit = asNumberBox(preflight.trim_box_pt);
  if (explicit) return explicit;
  const boxes = getBoxes(doc);
  return asNumberBox(boxes.TrimBox) ?? asNumberBox(boxes.CropBox);
}
function boxSizeMm(box) {
  return {
    widthMm: Math.abs(box[2] - box[0]) * PT_TO_MM,
    heightMm: Math.abs(box[3] - box[1]) * PT_TO_MM
  };
}
function resolvePdfSizeMm(doc) {
  const trimBox = getTrimBox(doc);
  if (trimBox) {
    const size = boxSizeMm(trimBox);
    if (size.widthMm > 0 && size.heightMm > 0) return size;
  }
  const widthMm = Number(doc == null ? void 0 : doc.page_width_mm);
  const heightMm = Number(doc == null ? void 0 : doc.page_height_mm);
  return widthMm > 0 && heightMm > 0 ? { widthMm, heightMm } : void 0;
}
function resolveTrimCrop(doc) {
  const trimBox = getTrimBox(doc);
  if (!doc || !trimBox) return void 0;
  const boxes = getBoxes(doc);
  const mediaBox = asNumberBox(boxes.MediaBox);
  let mediaWmm = Number(doc.page_width_mm) || 0;
  let mediaHmm = Number(doc.page_height_mm) || 0;
  if (mediaBox) {
    const media = boxSizeMm(mediaBox);
    if (media.widthMm > 0 && media.heightMm > 0) {
      mediaWmm = media.widthMm;
      mediaHmm = media.heightMm;
    }
  }
  if (!mediaWmm || !mediaHmm) return void 0;
  const trim = boxSizeMm(trimBox);
  if (mediaWmm - trim.widthMm < 1 && mediaHmm - trim.heightMm < 1) return void 0;
  const left = Math.min(trimBox[0], trimBox[2]) * PT_TO_MM / mediaWmm;
  const top = 1 - Math.max(trimBox[1], trimBox[3]) * PT_TO_MM / mediaHmm;
  const width = trim.widthMm / mediaWmm;
  const height = trim.heightMm / mediaHmm;
  if (![left, top, width, height].every(Number.isFinite)) return void 0;
  if (width <= 0 || height <= 0 || width > 1 || height > 1) return void 0;
  return { left, top, width, height };
}
function resolveEffects(selectedOptions, productOptions) {
  const fx = { ...DEFAULT_PREVIEW_EFFECTS };
  const getMetadata = (optionName) => {
    const opt = productOptions.find(
      (o) => o.name.toLowerCase() === optionName.toLowerCase()
    );
    if (!opt || !isStructuredValues(opt.values)) return null;
    const key = Object.keys(selectedOptions).find(
      (k) => k.toLowerCase() === opt.name.toLowerCase()
    ) || opt.name;
    const slug = selectedOptions[key];
    if (!slug) return null;
    const val = opt.values.find(
      (v) => v.slug === slug
    );
    return (val == null ? void 0 : val.metadata) ?? null;
  };
  const edgeMeta = getMetadata("Print to Edge");
  if ((edgeMeta == null ? void 0 : edgeMeta.bleed) === true) {
    const scope = edgeMeta.scope;
    fx.bleed = scope === "all" || scope === "front_cover" || scope === "covers" ? scope : "all";
  }
  const coverMeta = getMetadata("Covers");
  if (coverMeta) {
    if (coverMeta.front) fx.frontCover = coverMeta.front;
    if (coverMeta.back) fx.backCover = coverMeta.back;
  }
  const frontSheet = activeFrontSheet(productOptions, selectedOptions);
  if (frontSheet) fx.frontCover = frontSheet;
  const paperMeta = getMetadata("Paper Stock");
  if (paperMeta == null ? void 0 : paperMeta.color) fx.paperColor = paperMeta.color;
  const holeMeta = getMetadata("Hole Punching");
  if (holeMeta == null ? void 0 : holeMeta.holes) fx.holePunch = holeMeta.holes;
  const lamMeta = getMetadata("Cover Lamination");
  if (lamMeta == null ? void 0 : lamMeta.finish) fx.coverLamination = lamMeta.finish;
  return fx;
}
function resolveBindingEdge(selectedOptions, productOptions, documents) {
  const doc = documents.find((d) => d.page_width_mm && d.page_height_mm);
  if ((doc == null ? void 0 : doc.page_width_mm) && (doc == null ? void 0 : doc.page_height_mm)) {
    return Number(doc.page_width_mm) > Number(doc.page_height_mm) ? "top" : "left";
  }
  const sizeOpt = productOptions.find(
    (o) => o.name.toLowerCase() === "document size"
  );
  if (!sizeOpt || !isStructuredValues(sizeOpt.values)) return "left";
  const key = Object.keys(selectedOptions).find(
    (k) => k.toLowerCase() === sizeOpt.name.toLowerCase()
  ) || sizeOpt.name;
  const slug = selectedOptions[key];
  if (!slug) return "left";
  const val = sizeOpt.values.find(
    (v) => v.slug === slug
  );
  const meta = (val == null ? void 0 : val.metadata) ?? {};
  if (meta.binding_edge === "top" || meta.binding_edge === "short") return "top";
  if (meta.orientation === "landscape") return "top";
  return "left";
}
function buildPageSequence(sections, documents, isBound, productType, rightStarts = false) {
  if (productType === "perfect_bound") {
    return perfectBodyLayout(sections, documents).map((face) => {
      const section = face.section;
      if (face.kind === "blank") return { thumbnailUrl: "", pageIndex: -1, isColor: false, section: { ...section, section_type: "body" } };
      if (face.kind === "insert") return { thumbnailUrl: "", pageIndex: face.back ? -1 : 0, isColor: true, section, color: face.color };
      const doc = documents.find((d) => d.id === section.document_id);
      const raw = Array.isArray(doc == null ? void 0 : doc.thumbnail_urls) ? doc.thumbnail_urls[face.page] : "";
      return { thumbnailUrl: typeof raw === "string" ? raw : (raw == null ? void 0 : raw.path) ?? (raw == null ? void 0 : raw.url) ?? "", pageIndex: face.page, isColor: section.is_color, section, filePath: doc ? getProcessedPdfPath(doc) : null };
    });
  }
  const forceDuplex = productType === "saddle_stitched";
  const rightStartBlanks = rightStarts && isBound && !forceDuplex ? rightHandStartBlanks(sections, documents, productType === "ring_binder") : /* @__PURE__ */ new Set();
  const bodySections = sections.filter(
    (s) => s.section_type !== "tab" && s.section_type !== "insert"
  );
  const anchoredSections = sections.filter(
    (s) => s.section_type === "tab" || s.section_type === "insert"
  );
  const anchorMap = /* @__PURE__ */ new Map();
  for (const s of anchoredSections) {
    const anchor = s.page_range_start ?? 0;
    const list = anchorMap.get(anchor) || [];
    list.push(s);
    anchorMap.set(anchor, list);
  }
  const result = [];
  let pageNum = 0;
  let pending = [];
  const emitDivider = (item) => {
    if (item.section_type === "tab") {
      result.push({
        thumbnailUrl: "",
        pageIndex: 0,
        isColor: true,
        section: item,
        label: item.label || void 0,
        color: item.color || void 0
      });
      result.push({
        thumbnailUrl: "",
        pageIndex: -1,
        isColor: true,
        section: item,
        label: item.label || void 0,
        color: item.color || void 0
      });
    } else if (item.section_type === "insert") {
      const insertColor = item.color || "white";
      result.push({
        thumbnailUrl: "",
        pageIndex: 0,
        isColor: true,
        section: item,
        color: insertColor
      });
      result.push({
        thumbnailUrl: "",
        pageIndex: -1,
        isColor: true,
        section: item,
        color: insertColor
      });
    }
  };
  const tryFlush = () => {
    if (pending.length === 0) return;
    if (!isBound || result.length % 2 === 0) {
      for (const item of pending) emitDivider(item);
      pending = [];
    }
  };
  const sortedDocs = [...documents].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
  );
  let bodyIdx = 0;
  for (let bIdx = 0; bIdx < bodySections.length; bIdx++) {
    const section = bodySections[bIdx];
    let doc = section.document_id ? documents.find((d) => d.id === section.document_id) : void 0;
    if (!doc) {
      doc = sortedDocs[bodyIdx] ?? sortedDocs[0];
    }
    bodyIdx++;
    if (!doc) continue;
    const rawThumbs = Array.isArray(doc.thumbnail_urls) ? doc.thumbnail_urls : [];
    const thumbnails = rawThumbs.map(
      (t) => typeof t === "string" ? t : (t == null ? void 0 : t.path) || (t == null ? void 0 : t.url) || ""
    );
    const pageCount = doc.page_count ?? thumbnails.length;
    const rangeStart = section.page_range_start ?? 0;
    const rangeEnd = section.page_range_end ?? pageCount - 1;
    const boundedEnd = Math.min(rangeEnd, pageCount - 1);
    const selectedPageCount = Math.max(0, boundedEnd - rangeStart + 1);
    const nextSection = bodySections[bIdx + 1];
    const isCoverSection = section.section_type === "front_cover" || section.section_type === "back_cover";
    const isSimplexCover = isBound && isCoverSection && !section.is_duplex && selectedPageCount === 1;
    if (isSimplexCover && section.section_type === "back_cover") {
      result.push({
        thumbnailUrl: "",
        pageIndex: -1,
        isColor: true,
        section
      });
    }
    if (rightStartBlanks.has(section.id)) {
      result.push({ thumbnailUrl: "", pageIndex: -1, isColor: false, section });
    }
    for (let i = rangeStart; i <= boundedEnd; i++) {
      pageNum++;
      tryFlush();
      result.push({
        thumbnailUrl: thumbnails[i] ?? "",
        pageIndex: i,
        isColor: section.is_color,
        filePath: getProcessedPdfPath(doc),
        section
      });
      const isLastPageOfDoc = i === boundedEnd || i === pageCount - 1;
      let nextDoc;
      if (nextSection) {
        nextDoc = nextSection.document_id ? documents.find((d) => d.id === nextSection.document_id) : sortedDocs[bodyIdx] ?? sortedDocs[0];
      }
      const nextIsDifferentDoc = isLastPageOfDoc && !!nextDoc && nextDoc.id !== doc.id;
      const isFinalBodyPage = isLastPageOfDoc && !nextSection;
      const anchored = anchorMap.get(pageNum);
      if (anchored) pending.push(...anchored);
      const hasPendingDivider = pending.length > 0;
      if (!section.is_duplex && !forceDuplex && !isCoverSection) {
        const skipBlankBack = productType !== "ring_binder" && (nextIsDifferentDoc || isFinalBodyPage) && !hasPendingDivider;
        if (!skipBlankBack) {
          result.push({
            thumbnailUrl: "",
            pageIndex: -1,
            isColor: section.is_color,
            section
          });
        }
      }
      tryFlush();
    }
    if (isSimplexCover && section.section_type === "front_cover") {
      result.push({
        thumbnailUrl: "",
        pageIndex: -1,
        isColor: true,
        section
      });
    }
  }
  for (const item of pending) emitDivider(item);
  if (productType === "saddle_stitched") {
    const isCoverFace = (r) => {
      var _a, _b;
      return ((_a = r.section) == null ? void 0 : _a.section_type) === "front_cover" || ((_b = r.section) == null ? void 0 : _b.section_type) === "back_cover";
    };
    let lastBodyIdx = -1;
    let bodyCount = 0;
    result.forEach((r, i) => {
      if (isCoverFace(r)) return;
      bodyCount++;
      lastBodyIdx = i;
    });
    const remainder = bodyCount % 4;
    if (bodyCount > 0 && remainder !== 0) {
      const blanks = Array.from({ length: 4 - remainder }, () => ({
        thumbnailUrl: "",
        pageIndex: -1,
        isColor: true
      }));
      result.splice(lastBodyIdx + 1, 0, ...blanks);
    }
  }
  return result;
}
function buildPreviewSnapshot(input) {
  var _a;
  const { productType, selectedOptions, productOptions, sections, documents, scaleMode } = input;
  const isBound = BOUND_TYPES.has(productType);
  const effects = resolveEffects(selectedOptions, productOptions);
  const bodyIds = new Set(sections.filter((s) => s.section_type === "body" && s.document_id).map((s) => s.document_id));
  const sizingDocs = productType === "perfect_bound" && bodyIds.size ? [...documents.filter((d) => bodyIds.has(d.id)), ...documents.filter((d) => !bodyIds.has(d.id))] : documents;
  const bindingEdge = resolveBindingEdge(selectedOptions, productOptions, sizingDocs);
  const bindingArt = selectedBindingArt(selectedOptions, productOptions);
  const sortedSections = sortSectionsByRole(sections);
  const pages = buildPageSequence(sortedSections, documents, isBound, productType, input.productFamilySlug === "presentations");
  const fp = [...pages];
  const roles = fp.map((p) => {
    var _a2, _b, _c, _d, _e, _f;
    if (p.pageIndex === -1 && ((_a2 = p.section) == null ? void 0 : _a2.section_type) === "insert") return "insert_back";
    if (p.pageIndex === -1 && ((_b = p.section) == null ? void 0 : _b.section_type) === "tab") return "tab_back";
    if (p.pageIndex === -1 && p.thumbnailUrl === "") return "blank_back";
    if (((_c = p.section) == null ? void 0 : _c.section_type) === "tab") return "tab";
    if (((_d = p.section) == null ? void 0 : _d.section_type) === "insert") return "insert";
    if (((_e = p.section) == null ? void 0 : _e.section_type) === "front_cover") return "front_cover";
    if (((_f = p.section) == null ? void 0 : _f.section_type) === "back_cover") return "back_cover";
    return "body";
  });
  const isPvcOption = effects.frontCover && ["clear_pvc", "frosted_pvc", "matte_pvc"].includes(effects.frontCover);
  const isPvc = isBound && isPvcOption && fp.length > 0;
  if (isPvc && fp.length > 0) {
    const frontSource = fp[0];
    fp.unshift({
      thumbnailUrl: (frontSource == null ? void 0 : frontSource.thumbnailUrl) ?? "",
      pageIndex: (frontSource == null ? void 0 : frontSource.pageIndex) ?? 0,
      isColor: (frontSource == null ? void 0 : frontSource.isColor) ?? true,
      filePath: (frontSource == null ? void 0 : frontSource.filePath) ?? null
    });
    roles.unshift("pvc_cover_front");
    fp.splice(1, 0, { thumbnailUrl: "", pageIndex: 0, isColor: true });
    roles.splice(1, 0, "pvc_cover_back");
  }
  const isRingBinder = productType === "ring_binder";
  let pocketCoverThumbnail;
  if (isRingBinder && roles[0] === "front_cover") {
    pocketCoverThumbnail = ((_a = fp[0]) == null ? void 0 : _a.thumbnailUrl) || void 0;
    fp.splice(0, 1);
    roles.splice(0, 1);
    if (roles[0] === "blank_back") {
      fp.splice(0, 1);
      roles.splice(0, 1);
    }
  }
  const hasBackCover = isBound && effects.backCover && effects.backCover !== "none";
  const skipBackCoverCard = isRingBinder;
  if (isBound && !skipBackCoverCard) {
    if (hasBackCover) {
      if (fp.length % 2 !== 0) {
        fp.push({ thumbnailUrl: "", pageIndex: 0, isColor: true });
        roles.push("inside_back_blank");
      }
      fp.push({ thumbnailUrl: "", pageIndex: 0, isColor: true });
      roles.push("inside_back_cover_card");
      fp.push({ thumbnailUrl: "", pageIndex: 0, isColor: true });
      roles.push("back_cover_card");
    } else if (fp.length % 2 !== 0) {
      fp.push({ thumbnailUrl: "", pageIndex: 0, isColor: true });
      roles.push("inside_back_blank");
    }
  }
  const tabFaceIndices = roles.map((r, i) => r === "tab" || r === "tab_back" ? i : -1).filter((i) => i >= 0);
  const tabPairs = [];
  for (let i = 0; i + 1 < tabFaceIndices.length; i += 2) {
    tabPairs.push([tabFaceIndices[i], tabFaceIndices[i + 1]]);
  }
  tabPairs.forEach(([frontIdx, backIdx], tabIdx) => {
    var _a2;
    const front = fp[frontIdx];
    const existing = ((front == null ? void 0 : front.color) || "").trim().toLowerCase();
    const isMulti = !existing || existing === "multi" || existing === "multicolor";
    if (!isMulti) return;
    const bankPos = (_a2 = front == null ? void 0 : front.section) == null ? void 0 : _a2.bank_position;
    const slotIdx = (bankPos != null ? bankPos - 1 : tabIdx) % TAB_COLORS.length;
    const hex = TAB_COLORS[slotIdx];
    if (fp[frontIdx]) fp[frontIdx] = { ...fp[frontIdx], color: hex };
    if (fp[backIdx]) fp[backIdx] = { ...fp[backIdx], color: hex };
  });
  const thumbnails = fp.map((p) => p.thumbnailUrl);
  const pdfSources = fp.map((p) => p.filePath && p.pageIndex >= 0 ? { url: p.filePath, pageNumber: p.pageIndex + 1, cacheKey: p.filePath } : null);
  const hasPdfSources = pdfSources.some((source) => source !== null);
  const colorFlags = fp.map((p) => p.isColor);
  const sectionTypes = fp.map((p) => {
    var _a2;
    return ((_a2 = p.section) == null ? void 0 : _a2.section_type) ?? "body";
  });
  const pageLabels = fp.map((p) => p.label ?? "");
  const pageColors = fp.map((p) => p.color ?? "");
  const isBusinessCards = productType === "business_cards";
  const isPoster = productType === "poster";
  const bleedScope = effects.bleed;
  const bleedFlags = roles.map((role) => {
    if (isBusinessCards) return true;
    if (isPoster) return true;
    if (["pvc_cover_front", "pvc_cover_back", "inside_back_cover_card", "back_cover_card"].includes(role))
      return true;
    if (["blank_back", "inside_back_blank"].includes(role)) return false;
    if (isRingBinder && role === "body") return false;
    if (bleedScope === "all") return true;
    if (bleedScope === "none") return false;
    if (bleedScope === "front_cover" && role === "front_cover") return true;
    if (bleedScope === "covers" && (role === "front_cover" || role === "back_cover")) return true;
    return false;
  });
  let num = 0;
  const displayPageNumbers = roles.map((role) => {
    if (NON_CONTENT_ROLES.has(role)) return null;
    num++;
    return num;
  });
  const tabPositions = [];
  const tabRoleIndices = roles.map((r, i) => r === "tab" ? i : -1).filter((i) => i >= 0);
  const tabTotal = tabRoleIndices.length;
  tabRoleIndices.forEach((pageIdx, tabIdx) => {
    var _a2;
    const page = fp[pageIdx];
    const bankPos = ((_a2 = page == null ? void 0 : page.section) == null ? void 0 : _a2.bank_position) ?? void 0;
    tabPositions.push({
      pageIndex: pageIdx,
      label: (page == null ? void 0 : page.label) || `Tab ${tabIdx + 1}`,
      tabIndex: tabIdx,
      tabTotal,
      color: (page == null ? void 0 : page.color) || "",
      bankPosition: bankPos != null ? Number(bankPos) : void 0,
      bankSize: 10
    });
  });
  const docWithSize = sizingDocs.find((d) => d.page_width_mm && d.page_height_mm);
  const docWithPdfSource = sizingDocs.find((d) => !!getProcessedPdfPath(d));
  const pdfSizeMm = resolvePdfSizeMm(docWithPdfSource ?? docWithSize);
  const trimCrop = resolveTrimCrop(docWithPdfSource ?? docWithSize);
  let pageAspectRatio = pdfSizeMm ? pdfSizeMm.widthMm / pdfSizeMm.heightMm : docWithSize && docWithSize.page_width_mm && docWithSize.page_height_mm ? Number(docWithSize.page_width_mm) / Number(docWithSize.page_height_mm) : null;
  if (pageAspectRatio === null && isBusinessCards) pageAspectRatio = 1.8;
  const roleFriendlyName = (role) => {
    switch (role) {
      case "tab":
        return "Tab Divider";
      case "tab_back":
        return "Tab Divider (Back)";
      case "insert":
        return "Insert Sheet";
      case "insert_back":
        return "Insert Sheet (Back)";
      case "blank_back":
        return "Blank (Back)";
      case "pvc_cover_front":
        return "Front Cover (PVC)";
      case "pvc_cover_back":
        return "PVC Cover (Inside)";
      case "inside_back_cover_card":
        return "Back Cover (Inside)";
      case "back_cover_card":
        return "Back Cover";
      case "inside_back_blank":
        return "Blank (Inside Back)";
      default:
        return "";
    }
  };
  const faceLabels = roles.map((r, i) => {
    const dpn = displayPageNumbers[i];
    return dpn !== null ? `Page ${dpn}` : roleFriendlyName(r);
  });
  return {
    thumbnails,
    ...hasPdfSources ? { pdfSources } : {},
    ...pdfSizeMm ? { pdfSizeMm, canvasSizeMm: pdfSizeMm } : {},
    ...scaleMode ? { scaleMode } : {},
    ...trimCrop ? { trimCrop } : {},
    product_type: productType,
    effects,
    bindingEdge,
    bindingArt,
    pageAspectRatio,
    colorFlags,
    bleedFlags,
    pageRoles: roles,
    sectionTypes,
    pageLabels,
    pageColors,
    tabPositions,
    displayPageNumbers,
    faceLabels,
    pocketCoverThumbnail
  };
}
const SLUG_TO_PREVIEW = {
  wire_bound: "wire_bound",
  comb_bound: "comb_bound",
  saddle_stitched: "saddle_stitched",
  perfect_bound: "perfect_bound",
  "perf-bound": "perfect_bound",
  "perfect-bound": "perfect_bound",
  ring_binder: "ring_binder",
  bi_fold: "bi_fold",
  tri_fold: "tri_fold",
  z_fold: "z_fold",
  gate_fold: "gate_fold",
  loose_sheets: "loose_sheets",
  poster: "poster",
  // C2: family slug aliases so post-order preview resolution matches the
  // configurator's mapping.
  posters: "poster",
  "stapled-loose-pages": "loose_sheets",
  stapled_loose_pages: "loose_sheets",
  flyers: "loose_sheets",
  brochures: "bi_fold",
  booklets: "saddle_stitched",
  "business-cards": "business_cards",
  business_cards: "business_cards"
};
const BINDING_METHOD_TO_PREVIEW = {
  comb: "comb_bound",
  spiral: "wire_bound",
  twin_loop: "wire_bound",
  wire: "wire_bound",
  ring_binder: "ring_binder",
  saddle_stitch: "saddle_stitched",
  perfect: "perfect_bound"
};
function bindingPreviewFromText(text) {
  const t = text.toLowerCase();
  if (!t) return null;
  if (t.includes("ring")) return "ring_binder";
  if (t.includes("saddle") || t.includes("stitch") || t.includes("staple")) return "saddle_stitched";
  if (t.includes("perfect")) return "perfect_bound";
  if (t.includes("comb")) return "comb_bound";
  if (t.includes("twin") || t.includes("wire-o") || t.includes("wireo")) return "wire_bound";
  if (t.includes("spiral") || t.includes("coil")) return "wire_bound";
  if (t.includes("wire")) return "wire_bound";
  return null;
}
const FOLD_KEYWORDS = [
  ["gate", "gate_fold"],
  ["z-fold", "z_fold"],
  ["z fold", "z_fold"],
  ["zfold", "z_fold"],
  ["tri", "tri_fold"],
  ["bi", "bi_fold"],
  ["half", "bi_fold"]
];
function foldPreviewFromText(text) {
  const t = text.toLowerCase();
  if (!t) return null;
  for (const [kw, type] of FOLD_KEYWORDS) {
    if (t.includes(kw)) return type;
  }
  return null;
}
const BOUND_FAMILY_FALLBACK = {
  "bound-documents": "comb_bound",
  bound_documents: "comb_bound",
  presentations: "comb_bound"
};
function inferPreviewTypeFromJob(job) {
  var _a, _b, _c, _d, _e;
  if (((_a = job.configuration) == null ? void 0 : _a.perfect_bound_cover) || ((_c = (_b = job.configuration) == null ? void 0 : _b.raw_spec) == null ? void 0 : _c.perfect_bound_cover)) return "perfect_bound";
  const snapshot = job.product_snapshot || {};
  const selectedOptions = snapshot.selected_options || [];
  const binding = selectedOptions.find(
    (o) => {
      var _a2, _b2;
      return ((_b2 = (_a2 = o == null ? void 0 : o.name) == null ? void 0 : _a2.toLowerCase) == null ? void 0 : _b2.call(_a2).includes("binding")) || (o == null ? void 0 : o.group) === "Binding";
    }
  );
  const bindingMethod = (_d = binding == null ? void 0 : binding.metadata) == null ? void 0 : _d.binding_method;
  if (bindingMethod && BINDING_METHOD_TO_PREVIEW[bindingMethod]) {
    return BINDING_METHOD_TO_PREVIEW[bindingMethod];
  }
  if (binding) {
    const fromText = bindingPreviewFromText(String(binding.slug ?? "")) || bindingPreviewFromText(String(binding.label ?? ""));
    if (fromText) return fromText;
  }
  const fold = selectedOptions.find((o) => {
    var _a2, _b2;
    return (_b2 = (_a2 = o == null ? void 0 : o.name) == null ? void 0 : _a2.toLowerCase) == null ? void 0 : _b2.call(_a2).includes("fold");
  });
  const foldType = (_e = fold == null ? void 0 : fold.metadata) == null ? void 0 : _e.fold_type;
  if (foldType && SLUG_TO_PREVIEW[foldType]) return SLUG_TO_PREVIEW[foldType];
  if (fold) {
    const fromText = foldPreviewFromText(String(fold.slug ?? "")) || foldPreviewFromText(String(fold.label ?? ""));
    if (fromText) return fromText;
  }
  const slug = (job.product_category || "").toLowerCase();
  if (SLUG_TO_PREVIEW[slug]) return SLUG_TO_PREVIEW[slug];
  if (BOUND_FAMILY_FALLBACK[slug]) return BOUND_FAMILY_FALLBACK[slug];
  return "loose_sheets";
}
function resolvePreviewType(job) {
  var _a, _b;
  const saved = (_b = (_a = job == null ? void 0 : job.configuration) == null ? void 0 : _a.preview) == null ? void 0 : _b.product_type;
  const inferred = inferPreviewTypeFromJob(job);
  if (!saved) return inferred;
  if (saved === "loose_sheets" && inferred !== "loose_sheets") return inferred;
  return saved;
}
export {
  buildJobSnapshot,
  buildPreviewSnapshot,
  resolvePreviewType
};
