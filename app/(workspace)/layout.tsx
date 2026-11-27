import { requireMerchant } from "@/lib/auth/session";
import { connection } from "next/server";
import { appConfig } from "@/lib/config";
import { WorkspaceBar, WorkspaceNav } from "@/components/layout/workspace-nav";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const merchant = await requireMerchant();
  const baseChain = appConfig().chainId;
  return <div className="workspace">
    <WorkspaceNav wallet={merchant.wallet} active={merchant.chain_id} baseChain={baseChain} />
    <div className="workspace-body">
      <WorkspaceBar active={merchant.chain_id} baseChain={baseChain} />
      <main id="main-content" className="workspace-main">{children}</main>
    </div>
  </div>;
}
