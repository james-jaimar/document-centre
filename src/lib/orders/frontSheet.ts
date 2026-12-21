/**
 * Clear front sheet add-on (acetate / PVC laid over the front cover).
 *
 * A separate choice from "Covers" so a printed or card cover can still carry
 * a clear sheet in front of it. Covers that already ship with a clear front
 * make the add-on redundant: it is hidden, never charged and never drawn twice.
 * Pure helpers shared by pricing, weight, the options panel and the preview.
 */
import { isStructuredValues, type StructuredOptionValue } from "@/lib/productOptionTypes";

export const FRONT_SHEET_OPTION = "Clear Front Sheet";
export const FRONT_SHEET_CATEGORY = "front_sheet";

export type ClearFrontMaterial = "clear_pvc" | "matte_pvc" | "frosted_pvc";
const CLEAR_MATERIALS: readonly string[] = ["clear_pvc", "matte_pvc", "frosted_pvc"];

type Meta = Record<string, unknown> | null | undefined;
type OptionLike = { name: string; values: unknown };

const asMaterial = (v: unknown): ClearFrontMaterial | null =>
  typeof v === "string" && CLEAR_MATERIALS.includes(v) ? (v as ClearFrontMaterial) : null;

/** Material of a chosen front-sheet value, or null for "none" / other options. */
export const frontSheetMaterial = (meta: Meta): ClearFrontMaterial | null => asMaterial(meta?.front_sheet);

/** True when the chosen Covers value already has a clear front. */
export const coverHasClearFront = (coverMeta: Meta): boolean => asMaterial(coverMeta?.front) !== null;

function selectedMeta(option: OptionLike, selected: Record<string, unknown>): Meta {
  if (!isStructuredValues(option.values as any)) return null;
  const key = Object.keys(selected).find((k) => k.toLowerCase() === option.name.toLowerCase());
  const slug = key ? selected[key] : null;
  if (typeof slug !== "string" || !slug) return null;
  const value = (option.values as StructuredOptionValue[]).find((v) => v.slug === slug);
  return (value?.metadata as Meta) ?? null;
}

/** Metadata of the chosen Covers value. */
export function selectedCoverMeta(options: OptionLike[], selected: Record<string, unknown>): Meta {
  const covers = options.find((o) => o.name.trim().toLowerCase() === "covers");
  return covers ? selectedMeta(covers, selected) : null;
}

/** The clear front sheet that will actually be supplied, or null. */
export function activeFrontSheet(options: OptionLike[], selected: Record<string, unknown>): ClearFrontMaterial | null {
  if (coverHasClearFront(selectedCoverMeta(options, selected))) return null;
  for (const option of options) {
    const material = frontSheetMaterial(selectedMeta(option, selected));
    if (material) return material;
  }
  return null;
}

/** True for a front-sheet value that must not be charged because the cover already has a clear front. */
export function frontSheetIsRedundant(valueMeta: Meta, options: OptionLike[], selected: Record<string, unknown>): boolean {
  return frontSheetMaterial(valueMeta) !== null && coverHasClearFront(selectedCoverMeta(options, selected));
}

/** True when an option offers clear front sheets (by its catalogue category or its values). */
export function isFrontSheetOption(option: OptionLike & { source_filter?: unknown }): boolean {
  if ((option.source_filter as { category?: string } | null)?.category === FRONT_SHEET_CATEGORY) return true;
  if (!isStructuredValues(option.values as any)) return false;
  return (option.values as StructuredOptionValue[]).some((v) => frontSheetMaterial(v.metadata as Meta) !== null);
}

/** The "no front sheet" value of a front-sheet option, if it has one. */
export function frontSheetNoneSlug(option: OptionLike): string | null {
  if (!isStructuredValues(option.values as any)) return null;
  const none = (option.values as StructuredOptionValue[]).find(
    (v) => frontSheetMaterial(v.metadata as Meta) === null,
  );
  return none?.slug ?? null;
}
