export const statuses = ["draft", "pending", "processing", "paid", "expired", "cancelled", "needs_review"] as const;
export type InvoiceStatus = typeof statuses[number];

export const statusLabels: Record<InvoiceStatus, string> = {
  draft: "Draft",
  pending: "Pending",
  processing: "Processing",
  paid: "Paid",
  expired: "Expired",
  cancelled: "Cancelled",
  needs_review: "Needs review",
};

export function canCancel(status: InvoiceStatus) {
  return status === "draft" || status === "pending";
}

export function displayDate(value: string | Date | null) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.valueOf()) ? new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(date) : "—";
}

export function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}
