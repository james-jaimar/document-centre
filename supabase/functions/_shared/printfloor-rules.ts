// Pure PrintFloor mapping rules: no Deno or browser APIs, so the edge
// functions and the admin screens resolve stages from exactly the same code.

export type FloorPart = "whole" | "cover" | "text";

export interface FloorStage {
  id: string;
  external_stage_id: string;
  name: string;
  group_name?: string | null;
  order_index: number;
  supports_parts?: boolean | null;
  is_active?: boolean | null;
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
}

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** Reads the facts the rules need from a placed job, whichever snapshot shape it has. */
export function jobFactsFromJob(job: {
  quantity?: unknown;
  product_snapshot?: any;
  production_specs?: any;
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
    hasSeparateCover: types.has("body") && (types.has("front_cover") || types.has("back_cover")),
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
  const picked = new Map<string, { stage: FloorStage; part: FloorPart; sort: number }>();

  for (const rule of rules) {
    if (!ruleMatches(rule, facts)) continue;
    const stage = stageById.get(rule.stage_id);
    if (!stage) continue;
    // A cover/text split only means something when the job has a separate cover.
    const part: FloorPart = rule.part !== "whole" && !facts.hasSeparateCover ? "whole" : rule.part;
    const key = `${stage.id}:${part}`;
    const sort = Number(rule.sort_order ?? 0);
    const existing = picked.get(key);
    if (!existing || sort < existing.sort) picked.set(key, { stage, part, sort });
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
    }));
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
  "in_production",
  "sent_to_print",
  "qa",
  "ready",
  "dispatched",
  "completed",
];

/** Statuses a factory update is allowed to set here. Dispatch stays with staff. */
export const FLOOR_SETTABLE_STATUSES = ["in_production", "sent_to_print", "qa", "ready"];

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
