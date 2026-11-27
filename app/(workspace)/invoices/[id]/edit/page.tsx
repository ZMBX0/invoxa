import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireMerchant } from "@/lib/auth/session";
import { networks, shortWallet } from "@/lib/blockchain/networks";
import { getInvoice } from "@/lib/invoices/repository";
import { formatUsdc } from "@/lib/invoices/money";
import { invoiceIdSchema } from "@/lib/validation/schemas";
import { InvoiceForm } from "@/components/invoices/invoice-form";
import { PageHeading } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Edit draft" };

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const merchant = await requireMerchant();
  const id = invoiceIdSchema.safeParse((await params).id);
  const invoice = id.success ? await getInvoice(merchant, id.data) : null;
  if (!invoice) notFound();
  if (invoice.status !== "draft") redirect("/invoices/" + invoice.id);

  return <>
    <Link className="back-link" href={"/invoices/" + invoice.id}><ChevronLeft size={17} /> {invoice.invoice_number}</Link>
    <PageHeading title="Edit draft" description="Update the details before sharing your invoice." />
    <InvoiceForm wallet={merchant.wallet} merchantName={merchant.display_name || shortWallet(merchant.wallet)}
      network={networks[merchant.chain_id].label} currency={networks[merchant.chain_id].currency} draft={{
        id: invoice.id,
        revision: invoice.revision,
        number: invoice.invoice_number,
        fields: {
          clientName: invoice.client_name || "",
          clientEmail: invoice.client_email || "",
          description: invoice.description,
          amount: formatUsdc(invoice.amount_atomic, { group: false, cents: false }),
          dueDate: invoice.due_date || "",
        },
      }} />
  </>;
}
