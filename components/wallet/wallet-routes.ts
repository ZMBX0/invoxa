import { nileId, type ChainId } from "@/lib/blockchain/networks";

const tokenpocket = { id: "tokenpocket", name: "TokenPocket", icon: "/wallets/tokenpocket.png", scheme: "tpoutside://" } as const;
const metamask = { id: "metamask", name: "MetaMask", icon: "/wallets/metamask.png", scheme: "metamask://" } as const;
const rainbow = { id: "rainbow", name: "Rainbow", icon: "/wallets/rainbow.png", scheme: "rainbow://" } as const;
export type WalletChoice = typeof tokenpocket.id | typeof metamask.id | typeof rainbow.id;

export function walletOptions(chainId: ChainId) {
  return chainId === nileId ? [tokenpocket] : [metamask, rainbow];
}

export function approvedWallet(chainId: ChainId, peerName: string) {
  const normalized = peerName.trim().toLowerCase().replace(/ wallet$/, "");
  return walletOptions(chainId).find((wallet) => wallet.name.toLowerCase() === normalized);
}
