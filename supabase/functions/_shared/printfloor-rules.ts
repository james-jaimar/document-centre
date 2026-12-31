// Pure PrintFloor mapping rules: no Deno or browser APIs, so the edge
// functions and the admin screens resolve stages from exactly the same code.

export type FloorPart = "whole" | "cover" | "text";

/** One option of a factory stage, e.g. "Matt Film Lamination 2 sides". */
export interface FloorSpec {
  id: string;
  name: string;
  speed_per_hour?: number | null;
  setup_minutes?: number | null;
  speed_unit?: string | null;
}

export interface FloorStage {
  id: string;
  external_stage_id: string;
  name: string;
  group_name?: string | null;
  order_index: number;
  supports_parts?: boolean | null;
  is_active?: boolean | null;
  specifications?: FloorSpec[] | null;
}

export interface FloorRule {
  id: string;
  match_type: "always" | "product" | "option";
  product_family_id?: string | null;
  option_name?: string | null;
  option_value?: string | null;
  /** How option_value is compared: the whole value, or just part of it. */
  value_match?: "exact" | "contains" | null;
  stage_id: string;
  part: FloorPart;
  /** The stage option this rule asks for; left out when the factory should choose. */
  specification_id?: string | null;
  sort_order?: number | null;
  is_active?: boolean | null;
}

export interface JobOption {
  name: string;
  slug: string;
  label: string;
}

export interface JobFacts {
  productFamilyId: string | null;
  options: JobOption[];
  /** True only when the job has a cover that is produced separately from its inside pages. */
  hasSeparateCover: boolean;
  quantity: number;
}

export interface ResolvedStage {
  sequence: number;
  stage_id: string;
  stage_name: string;
  group: string | null;
  part: FloorPart;
  quantity: number;
  specification_id: string | null;
  specification_name: string | null;
}

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** Reads the facts the rules need from a placed job, whichever snapshot shape it has. */
export function jobFactsFromJob(job: {
  quantity?: unknown;
  product_snapshot?: any;
  production_specs?: any;
  configuration?: any;
}): JobFacts {
  const snapshot = job.product_snapshot ?? {};
  const rawOptions: any[] = Array.isArray(snapshot.selected_options) ? snapshot.selected_options : [];
  const sections: any[] = Array.isArray(snapshot.sections) && snapshot.sections.length
    ? snapshot.sections
    : Array.isArray(job.production_specs?.sections) ? job.production_specs.sections : [];
  const types = new Set(sections.map((s) => norm(s?.section_type)));
  return {
    productFamilyId: snapshot.product_family_id ?? snapshot.product_family?.id ?? null,
    options: rawOptions
      .filter((o) => o && (o.name || o.group))
      .map((o) => ({
        name: String(o.name ?? o.group ?? ""),
        slug: String(o.slug ?? ""),
        label: String(o.label ?? ""),
      })),
    hasSeparateCover: hasWrapCover(job) ||
      (types.has("body") && (types.has("front_cover") || types.has("back_cover"))),
    quantity: Number(job.quantity ?? 0) || 0,
  };
}

function ruleMatches(rule: FloorRule, facts: JobFacts): boolean {
  if (rule.is_active === false) return false;
  // Any rule may be limited to one product.
  if (rule.product_family_id && rule.product_family_id !== facts.productFamilyId) return false;
  if (rule.match_type === "always") return true;
  if (rule.match_type === "product") return !!rule.product_family_id;
  if (rule.match_type === "option") {
    const name = norm(rule.option_name);
    if (!name) return false;
    const value = norm(rule.option_value);
    const contains = rule.value_match === "contains";
    return facts.options.some(
      (o) =>
        norm(o.name) === name &&
        (!value ||
          (contains
            ? norm(o.slug).includes(value) || norm(o.label).includes(value)
            : norm(o.slug) === value || norm(o.label) === value)),
    );
  }
  return false;
}

const PART_ORDER: Record<FloorPart, number> = { cover: 0, text: 1, whole: 2 };

/**
 * Turns a job into its ordered factory stages. Stages run in the factory's
 * own stage order, so mapping only ever says WHICH stages a job needs.
 */
