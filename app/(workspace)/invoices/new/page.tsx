import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireMerchant } from "@/lib/auth/session";
import { networks, shortWallet } from "@/lib/blockchain/networks";
import { InvoiceForm } from "@/components/invoices/invoice-form";
import { PageHeading } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Create invoice" };

export default async function NewInvoicePage() {
  const merchant = await requireMerchant();
  return <>
    <Link className="back-link" href="/invoices"><ChevronLeft size={17} /> Invoices</Link>
    <PageHeading title="Create invoice" description="Set the terms and publish a shareable invoice link." />
    <InvoiceForm wallet={merchant.wallet} merchantName={merchant.display_name || shortWallet(merchant.wallet)}
      network={networks[merchant.chain_id].label} currency={networks[merchant.chain_id].currency} />
  </>;
}
