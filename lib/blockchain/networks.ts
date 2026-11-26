import { base, baseSepolia } from "viem/chains";

export const networks = {
  8453: {
    chain: base,
    label: "Base",
    token: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    explorer: "https://basescan.org",
  },
  84532: {
    chain: baseSepolia,
    label: "Base Sepolia",
    token: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
    explorer: "https://sepolia.basescan.org",
  },
} as const;

export type ChainId = keyof typeof networks;

export function shortWallet(wallet: string) {
  return wallet.slice(0, 6) + "…" + wallet.slice(-4);
}
