/** Customer-facing order status and payment wording, shared by every customer order screen. */
export const CUSTOMER_STATUS_LABEL: Record<string, string> = {
  pending_approval: "Awaiting company approval",
  awaiting_payment: "Awaiting payment",
  proof_pending: "Proof pending",
  in_production: "In production",
  on_hold: "On hold",
  ready: "Ready",
  dispatched: "Dispatched",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const CUSTOMER_STATUS_COLOR: Record<string, string> = {
  pending_approval: "bg-amber-50 text-amber-800 border-amber-200",
  awaiting_payment: "bg-amber-50 text-amber-800 border-amber-200",
  proof_pending: "bg-purple-50 text-purple-800 border-purple-200",
  in_production: "bg-indigo-50 text-indigo-800 border-indigo-200",
  on_hold: "bg-orange-50 text-orange-800 border-orange-200",
  ready: "bg-teal-50 text-teal-800 border-teal-200",
  dispatched: "bg-sky-50 text-sky-800 border-sky-200",
  completed: "bg-emerald-50 text-emerald-800 border-emerald-200",
  cancelled: "bg-muted text-muted-foreground border-border",
};

export const JOB_STATUS_LABEL: Record<string, string> = {
  ...CUSTOMER_STATUS_LABEL,
  ready: "Ready for collection",
};

export const PAYMENT_LABEL: Record<string, string> = {
  unpaid: "Unpaid",
  part_paid: "Part paid",
  paid: "Paid",
  refunded: "Refunded",
  failed: "Payment failed",
  requested: "Payment requested",
  on_account: "On account · 30d",
};

export const PAYMENT_COLOR: Record<string, string> = {
  unpaid: "bg-red-50 text-red-700 border-red-200",
  part_paid: "bg-amber-50 text-amber-800 border-amber-200",
  paid: "bg-emerald-50 text-emerald-700 border-emerald-200",
  refunded: "bg-muted text-muted-foreground border-border",
  failed: "bg-red-50 text-red-700 border-red-200",
  requested: "bg-amber-50 text-amber-800 border-amber-200",
  on_account: "bg-sky-50 text-sky-800 border-sky-200",
};

const NEUTRAL = "bg-muted text-muted-foreground border-border";
const words = (key?: string | null) => (key ? key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "—");

export const statusPill = (key?: string | null) => ({ label: CUSTOMER_STATUS_LABEL[key ?? ""] ?? words(key), tone: CUSTOMER_STATUS_COLOR[key ?? ""] ?? NEUTRAL });
export const jobStatusPill = (key?: string | null) => ({ label: JOB_STATUS_LABEL[key ?? ""] ?? words(key), tone: CUSTOMER_STATUS_COLOR[key ?? ""] ?? NEUTRAL });
export const paymentPill = (key?: string | null) => ({ label: PAYMENT_LABEL[key ?? ""] ?? words(key), tone: PAYMENT_COLOR[key ?? ""] ?? NEUTRAL });