export function resolveFloorStages(
  facts: JobFacts,
  rules: FloorRule[],
  stages: FloorStage[],
): ResolvedStage[] {
  const stageById = new Map(stages.filter((s) => s.is_active !== false).map((s) => [s.id, s]));
  const picked = new Map<string, { stage: FloorStage; part: FloorPart; sort: number; spec: FloorSpec | null }>();

  for (const rule of rules) {
    if (!ruleMatches(rule, facts)) continue;
    const stage = stageById.get(rule.stage_id);
    if (!stage) continue;
    // A cover/text split only means something when the job has a separate cover.
    const part: FloorPart = rule.part !== "whole" && !facts.hasSeparateCover ? "whole" : rule.part;
    const key = `${stage.id}:${part}`;
    const sort = Number(rule.sort_order ?? 0);
    // An option the factory has since removed is left out, so the factory chooses.
    const spec = rule.specification_id
      ? (stage.specifications ?? []).find((s) => s.id === rule.specification_id) ?? null
      : null;
    const existing = picked.get(key);
    // A rule that names an option is more exact than one that only names the stage.
    const better = !existing || (!!spec && !existing.spec) || (!!spec === !!existing.spec && sort < existing.sort);
    if (better) picked.set(key, { stage, part, sort, spec });
  }

  // "Whole job" already covers both parts of the same stage.
  for (const { stage, part } of [...picked.values()]) {
    if (part === "whole") {
      picked.delete(`${stage.id}:cover`);
      picked.delete(`${stage.id}:text`);
    }
  }

  return [...picked.values()]
    .sort(
      (a, b) =>
        a.stage.order_index - b.stage.order_index ||
        a.sort - b.sort ||
        PART_ORDER[a.part] - PART_ORDER[b.part] ||
        a.stage.name.localeCompare(b.stage.name),
    )
    .map((p, i) => ({
      sequence: i + 1,
      stage_id: p.stage.external_stage_id,
      stage_name: p.stage.name,
      group: p.stage.group_name ?? null,
      part: p.part,
      quantity: facts.quantity,
      specification_id: p.spec?.id ?? null,
      specification_name: p.spec?.name ?? null,
    }));
}

/** A perfect-bound wrap cover is kept apart from the inside-page sections. */
function hasWrapCover(job: { configuration?: any }): boolean {
  const cover = job.configuration?.perfect_bound_cover;
  return !!cover && typeof cover === "object";
}

const wholeNumber = (v: unknown): number | null => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? n : null;
};
const clip = (v: unknown, max: number): string | null => {
  const s = v == null ? "" : String(v).trim();
  return s ? s.slice(0, max) : null;
};
const flat = (v: unknown) => norm(v).replace(/[-_]+/g, " ");
const isCoverType = (type: unknown) => norm(type).includes("cover");

export interface FloorSection {
  section_type: string | null;
  label: string | null;
  page_count: number | null;
  page_range_start: number | null;
  page_range_end: number | null;
  is_color: boolean | null;
  is_duplex: boolean | null;
  lamination: string | null;
  paper_stock: string | null;
  paper_weight_gsm: number | null;
  /** Finished pieces per press sheet, known once the part has been imposed. */
  n_up: number | null;
}

export interface FloorJobShape {
  page_count: number | null;
  n_up: number | null;
  sections: FloorSection[];
}

/**
 * The sheet facts the factory needs to count press sheets: every section with
 * its pages, colour, sides and how many up it was imposed.
 */
