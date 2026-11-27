import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownLeft, ArrowRight, CircleCheck, Clock3, FileText, Plus } from "lucide-react";
import { requireMerchant } from "@/lib/auth/session";
import { overview } from "@/lib/invoices/repository";
import { networks } from "@/lib/blockchain/networks";
import { formatUsdc } from "@/lib/invoices/money";
import { InvoiceTable } from "@/components/invoices/invoice-table";
import { EmptyState, PageHeading } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Overview" };

export default async function OverviewPage() {
  const merchant = await requireMerchant();
  const { received, outstanding, paid, recent } = await overview(merchant);
  const metrics = [
    { label: "Total received", value: (BigInt(received) > 0n ? "+" : "") + formatUsdc(received), unit: networks[merchant.chain_id].currency, amountClass: "amount-incoming", icon: ArrowDownLeft, color: "green" },
    { label: "Outstanding amount", value: formatUsdc(outstanding), unit: networks[merchant.chain_id].currency, amountClass: "invoice-total", icon: Clock3, color: "blue" },
    { label: "Paid invoices", value: BigInt(paid).toLocaleString("en-US"), unit: "", amountClass: "", icon: CircleCheck, color: "purple" },
  ];

  return <>
    <PageHeading title="Overview" description="Track your invoices and incoming payments."
      action={<Link className="button button-primary" href="/invoices/new"><Plus size={18} /> Create invoice</Link>} />
    <section className="metrics panel" aria-label="Invoice summary">
      {metrics.map(({ label, value, unit, amountClass, icon: Icon, color }) => <div className="metric" key={label}>
        <div className="metric-label"><span className={"metric-icon " + color}><Icon size={17} /></span>{label}</div>
        <div className={"metric-value " + amountClass}>{value}{unit && <span>{unit}</span>}</div>
      </div>)}
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Recent invoices</h2>
        <Link className="text-link" href="/invoices">View all <ArrowRight size={15} /></Link>
      </div>
      {recent.length ? <InvoiceTable invoices={recent} compact /> :
        <EmptyState icon={FileText} title="No invoices yet" description="Create your first invoice to start tracking what clients owe you."
          action={<Link className="button button-secondary" href="/invoices/new"><Plus size={16} /> Create invoice</Link>} />}
    </section>
  </>;
}
