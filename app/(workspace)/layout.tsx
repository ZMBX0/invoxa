import { requireMerchant } from "@/lib/auth/session";
import { connection } from "next/server";
import { networks } from "@/lib/blockchain/networks";
import { WorkspaceBar, WorkspaceNav } from "@/components/layout/workspace-nav";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const merchant = await requireMerchant();
  const network = networks[merchant.chain_id].label;
  return <div className="workspace">
    <WorkspaceNav wallet={merchant.wallet} network={network} />
    <div className="workspace-body">
      <WorkspaceBar network={network} />
      <main id="main-content" className="workspace-main">{children}</main>
    </div>
  </div>;
}
