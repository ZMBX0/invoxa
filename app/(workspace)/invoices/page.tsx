import type { Metadata } from "next";
import Link from "next/link";
import { FileText, ListFilter, Plus, Search } from "lucide-react";
import { requireMerchant } from "@/lib/auth/session";
import { listInvoices } from "@/lib/invoices/repository";
import { readFilters, listHref, type Param } from "@/lib/invoices/filters";
import { statuses, statusLabels } from "@/lib/invoices/status";
import { InvoiceTable } from "@/components/invoices/invoice-table";
import { EmptyState, PageHeading, Pagination } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Invoices" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, Param>> }) {
  const merchant = await requireMerchant();
  const filters = readFilters(await searchParams);
  const { invoices, hasMore } = await listInvoices(merchant, filters);
  const filtered = Boolean(filters.search || filters.status);

  return <>
    <PageHeading title="Invoices" description="Create, share, and manage your stablecoin invoices."
      action={<Link className="button button-primary" href="/invoices/new"><Plus size={18} /> Create invoice</Link>} />
    <section className="panel" aria-label="Invoice list">
      <form key={filters.search + "|" + (filters.status || "")} className="table-toolbar" action="/invoices" method="get" role="search">
        <label className="table-search"><Search size={17} /><span className="sr-only">Search invoices</span>
          <input name="q" type="search" placeholder="Search invoices…" defaultValue={filters.search} maxLength={100} /></label>
        <div className="filter-actions">
          <label className="select-field"><ListFilter size={16} /><span className="sr-only">Invoice status</span>
            <select name="status" defaultValue={filters.status || ""}>
              <option value="">All statuses</option>{statuses.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
            </select>
          </label>
          <button className="button button-secondary" type="submit">Apply</button>
          {filtered && <Link className="button button-quiet" href="/invoices">Clear</Link>}
        </div>
      </form>
      {invoices.length ? <InvoiceTable invoices={invoices} /> :
        <EmptyState icon={FileText} title={filtered || filters.page > 1 ? "No matching invoices" : "No invoices yet"}
          description={filtered ? "Try a different search or status." : filters.page > 1 ? "Return to an earlier page." : "Your draft and published invoices will appear here."} />}
      <Pagination page={filters.page} hasMore={hasMore} href={(page) => listHref("/invoices", page, filters)} />
    </section>
  </>;
}