export function floorJobShape(job: {
  product_snapshot?: any;
  production_specs?: any;
  configuration?: any;
  imposed_components?: any;
}): FloorJobShape {
  const snapshot = job.product_snapshot ?? {};
  const specs = job.production_specs ?? {};
  const raw: any[] = Array.isArray(snapshot.sections) && snapshot.sections.length
    ? snapshot.sections
    : Array.isArray(specs.sections) ? specs.sections : [];
  const docs: any[] = Array.isArray(specs.documents) && specs.documents.length
    ? specs.documents
    : Array.isArray(snapshot.documents) ? snapshot.documents : [];
  const imposed: any[] = (Array.isArray(job.imposed_components) ? job.imposed_components : [])
    .filter((c) => c && wholeNumber(c.n_up));

  const nUpFor = (cover: boolean): number | null => {
    const mine = imposed.filter((c) => {
      const name = norm(c.component);
      if (name.includes("cover")) return cover;
      if (name.includes("body") || name.includes("text")) return !cover;
      return true;
    });
    return mine.length ? Math.min(...mine.map((c) => wholeNumber(c.n_up) as number)) : null;
  };

  const sections: FloorSection[] = raw.filter((s) => s && typeof s === "object").slice(0, 200).map((s) => {
    const start = wholeNumber(s.page_range_start);
    const end = wholeNumber(s.page_range_end);
    const doc = s.asset_id ? docs.find((d) => d?.backend_asset_id && d.backend_asset_id === s.asset_id) : null;
    const pages = start && end && end >= start
      ? end - start + 1
      : wholeNumber(doc?.page_count) ?? (raw.length === 1 && docs.length === 1 ? wholeNumber(docs[0]?.page_count) : null);
    return {
      section_type: clip(s.section_type, 100),
      label: clip(s.label, 200),
      page_count: pages,
      page_range_start: start,
      page_range_end: end,
      is_color: typeof s.is_color === "boolean" ? s.is_color : null,
      is_duplex: typeof s.is_duplex === "boolean" ? s.is_duplex : null,
      lamination: clip(s.lamination, 200),
      paper_stock: clip(s.paper_stock, 200),
      paper_weight_gsm: Number.isFinite(Number(s.paper_weight_gsm)) && Number(s.paper_weight_gsm) > 0
        ? Number(s.paper_weight_gsm) : null,
      n_up: nUpFor(isCoverType(s.section_type)),
    };
  });

  // The wrap cover of a perfect-bound book is one sheet per copy; its page
  // count is left out so the factory counts it as a single sheet.
  if (hasWrapCover(job) && !sections.some((s) => isCoverType(s.section_type))) {
    const options: any[] = Array.isArray(snapshot.selected_options) ? snapshot.selected_options : [];
    const printing = options.find((o) => /cover\s*print/.test(flat(`${o?.name} ${o?.group}`)));
    const words = flat(`${printing?.label} ${printing?.slug}`);
    sections.unshift({
      section_type: "cover",
      label: "Cover",
      page_count: null,
      page_range_start: null,
      page_range_end: null,
      is_color: printing ? !/\b(black|mono|greyscale|grayscale)\b/.test(words) : true,
      is_duplex: printing ? /\b(2|two|both|double)\s*sided?s?\b/.test(words) : false,
      lamination: null,
      paper_stock: null,
      paper_weight_gsm: null,
      n_up: nUpFor(true),
    });
  }

  const docPages = docs.reduce((sum, d) => sum + (wholeNumber(d?.page_count) ?? 0), 0);
  const sectionPages = sections.reduce((sum, s) => sum + (s.page_count ?? 0), 0);
  return {
    page_count: wholeNumber(docPages) ?? wholeNumber(sectionPages),
    n_up: imposed.length ? Math.min(...imposed.map((c) => wholeNumber(c.n_up) as number)) : null,
    sections,
  };
}

/**
 * The details sent with one chosen option: whatever the product carries, plus
 * the finish, sides, scope and bleed that can be read from its wording.
 * A value the product already states is never overwritten.
 */
export function floorOptionDetails(op: {
  name?: unknown;
  group?: unknown;
  label?: unknown;
  slug?: unknown;
  metadata?: unknown;
}): Record<string, unknown> {
  const details: Record<string, unknown> =
    op.metadata && typeof op.metadata === "object" && !Array.isArray(op.metadata)
      ? { ...(op.metadata as Record<string, unknown>) }
      : {};
  const title = flat(`${op.name ?? ""} ${op.group ?? ""}`);
  const value = flat(`${op.label ?? ""} ${op.slug ?? ""}`);
  const none = /^(no|none|not|without)\b/.test(flat(op.label)) || /\bnone\b/.test(flat(op.slug));

  if (/\blam(ination|inated|inating|inate)?\b/.test(`${title} ${value}`) && !none) {
    if (details.finish === undefined) {
      if (/soft\s*touch/.test(value)) details.finish = "soft_touch";
      else if (/gloss/.test(value)) details.finish = "gloss";
      else if (/\bmatte?\b/.test(value)) details.finish = "matt";
    }
    if (details.both_sides === undefined) {
      if (/\b(ds|(2|two|both|double)\s*sided?s?)\b/.test(value)) details.both_sides = true;
      else if (/\b(ss|(1|one|single)\s*sided?s?)\b/.test(value)) details.both_sides = false;
    }
  }
  if (details.bleed === undefined && /print to edge|\bbleed\b/.test(`${title} ${value}`)) {
    details.bleed = !none;
  }
  if (details.scope === undefined && /\bcovers?\b/.test(title)) details.scope = "covers";
  return details;
}

