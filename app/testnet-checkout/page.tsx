import type { Metadata } from "next";
import Link from "next/link";
import { Brand } from "@/components/ui/brand";
import { testnetPreviewConfigured } from "@/lib/payments/preview";
import { CheckoutAccess } from "@/components/payments/checkout-access";

export const metadata: Metadata = { title: "Testnet checkout access", robots: { index: false, follow: false } };

export const dynamic = "force-dynamic";

export default function TestnetAccessPage() {
  return <div className="public-page">
    <header className="public-header"><Brand width={142} /></header>
    <main className="public-main" id="main-content">
      <article className="panel public-card">
        <div className="public-card-header"><div><h1>Testnet checkout access</h1></div></div>
        <div className="public-checkout">
          {testnetPreviewConfigured() ? <CheckoutAccess /> : <p>Testnet checkout access is currently unavailable.</p>}
          <Link className="text-link receipt-link" href="/">Return to INVOXA</Link>
        </div>
      </article>
    </main>
  </div>;
}
