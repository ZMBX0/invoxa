import type { Metadata } from "next";
import { ArrowDownLeft } from "lucide-react";
import { requireMerchant } from "@/lib/auth/session";
import { listPayments } from "@/lib/payments/repository";
import { listHref, pageNumber, type Param } from "@/lib/invoices/filters";
import { NetworkLabel } from "@/components/ui/brand";
import { networks } from "@/lib/blockchain/networks";
import { EmptyState, PageHeading, Pagination } from "@/components/ui/primitives";
import { PaymentTable } from "@/components/payments/payment-table";

export const metadata: Metadata = { title: "Payments" };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, Param>> }) {
  const merchant = await requireMerchant();
  const page = pageNumber((await searchParams).page);
  const { payments, hasMore } = await listPayments(merchant, { page });
  return <>
    <PageHeading title="Payments" description={`View confirmed ${networks[merchant.chain_id].currency} transactions for your invoices.`} />
    <section className="panel">
      <div className="panel-heading"><h2>Transaction history</h2><NetworkLabel label={networks[merchant.chain_id].label} /></div>
      {payments.length ? <PaymentTable payments={payments} /> :
        <EmptyState icon={ArrowDownLeft} title="No confirmed payments" description={page > 1
          ? "Return to an earlier page." : "Verified payments and their transaction links will appear here."} />}
      <Pagination page={page} hasMore={hasMore} href={(next) => listHref("/payments", next)} />
    </section>
  </>;
}
