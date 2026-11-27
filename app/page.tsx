import { connection } from "next/server";
import { redirect } from "next/navigation";
import { CircleCheck, FileText, Info, Link2, ShieldCheck, Wallet } from "lucide-react";
import { currentMerchant } from "@/lib/auth/session";
import { appConfig } from "@/lib/config";
import { Brand, NetworkMark } from "@/components/ui/brand";
import { ConnectWallet } from "@/components/wallet/connect-wallet";
import { reownProjectId } from "@/lib/walletconnect/config";

import { networks, nileId } from "@/lib/blockchain/networks";
import { NetworkSelector } from "@/components/ui/network-selector";
import { ConnectTron } from "@/components/wallet/connect-tron";

export default async function EntryPage({ searchParams }: { searchParams: Promise<{ network?: string }> }) {
  await connection();
  const { chainId, databaseConfigured, url } = appConfig();
  const selected = (await searchParams).network;
  const requested = selected === "tron-nile" ? nileId : selected === "base" ? chainId : undefined;
  const merchant = await currentMerchant();
  if (merchant && (!requested || requested === merchant.chain_id)) redirect("/overview");
  const active = requested ?? chainId;
  const network = networks[active];
  const tron = active === nileId;
  const projectId = reownProjectId(process.env.REOWN_PROJECT_ID);

  return <div className="entry">
    <header className="entry-header">
      <div className="entry-header-inner"><Brand width={153} /><NetworkSelector active={active} baseChain={chainId} /></div>
    </header>
    <main id="main-content" className="entry-main">
      <section className="entry-hero">
        <div className="entry-copy">
          <div className="entry-kicker"><span /> INVOICING ON {tron ? "TRON NILE" : "BASE"}</div>
          <h1>Get paid in<br className="desktop-break" /> stablecoins.</h1>
          <p>Create invoices. Share a link. Get paid directly to your wallet.</p>
          <div className="entry-actions">
            {databaseConfigured ? (tron ? <ConnectTron origin={url.origin} projectId={projectId} /> :
              <ConnectWallet chainId={chainId} origin={url.origin} projectId={projectId} />) :
              <div className="setup-note" role="status"><Info size={17} />
                <span><strong>Workspace setup required</strong><br />Set up the database to connect a wallet.</span>
              </div>}
            <span className="entry-security"><ShieldCheck size={16} /> Non-custodial by design</span>
          </div>
        </div>
        <div className="entry-visual" aria-hidden="true">
          <div className="visual-grid" />
          <span className="visual-example">Illustrative preview</span>
          <span className="visual-corner corner-tl" /><span className="visual-corner corner-tr" />
          <span className="visual-corner corner-bl" /><span className="visual-corner corner-br" />
          <div className="visual-stack">
            <div className="visual-shadow" />
            <div className="visual-invoice">
              <div className="visual-doc-head"><span className="visual-doc-icon"><FileText size={22} strokeWidth={1.6} /></span>
                <div className="visual-doc-title"><span className="visual-doc-label">Invoice</span><small>INV-EXAMPLE</small></div>
                <span className="visual-doc-chain"><NetworkMark /> {network.label}</span></div>
              <div className="visual-doc-rows">
                <span><small>Description</small><small>Amount</small></span>
                <span><strong>Design services</strong><strong>1,250.00</strong></span>
              </div>
              <div className="visual-settlement"><span>Invoice total</span><strong>1,250.00 <small>{network.currency}</small></strong></div>
            </div>
            <div className="visual-wallet"><span className="visual-wallet-icon"><CircleCheck size={20} /></span>
              <div><strong>Payment received</strong><span className="visual-received">+1,250.00 <small>{network.currency}</small></span></div>
            </div>
          </div>
        </div>
      </section>
      <section className="entry-workflow" aria-label="How INVOXA works">
        <div><FileText size={19} /><span><strong>Create</strong><small>Write and publish an invoice</small></span></div>
        <div><Link2 size={19} /><span><strong>Share</strong><small>Send a single invoice link</small></span></div>
        <div><Wallet size={19} /><span><strong>Settle</strong><small>Use your own {tron ? "TRON" : "Base"} wallet</small></span></div>
      </section>
    </main>
    <footer className="entry-footer"><span>INVOXA</span><span>{network.currency} invoicing on {network.label}</span></footer>
  </div>;
}
