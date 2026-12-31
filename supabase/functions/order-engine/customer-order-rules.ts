/**
 * What a customer may still do with an order they have placed. Shared by the
 * order page (which buttons to show) and order-engine (which enforces it).
 *
 * Owner rule: once an order is in, it's in. Customers never change artwork,
 * items or quantities on a placed order. Before the branch picks it up they may
 * cancel it, or cancel it and reopen its items as new editable drafts.
 */
export const CUSTOMER_CANCEL_ADMIN_STATUSES = new Set(["new_order", "under_review"]);
export const CUSTOMER_CANCEL_CUSTOMER_STATUSES = new Set(["awaiting_payment", "proof_pending"]);
export const CUSTOMER_CANCEL_JOB_STATUSES = new Set(["new", "new_job", "awaiting_files", "awaiting_payment", "proof_pending", "on_hold"]);

type RuleOrder = { admin_status?: string | null; order_status?: string | null; customer_status?: string | null; approval_company_id?: string | null; metadata?: any };
type RuleJob = { job_status?: string | null; configuration?: any; product_snapshot?: any };

export function canCustomerCancel(order: RuleOrder | null | undefined, jobs: RuleJob[] = []): boolean {
  if (!order) return false;
  if (order.order_status === "cancelled" || order.admin_status === "cancelled") return false;
  if (!CUSTOMER_CANCEL_ADMIN_STATUSES.has(order.admin_status ?? "")) return false;
  if (!CUSTOMER_CANCEL_CUSTOMER_STATUSES.has(order.customer_status ?? "")) return false;
  return jobs.every((job) => CUSTOMER_CANCEL_JOB_STATUSES.has(job.job_status ?? ""));
}

/** Why a cancellable order cannot come back as editable drafts; null when it can. */
export function reopenBlocker(order: RuleOrder | null | undefined, jobs: RuleJob[] = []): string | null {
  if (!canCustomerCancel(order, jobs)) return "This order can no longer be cancelled here. Please message the branch.";
  if (!jobs.length) return "This order has no items to reopen.";
  if (order?.metadata?.programme_id) return "Programme orders can't be reopened for editing. Cancel this order and order the programme again.";
  if (order?.approval_company_id || jobs.some((job) => job.configuration?.company_library)) {
    return "Company orders can't be reopened for editing. Cancel this order and order again from your company bookshelf.";
  }
  const unsupported = jobs.some((job) => {
    const config = job.configuration ?? {};
    const raw = config.raw_spec ?? {};
    return ["photo_prints", "canvas_prints", "templated_artwork", "uploaded_artwork"].some((key) => config[key] || raw[key]);
  });
  if (unsupported) return "This order has items that can't be reopened for editing. Cancel this order and place a new one instead.";
  return null;
}
