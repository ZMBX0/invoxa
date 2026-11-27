import { base, baseSepolia } from "viem/chains";

// Internal database ID is distinct from the official TRON RPC/WalletConnect chain ID.
export const nileId = 19501;
export const nileChainId = "0xcd8690dc";

export const networks = {
  8453: {
    chain: base,
    label: "Base",
    currency: "USDC",
    token: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    explorer: "https://basescan.org",
  },
  84532: {
    chain: baseSepolia,
    label: "Base Sepolia",
    currency: "USDC",
    token: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
    explorer: "https://sepolia.basescan.org",
  },
  [nileId]: {
    label: "TRON Nile",
    currency: "USDT",
    token: "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf",
    explorer: "https://nile.tronscan.org",
  },
} as const;

export type ChainId = keyof typeof networks;
export type EvmChainId = 8453 | 84532;

export function transactionUrl(chainId: ChainId, hash: string) {
  return networks[chainId].explorer + (chainId === nileId ? "/#/transaction/" : "/tx/") + hash;
}

export function shortWallet(wallet: string) {
  return wallet.slice(0, 6) + "…" + wallet.slice(-4);
}
