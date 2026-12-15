import { describe, expect, it } from "vitest";
import {
  endpointUrlProblem,
  floorJobShape,
  floorOptionDetails,
  foldProgress,
  jobFactsFromJob,
  nextJobStatus,
  planForJob,
  resolveFloorStages,
  type FloorRule,
  type FloorStage,
} from "../../supabase/functions/_shared/printfloor-rules";

const stage = (id: string, name: string, order_index: number): FloorStage => ({
  id,
  external_stage_id: `ext-${id}`,
  name,
  group_name: null,
  order_index,
  is_active: true,
});

const stages = [
  stage("dtp", "DTP", 1),
  stage("print-cover", "Printing - 7900", 2),
  stage("print-text", "Printing - HP 12000", 3),
  stage("lam", "Matt Lamination", 4),
  stage("bind", "Perfect Binding", 5),
  stage("trim", "Trimming", 6),
  stage("pack", "Packaging", 7),
];

const rule = (r: Partial<FloorRule> & Pick<FloorRule, "id" | "match_type" | "stage_id">): FloorRule => ({
  part: "whole",
  sort_order: 0,
  is_active: true,
  ...r,
});

const BOOK = "family-book";
const FLYER = "family-flyer";

const rules: FloorRule[] = [
  rule({ id: "r1", match_type: "always", stage_id: "pack" }),
  rule({ id: "r2", match_type: "always", stage_id: "dtp" }),
  rule({ id: "r3", match_type: "product", product_family_id: BOOK, stage_id: "print-cover", part: "cover" }),
  rule({ id: "r4", match_type: "product", product_family_id: BOOK, stage_id: "print-text", part: "text" }),
  rule({ id: "r5", match_type: "product", product_family_id: BOOK, stage_id: "bind" }),
  rule({ id: "r6", match_type: "product", product_family_id: FLYER, stage_id: "print-text" }),
  rule({ id: "r7", match_type: "option", option_name: "Cover Lamination", option_value: "lam-matt", stage_id: "lam", part: "cover" }),
  rule({ id: "r8", match_type: "always", stage_id: "trim" }),
];

const bookJob = (lamination: string) =>
  jobFactsFromJob({
    quantity: 100,
    product_snapshot: {
      product_family: { id: BOOK },
      selected_options: [{ name: "Cover Lamination", slug: lamination, label: "x" }],
      sections: [{ section_type: "front_cover" }, { section_type: "body" }, { section_type: "back_cover" }],
    },
  });

