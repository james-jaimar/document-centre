import { supabase } from "@/integrations/supabase/client";

export interface PrintFloorConnection {
  id: string;
  tenant_id: string;
  is_available: boolean;
  is_enabled: boolean;
  auto_send: boolean;
  endpoint_url: string | null;
  secret_hint: string | null;
  stages_synced_at: string | null;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
  last_error: string | null;
}

export interface PrintFloorView {
  available: boolean;
  connection: PrintFloorConnection | null;
  has_key: boolean;
  inbound_url: string | null;
}

export interface PrintFloorKeyResult extends PrintFloorView {
  connection_id: string;
  key: string;
}

/** One option of a factory stage, as fetched from PrintFloor. */
export interface PrintFloorSpec {
  id: string;
  name: string;
  speed_per_hour: number | null;
  setup_minutes: number | null;
  speed_unit: string | null;
}

export interface PrintFloorStage {
  id: string;
  external_stage_id: string;
  name: string;
  group_name: string | null;
  order_index: number;
  supports_parts: boolean;
  is_active: boolean;
  on_start_status: string | null;
  on_complete_status: string | null;
  specifications?: PrintFloorSpec[] | null;
}

export interface PrintFloorRule {
  id: string;
  tenant_id: string;
  match_type: "always" | "product" | "option";
  product_family_id: string | null;
  option_name: string | null;
  option_value: string | null;
  value_match: "exact" | "contains";
  stage_id: string;
  part: "whole" | "cover" | "text";
  specification_id?: string | null;
  specification_name?: string | null;
  is_active: boolean;
}

export interface PrintFloorProductLink {
  id: string;
  product_family_id: string;
  floor_code: string;
  use_floor_workflow: boolean;
}

export interface PrintFloorPlanStage {
  sequence: number;
  stage_name: string;
  part: "whole" | "cover" | "text";
  quantity: number;
  specification_name?: string | null;
}

export interface PrintFloorPlan {
  mode: "preset" | "stages" | "none";
  sku: string | null;
  stages: PrintFloorPlanStage[];
}

/** Statuses a factory update may set on a job here. */
export const FLOOR_STATUS_CHOICES = [
  { value: "repro", label: "Repro" },
  { value: "finishing", label: "Finishing" },
  { value: "in_production", label: "In Production" },
  { value: "sent_to_print", label: "Sent to Print" },
  { value: "qa", label: "QA" },
  { value: "ready", label: "Ready" },
];

export const PART_LABELS: Record<string, string> = {
  whole: "Whole job",
  cover: "Cover only",
  text: "Inside pages only",
};

/** Calls a PrintFloor service as the signed-in user and surfaces its plain-language refusals. */
export async function callPrintFloor<T>(
  fn: "printfloor-settings" | "printfloor-dispatch",
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    let message = "The PrintFloor service could not be reached";
    try {
      const details = await (error as { context?: Response }).context?.json?.();
      if (typeof details?.error === "string") message = details.error;
      else if (details?.error) message = "Please check the details and try again";
    } catch {
      // keep the general message
    }
    throw new Error(message);
  }
  return data as T;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
