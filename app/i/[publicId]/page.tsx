import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FileText, ShieldCheck } from "lucide-react";
import { appConfig } from "@/lib/config";
import { networks, nileId, transactionUrl } from "@/lib/blockchain/networks";
import { getPublicInvoice } from "@/lib/invoices/repository";
import { formatUsdc } from "@/lib/invoices/money";
import { displayDate } from "@/lib/invoices/status";
import { publicIdSchema } from "@/lib/validation/schemas";
import { Brand, NetworkLabel } from "@/components/ui/brand";
import { StatusBadge } from "@/components/ui/primitives";
import { getPublicReceipt } from "@/lib/payments/repository";
import { hasTestnetPreview } from "@/lib/payments/preview";
import { checkoutEnabled } from "@/lib/payments/direct";
import { reownProjectId } from "@/lib/walletconnect/config";
import { TestnetCheckout } from "@/components/payments/testnet-checkout";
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
  const invoice = await getPublicInvoice(publicId.data);
  if (!invoice) notFound();
  const tryCheckout = invoice.chain_id === 84532 || invoice.chain_id === nileId ? invoice.chain_id : null;
  const checkoutAccess = tryCheckout !== null && checkoutEnabled(tryCheckout, await hasTestnetPreview());
  const payable = checkoutAccess && invoice.status === "pending";
  const receipt = invoice.status === "paid" ? await getPublicReceipt(publicId.data) : null;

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
          <strong>{formatUsdc(invoice.amount_atomic)} <small>{networks[invoice.chain_id].currency}</small></strong>
        </div>
        <dl className="definition-list public-definition">
          <div><dt>From</dt><dd>{invoice.merchant_name}</dd></div>
          <div><dt>Description</dt><dd className="multiline">{invoice.description}</dd></div>
          <div><dt>Due date</dt><dd>{displayDate(invoice.due_date)}</dd></div>
          <div><dt>Network</dt><dd><NetworkLabel label={networks[invoice.chain_id].label} /></dd></div>
          <div className="public-wallet"><dt>Recipient wallet</dt><dd><code>{invoice.recipient}</code></dd></div>
        </dl>
        <div className="public-checkout">
          {!payable && <CheckoutStatus status={invoice.status} />}
          {tryCheckout !== null && checkoutAccess && invoice.status !== "paid"
            && <TestnetCheckout chainId={tryCheckout} publicId={publicId.data} origin={config.url.origin}
              payable={payable} projectId={reownProjectId(process.env.REOWN_PROJECT_ID)} />}
          {receipt && <a className="text-link receipt-link" href={transactionUrl(invoice.chain_id, receipt.transaction_hash)}
            target="_blank" rel="noreferrer">View verified payment receipt</a>}
        </div>
      </article>
      <p className="public-footer"><ShieldCheck size={16} /> Non-custodial invoicing by INVOXA</p>
    </main>
  </div>;
}