describe("PrintFloor stage mapping", () => {
  it("builds a book's stages in the factory's own order, split by cover and text", () => {
    const out = resolveFloorStages(bookJob("lam-matt"), rules, stages);
    expect(out.map((s) => `${s.stage_name}/${s.part}`)).toEqual([
      "DTP/whole",
      "Printing - 7900/cover",
      "Printing - HP 12000/text",
      "Matt Lamination/cover",
      "Perfect Binding/whole",
      "Trimming/whole",
      "Packaging/whole",
    ]);
    expect(out.map((s) => s.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(out.every((s) => s.quantity === 100)).toBe(true);
    expect(out[1].stage_id).toBe("ext-print-cover");
  });

  it("only adds a finishing stage when that option value was chosen", () => {
    const out = resolveFloorStages(bookJob("lam-none"), rules, stages);
    expect(out.some((s) => s.stage_name === "Matt Lamination")).toBe(false);
  });

  it("treats a cover rule as the whole job when there is no separate cover", () => {
    const flyer = jobFactsFromJob({
      quantity: 500,
      product_snapshot: {
        product_family_id: FLYER,
        selected_options: [{ name: "cover lamination", slug: "LAM-MATT", label: "Matt" }],
        sections: [{ section_type: "front_cover" }, { section_type: "back_cover" }],
      },
    });
    const out = resolveFloorStages(flyer, rules, stages);
    expect(out.map((s) => `${s.stage_name}/${s.part}`)).toEqual([
      "DTP/whole",
      "Printing - HP 12000/whole",
      "Matt Lamination/whole",
      "Trimming/whole",
      "Packaging/whole",
    ]);
  });

  it("ignores switched-off rules and stages and never repeats a stage", () => {
    const out = resolveFloorStages(
      bookJob("lam-matt"),
      [
        ...rules,
        rule({ id: "dup", match_type: "always", stage_id: "bind" }),
        rule({ id: "off", match_type: "always", stage_id: "lam", is_active: false }),
      ],
      stages.map((s) => (s.id === "trim" ? { ...s, is_active: false } : s)),
    );
    expect(out.filter((s) => s.stage_name === "Perfect Binding")).toHaveLength(1);
    expect(out.some((s) => s.stage_name === "Trimming")).toBe(false);
  });
});

describe("PrintFloor status updates", () => {
  it("only moves a job forward, only in production, never past ready", () => {
    expect(nextJobStatus("approved_for_production", "in_production")).toBe("in_production");
    expect(nextJobStatus("in_production", "ready")).toBe("ready");
    expect(nextJobStatus("qa", "in_production")).toBeNull();
    expect(nextJobStatus("ready", "ready")).toBeNull();
    expect(nextJobStatus("under_review", "in_production")).toBeNull();
    expect(nextJobStatus("cancelled", "in_production")).toBeNull();
    expect(nextJobStatus("dispatched", "ready")).toBeNull();
    expect(nextJobStatus("in_production", "dispatched")).toBeNull();
  });

  it("keeps the latest state of each stage and part", () => {
    const out = foldProgress([
      { type: "stage_event", stage_id: "s1", stage_name: "Printing", part: "cover", status: "completed", at: "2026-01-01T10:00:00Z" },
      { type: "stage_event", stage_id: "s1", stage_name: "Printing", part: "cover", status: "started", at: "2026-01-01T09:00:00Z" },
      { type: "stage_event", stage_id: "s1", stage_name: "Printing", part: "text", status: "started", at: "2026-01-01T09:30:00Z" },
      { type: "job_event", status: "completed", at: "2026-01-02T09:30:00Z" },
    ]);
    expect(out).toEqual([
      { stage_id: "s1", stage_name: "Printing", part: "cover", status: "completed", at: "2026-01-01T10:00:00Z" },
      { stage_id: "s1", stage_name: "Printing", part: "text", status: "started", at: "2026-01-01T09:30:00Z" },
    ]);
  });
});

describe("PrintFloor address check", () => {
  it("accepts only public https addresses", () => {
    expect(endpointUrlProblem("https://abc.supabase.co/functions/v1/printshop-bridge")).toBeNull();
    expect(endpointUrlProblem("http://abc.supabase.co/x")).not.toBeNull();
    expect(endpointUrlProblem("https://localhost/x")).not.toBeNull();
    expect(endpointUrlProblem("https://10.0.0.5/x")).not.toBeNull();
    expect(endpointUrlProblem("https://user:pw@abc.supabase.co/x")).not.toBeNull();
    expect(endpointUrlProblem("not a url")).not.toBeNull();
  });
});

describe("PrintFloor option matching by part of a value", () => {
  const facts = {
    productFamilyId: "family-calendar",
    options: [{ name: "Finishing Option", slug: "with Gloss lam", label: "with Gloss lam" }],
    hasSeparateCover: false,
    quantity: 100,
  };
  const lamRule = (value_match: "exact" | "contains") =>
    [rule({ id: "r", match_type: "option", option_name: "Finishing Option", option_value: "gloss lam", value_match, stage_id: "lam" })];

  it("matches when the chosen value contains the words, but not on an exact rule", () => {
    expect(resolveFloorStages(facts, lamRule("contains"), stages).map((s) => s.stage_name)).toEqual(["Matt Lamination"]);
    expect(resolveFloorStages(facts, lamRule("exact"), stages)).toEqual([]);
  });
});

describe("PrintFloor hand-off plan", () => {
  const facts = { productFamilyId: "family-cards", options: [], hasSeparateCover: false, quantity: 500 };
  const rules = [rule({ id: "always", match_type: "always", stage_id: "pack" })];

  it("sends only the factory product code when the product uses the factory's workflow", () => {
    const plan = planForJob(facts, rules, stages, [
      { product_family_id: "family-cards", floor_code: " BC-500 ", use_floor_workflow: true },
    ]);
    expect(plan).toEqual({ mode: "preset", sku: "BC-500", stages: [] });
  });

  it("sends mapped stages plus the code when the factory workflow is not used", () => {
    const plan = planForJob(facts, rules, stages, [
      { product_family_id: "family-cards", floor_code: "BC-500", use_floor_workflow: false },
    ]);
    expect(plan.mode).toBe("stages");
    expect(plan.sku).toBe("BC-500");
    expect(plan.stages.map((s) => s.stage_name)).toEqual(["Packaging"]);
  });

  it("has nothing to send when a product has no code and no matching stages", () => {
    expect(planForJob(facts, [], stages, [{ product_family_id: "other", floor_code: "X", use_floor_workflow: true }]))
      .toEqual({ mode: "none", sku: null, stages: [] });
  });
});

describe("PrintFloor stage options", () => {
  const lam: FloorStage = {
    ...stage("lam2", "Laminating", 4),
    specifications: [
      { id: "spec-matt-2", name: "Matt Film Lamination 2 sides" },
      { id: "spec-gloss-1", name: "Gloss Film Lamination 1 side" },
    ],
  };
  const facts = {
    productFamilyId: BOOK,
    options: [{ name: "Cover Lamination", slug: "lam-matt-ds", label: "Matt Both Sides" }],
    hasSeparateCover: true,
    quantity: 50,
  };

  it("sends the stage option a rule names, in preference to a rule that only names the stage", () => {
    const rules = [
      rule({ id: "a", match_type: "always", stage_id: "lam2", part: "cover" }),
      rule({ id: "b", match_type: "option", option_name: "Cover Lamination", option_value: "matt both", value_match: "contains", stage_id: "lam2", part: "cover", specification_id: "spec-matt-2", sort_order: 5 }),
    ];
    const out = resolveFloorStages(facts, rules, [lam]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ stage_name: "Laminating", part: "cover", specification_id: "spec-matt-2", specification_name: "Matt Film Lamination 2 sides" });
  });

  it("leaves the option out when the factory no longer has it", () => {
    const rules = [rule({ id: "a", match_type: "always", stage_id: "lam2", specification_id: "spec-removed" })];
    expect(resolveFloorStages(facts, rules, [lam])[0]).toMatchObject({ specification_id: null, specification_name: null });
  });
});

describe("PrintFloor sheet facts", () => {
  it("gives each section its pages, colour, sides and how many up it was imposed", () => {
    const shape = floorJobShape({
      product_snapshot: {
        sections: [
          { section_type: "body", asset_id: "doc-a", is_color: false, is_duplex: true },
          { section_type: "body", asset_id: "doc-b", is_color: true, is_duplex: true },
          { section_type: "tab", page_range_start: 4, is_color: true, is_duplex: true },
        ],
      },
      production_specs: {
        documents: [
          { backend_asset_id: "doc-a", page_count: 100 },
          { backend_asset_id: "doc-b", page_count: 8 },
        ],
      },
      imposed_components: [{ component: "body", n_up: 2 }],
    });
    expect(shape.page_count).toBe(108);
    expect(shape.n_up).toBe(2);
    expect(shape.sections.map((s) => [s.section_type, s.page_count, s.is_color, s.is_duplex, s.n_up])).toEqual([
      ["body", 100, false, true, 2],
      ["body", 8, true, true, 2],
      ["tab", null, true, true, 2],
    ]);
  });

  it("adds a perfect-bound wrap cover as its own one-sheet section and treats the job as having a separate cover", () => {
    const job = {
      quantity: 10,
      product_snapshot: {
        sections: [{ section_type: "body", asset_id: "doc-a", is_color: false, is_duplex: true }],
        selected_options: [{ name: "Cover Printing", label: "Full Colour 1 side", slug: "full-colour-1-side" }],
      },
      production_specs: { documents: [{ backend_asset_id: "doc-a", page_count: 100 }, { backend_asset_id: "cover", page_count: 1 }] },
      configuration: { perfect_bound_cover: { version: 1 } },
      imposed_components: [],
    };
    const shape = floorJobShape(job);
    expect(shape.sections[0]).toMatchObject({ section_type: "cover", page_count: null, is_color: true, is_duplex: false, n_up: null });
    expect(shape.sections[1]).toMatchObject({ section_type: "body", page_count: 100 });
    expect(shape.n_up).toBeNull();
    expect(jobFactsFromJob(job).hasSeparateCover).toBe(true);
  });

  it("never sends a page count or sheet count below one", () => {
    const shape = floorJobShape({ product_snapshot: { sections: [{ section_type: "body", page_range_start: 0, page_range_end: 0 }] }, production_specs: { documents: [] } });
    expect(shape.page_count).toBeNull();
    expect(shape.sections[0]).toMatchObject({ page_count: null, page_range_start: null, page_range_end: null });
  });
});

describe("PrintFloor option details", () => {
  it("reads finish, sides and scope from a lamination option's wording", () => {
    expect(floorOptionDetails({ name: "Cover Lamination", group: "Cover Lamination", label: "Lam Gloss Ss", slug: "lam-gloss-ss", metadata: {} }))
      .toEqual({ finish: "gloss", both_sides: false, scope: "covers" });
    expect(floorOptionDetails({ name: "Lamination", label: "Matt Both Sides", slug: "lam-matt-ds" }))
      .toEqual({ finish: "matt", both_sides: true });
  });

  it("keeps what the product already states and does not treat a paper finish as lamination", () => {
    expect(floorOptionDetails({ name: "Print to Edge", label: "None (Standard Margins)", slug: "none-standard-margins", metadata: { bleed: false } }))
      .toEqual({ bleed: false });
    expect(floorOptionDetails({ name: "Print to Edge", label: "Full Bleed", slug: "full-bleed" })).toEqual({ bleed: true });
    expect(floorOptionDetails({ name: "Paper Stock", label: "130gsm Gloss", slug: "130gsm-gloss", metadata: { weight_gsm: 130, finish: "gloss" } }))
      .toEqual({ weight_gsm: 130, finish: "gloss" });
    expect(floorOptionDetails({ name: "Cover Lamination", label: "No Lamination", slug: "none" })).toEqual({ scope: "covers" });
  });
});