export interface FloorProductLink {
  product_family_id: string;
  floor_code: string;
  use_floor_workflow: boolean;
}

export interface FloorPlan {
  /** preset: the factory's own workflow for this product code; stages: sent with the order; none: nothing to send. */
  mode: "preset" | "stages" | "none";
  sku: string | null;
  stages: ResolvedStage[];
}

/**
 * How one job goes to the factory. A product linked to a factory product
 * code with "use the factory's workflow" sends no stages, because the
 * factory only applies its preset when none are sent.
 */
export function planForJob(
  facts: JobFacts,
  rules: FloorRule[],
  stages: FloorStage[],
  links: FloorProductLink[],
): FloorPlan {
  const link = facts.productFamilyId
    ? links.find((l) => l.product_family_id === facts.productFamilyId) ?? null
    : null;
  const sku = link?.floor_code?.trim() || null;
  if (sku && link!.use_floor_workflow) return { mode: "preset", sku, stages: [] };
  const resolved = resolveFloorStages(facts, rules, stages);
  return { mode: resolved.length ? "stages" : "none", sku, stages: resolved };
}

/** Job statuses, earliest first (mirrors order-engine). */
export const JOB_STATUS_ORDER = [
  "draft",
  "submitted",
  "under_review",
  "approved_for_production",
  "repro",
  "in_production",
  "sent_to_print",
  "finishing",
  "qa",
  "ready",
  "dispatched",
  "completed",
];

/** Statuses a factory update is allowed to set here. Dispatch stays with staff. */
export const FLOOR_SETTABLE_STATUSES = ["repro", "in_production", "sent_to_print", "finishing", "qa", "ready"];

/**
 * A factory update may only move a job forward, only once it is in
 * production, and never past "ready".
 */
export function nextJobStatus(current: string | null | undefined, target: string | null | undefined): string | null {
  if (!target || !FLOOR_SETTABLE_STATUSES.includes(target)) return null;
  const from = JOB_STATUS_ORDER.indexOf(String(current ?? ""));
  const to = JOB_STATUS_ORDER.indexOf(target);
  if (from < JOB_STATUS_ORDER.indexOf("approved_for_production")) return null;
  if (from >= JOB_STATUS_ORDER.indexOf("ready")) return null;
  return to > from ? target : null;
}

/** PrintFloor addresses must be public https URLs. */
export function endpointUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Enter a full web address starting with https://";
  }
  if (url.protocol !== "https:") return "The address must start with https://";
  if (url.username || url.password) return "The address must not contain a username or password";
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.includes(":") ||
    !host.includes(".")
  ) {
    return "The address must be a public website address";
  }
  return null;
}

export interface FloorEvent {
  type: "stage_event" | "job_event";
  stage_id?: string | null;
  stage_name?: string | null;
  part?: string | null;
  status: string;
  at: string;
}

/** Latest known state of each factory stage, folded from every update received. */
export function foldProgress(events: FloorEvent[]) {
  const rows = new Map<string, { stage_id: string; stage_name: string | null; part: string; status: string; at: string }>();
  for (const e of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    if (e.type !== "stage_event" || !e.stage_id) continue;
    const part = e.part || "whole";
    rows.set(`${e.stage_id}:${part}`, {
      stage_id: e.stage_id,
      stage_name: e.stage_name ?? null,
      part,
      status: e.status,
      at: e.at,
    });
  }
  return [...rows.values()];
}
