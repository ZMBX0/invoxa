"use client";

import { useRouter } from "next/navigation";
import { networks, nileId, type ChainId, type EvmChainId } from "@/lib/blockchain/networks";

export function NetworkSelector({ active, baseChain }: { active: ChainId; baseChain: EvmChainId }) {
  const router = useRouter();
  return <select className="network-selector" aria-label="Invoice network" value={active} onChange={(event) => {
    router.push(event.target.value === String(nileId) ? "/?network=tron-nile" : "/?network=base");
  }}>
    <option value={baseChain}>{networks[baseChain].label}</option>
    <option value={nileId}>TRON Nile</option>
  </select>;
}
