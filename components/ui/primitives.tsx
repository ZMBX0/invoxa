import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { statusLabels, type InvoiceStatus } from "@/lib/invoices/status";

export function StatusBadge({ status }: { status: InvoiceStatus }) {
  return <span key={status} className={"status status-" + status}><span aria-hidden="true" />{statusLabels[status]}</span>;
}

export function PageHeading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <header className="page-heading">
    <div><h1>{title}</h1><p>{description}</p></div>
    {action}
  </header>;
}

export function EmptyState({ icon: Icon, title, description, action }: {
  icon: LucideIcon; title: string; description: string; action?: ReactNode;
}) {
  return <div className="empty-state">
    <div className="empty-icon"><Icon size={22} strokeWidth={1.65} /></div>
    <h3>{title}</h3><p>{description}</p>{action}
  </div>;
}

export function Pagination({ page, hasMore, href }: { page: number; hasMore: boolean; href: (page: number) => string }) {
  if (page === 1 && !hasMore) return null;
  return <nav className="pagination" aria-label="Pagination">
    {page > 1
      ? <Link className="button button-secondary button-small" href={href(page - 1)}><ChevronLeft size={15} /> Previous</Link>
      : <button className="button button-secondary button-small" disabled><ChevronLeft size={15} /> Previous</button>}
    <span>Page {page}</span>
    {hasMore
      ? <Link className="button button-secondary button-small" href={href(page + 1)}>Next <ChevronRight size={15} /></Link>
      : <button className="button button-secondary button-small" disabled>Next <ChevronRight size={15} /></button>}
  </nav>;
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? <span id={id} className="field-error" role="alert">{message}</span> : null;
}
