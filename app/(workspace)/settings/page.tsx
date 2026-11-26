import type { Metadata } from "next";
import { requireMerchant } from "@/lib/auth/session";
import { networks } from "@/lib/blockchain/networks";
import { displayDate } from "@/lib/invoices/status";
import { NetworkLabel } from "@/components/ui/brand";
import { CopyButton, SignOut } from "@/components/ui/client-controls";
import { PageHeading } from "@/components/ui/primitives";
import { ProfileForm } from "@/components/layout/profile-form";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const merchant = await requireMerchant();
  return <>
    <PageHeading title="Settings" description="Manage your merchant profile and connected wallet." />
    <div className="settings-panels">
      <ProfileForm displayName={merchant.display_name || ""} />
      <section className="panel">
        <div className="panel-heading"><h2>Account</h2><NetworkLabel label={networks[merchant.chain_id].label} /></div>
        <div className="details-body">
          <dl className="definition-list">
            <div><dt>Connected wallet</dt><dd className="inline-copy"><code>{merchant.wallet}</code>
              <CopyButton value={merchant.wallet} label="Copy wallet address" feedback="Wallet address copied" compact /></dd></div>
            <div><dt>Member since</dt><dd>{displayDate(merchant.created_at)}</dd></div>
          </dl>
        </div>
        <div className="form-actions"><SignOut /></div>
      </section>
    </div>
  </>;
}
