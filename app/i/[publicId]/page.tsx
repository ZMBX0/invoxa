import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FileText, ShieldCheck } from "lucide-react";
import { appConfig } from "@/lib/config";
import { networks } from "@/lib/blockchain/networks";
import { getPublicInvoice } from "@/lib/invoices/repository";
import { formatUsdc } from "@/lib/invoices/money";
import { displayDate } from "@/lib/invoices/status";
import { publicIdSchema } from "@/lib/validation/schemas";
import { Brand, NetworkLabel } from "@/components/ui/brand";
import { StatusBadge } from "@/components/ui/primitives";
import { CheckoutStatus } from "@/components/payments/checkout-status";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Invoice", robots: { index: false, follow: false } };

export default async function PublicInvoicePage({ params }: { params: Promise<{ publicId: string }> }) {
  const config = appConfig();
  const publicId = publicIdSchema.safeParse((await params).publicId);
  if (!publicId.success) notFound();
  if (!config.databaseConfigured) return <>
    <header className="public-header"><Brand /></header>
    <main id="main-content" className="error-page"><h1>Invoice unavailable</h1>
      <p>INVOXA is waiting for database setup.</p></main>
  </>;
  const invoice = await getPublicInvoice(publicId.data, config.chainId);
  if (!invoice) notFound();

  return <div className="public-page">
    <header className="public-header"><Brand width={142} /><NetworkLabel label={networks[invoice.chain_id].label} /></header>
    <main id="main-content" className="public-main">
      <article className="panel public-card">
        <div className="public-card-header"><span className="metric-icon blue"><FileText size={20} /></span>
          <div><span>Invoice</span><h1>{invoice.invoice_number}</h1></div>
          <StatusBadge status={invoice.status} />
        </div>
        <div className="public-amount">
          <span>{invoice.status === "pending" ? "Amount due" : "Invoice amount"}</span>
          <strong>{formatUsdc(invoice.amount_atomic)} <small>USDC</small></strong>
        </div>
        <dl className="definition-list public-definition">
          <div><dt>From</dt><dd>{invoice.merchant_name}</dd></div>
          <div><dt>Description</dt><dd className="multiline">{invoice.description}</dd></div>
          <div><dt>Due date</dt><dd>{displayDate(invoice.due_date)}</dd></div>
          <div><dt>Network</dt><dd><NetworkLabel label={networks[invoice.chain_id].label} /></dd></div>
          <div className="public-wallet"><dt>Recipient wallet</dt><dd><code>{invoice.recipient}</code></dd></div>
        </dl>
        <div className="public-checkout"><CheckoutStatus status={invoice.status} /></div>
      </article>
      <p className="public-footer"><ShieldCheck size={16} /> Non-custodial invoicing by INVOXA</p>
    </main>
  </div>;
}
