import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, Link2, Pencil } from "lucide-react";
import { requireMerchant } from "@/lib/auth/session";
import { appConfig } from "@/lib/config";
import { networks, transactionUrl } from "@/lib/blockchain/networks";
import { getInvoice } from "@/lib/invoices/repository";
import { listPayments, listPaymentReviews } from "@/lib/payments/repository";
import { formatUsdc } from "@/lib/invoices/money";
import { canCancel, displayDate } from "@/lib/invoices/status";
import { invoiceIdSchema } from "@/lib/validation/schemas";
import { NetworkLabel } from "@/components/ui/brand";
import { CopyButton } from "@/components/ui/client-controls";
import { EmptyState, Pagination, StatusBadge } from "@/components/ui/primitives";
import { CancelInvoice } from "@/components/invoices/cancel-invoice";
import { PaymentTable } from "@/components/payments/payment-table";
import { listHref, pageNumber, type Param } from "@/lib/invoices/filters";

export const metadata: Metadata = { title: "Invoice details" };

export default async function InvoiceDetails({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, Param>>;
}) {
  const merchant = await requireMerchant();
  const id = invoiceIdSchema.safeParse((await params).id);
  const invoice = id.success ? await getInvoice(merchant, id.data) : null;
  if (!invoice) notFound();

  const page = pageNumber((await searchParams).page);
  const [{ payments, hasMore }, reviews] = await Promise.all([
    listPayments(merchant, { invoiceId: invoice.id, page }), listPaymentReviews(merchant, invoice.id),
  ]);
  const privatePath = "/invoices/" + invoice.id;
  const publicPath = invoice.public_id ? "/i/" + invoice.public_id : null;
  const link = publicPath ? new URL(publicPath, appConfig().url).href : null;
  const network = networks[invoice.chain_id];

  return <>
    <Link className="back-link" href="/invoices"><ChevronLeft size={17} /> Invoices</Link>
    <header className="page-heading details-heading">
      <div><div className="title-status"><h1>{invoice.invoice_number}</h1><StatusBadge status={invoice.status} /></div>
        <p>Created {displayDate(invoice.created_at)}</p></div>
      <div className="heading-actions">
        {invoice.status === "draft" && <Link className="button button-primary" href={privatePath + "/edit"}><Pencil size={16} /> Edit draft</Link>}
        {canCancel(invoice.status) && <CancelInvoice id={invoice.id} revision={invoice.revision} published={Boolean(link)} />}
      </div>
    </header>
    <div className="invoice-details-grid">
      <section className="panel">
        <div className="panel-heading"><h2>Invoice details</h2></div>
        <div className="details-body">
          <div className="details-amount"><span>Invoice amount</span>
            <strong>{formatUsdc(invoice.amount_atomic)} <small>{network.currency}</small></strong></div>
          <dl className="definition-list">
            <div><dt>Description</dt><dd className="multiline">{invoice.description}</dd></div>
            <div><dt>Client</dt><dd>{invoice.client_name || "—"}{invoice.client_email && <small className="client-email">{invoice.client_email}</small>}</dd></div>
            <div><dt>Due date</dt><dd>{displayDate(invoice.due_date)}</dd></div>
            <div><dt>Published</dt><dd>{displayDate(invoice.published_at)}</dd></div>
          </dl>
        </div>
      </section>
      <div className="details-side">
        <section className="panel share-panel">
          <div className="panel-heading"><h2>Public invoice</h2><Link2 size={17} /></div>
          <div className="share-body">
            {link && publicPath ? <>
              <p>Anyone with this link can view the published invoice.</p>
              <input className="share-url" aria-label="Public invoice URL" readOnly value={link} />
              <div className="share-actions">
                <CopyButton value={link} label="Copy link" feedback="Invoice link copied" />
                <Link href={publicPath} target="_blank" rel="noreferrer" className="button button-quiet">Open link <ArrowUpRight size={16} /></Link>
              </div>
            </> : <p>A public link is available after publishing.</p>}
          </div>
        </section>
        <section className="panel">
          <div className="panel-heading"><h2>Recipient wallet</h2><NetworkLabel label={network.label} /></div>
          <div className="wallet-row"><code>{invoice.recipient}</code>
            <CopyButton compact label="Copy wallet address" feedback="Wallet address copied" value={invoice.recipient} /></div>
        </section>
      </div>
    </div>
    {reviews.length > 0 && <section className="panel">
      <div className="panel-heading"><h2>Payments needing review</h2></div>
      <div className="details-body"><dl className="definition-list">{reviews.map((review, index) =>
        <div key={index}><dt>{displayDate(review.updated_at)}</dt><dd>{review.review_reason}
          {review.transaction_hash && <>{" "}<a className="text-link" target="_blank" rel="noreferrer"
            href={transactionUrl(invoice.chain_id, review.transaction_hash)}>View transaction</a></>}</dd></div>
      )}</dl></div>
    </section>}
    <section className="panel">
      <div className="panel-heading"><h2>Related payments</h2></div>
      {payments.length ? <PaymentTable payments={payments} related /> :
        <EmptyState icon={ArrowDownLeft} title="No confirmed payments" description="Confirmed transactions for this invoice appear here." />}
      <Pagination page={page} hasMore={hasMore} href={(next) => listHref(privatePath, next)} />
    </section>
  </>;
}
