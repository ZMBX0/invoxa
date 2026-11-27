import Link from "next/link";
import { ArrowUpRight, FileText } from "lucide-react";
import type { Invoice } from "@/lib/invoices/repository";
import { networks } from "@/lib/blockchain/networks";
import { formatUsdc } from "@/lib/invoices/money";
import { displayDate } from "@/lib/invoices/status";
import { StatusBadge } from "@/components/ui/primitives";
import { InvoiceRecordActions } from "./invoice-record-actions";
import { appConfig } from "@/lib/config";

export function InvoiceTable({ invoices, compact = false }: { invoices: Invoice[]; compact?: boolean }) {
  return <div className="table-wrap"><table className="data-table invoice-table" role="table">
    <thead><tr role="row">
      <th scope="col">Invoice</th><th scope="col">Client</th><th scope="col" className="align-end">Amount</th>
      <th scope="col">Status</th>{!compact && <th scope="col">Created</th>}<th scope="col">Due date</th>
      <th scope="col"><span className="sr-only">Actions</span></th>
    </tr></thead>
    <tbody>{invoices.map((invoice) => <tr role="row" key={invoice.id}>
      <td role="cell" className="invoice-reference">
        <Link className="record-link" href={"/invoices/" + invoice.id}>
          <span className="table-icon"><FileText size={16} strokeWidth={1.7} /></span>
          <span><strong>{invoice.invoice_number}</strong><small>{invoice.description}</small></span>
        </Link>
      </td>
      <td role="cell" className="table-client">{invoice.client_name || "—"}</td>
      <td role="cell" className="table-amount align-end"><strong>{formatUsdc(invoice.amount_atomic)}</strong> <small>{networks[invoice.chain_id].currency}</small></td>
      <td role="cell" className="table-status"><StatusBadge status={invoice.status} /></td>
      {!compact && <td role="cell" className="table-date created"><span>Created </span>{displayDate(invoice.created_at)}</td>}
      <td role="cell" className="table-date due"><span>Due </span>{displayDate(invoice.due_date)}</td>
      <td role="cell" className="table-action">
        {compact
          ? <Link className="icon-button" href={"/invoices/" + invoice.id} aria-label={"Open " + invoice.invoice_number}>
              <ArrowUpRight size={17} /></Link>
          : <InvoiceRecordActions id={invoice.id} number={invoice.invoice_number} status={invoice.status}
              revision={invoice.revision} url={invoice.public_id ? new URL("/i/" + invoice.public_id, appConfig().url).href : null} />}
      </td>
    </tr>)}</tbody>
  </table></div>;
}
