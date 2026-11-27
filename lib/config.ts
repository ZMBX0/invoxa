import "server-only";
import { networks, type EvmChainId } from "@/lib/blockchain/networks";

function appUrl() {
  const url = new URL(process.env.APP_ORIGIN || "http://localhost:3000");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || !["http:", "https:"].includes(url.protocol)
    || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    throw new Error("APP_ORIGIN must be a browser origin using HTTPS outside loopback.");
  }
  return url;
}

export function appConfig() {
  const mode = process.env.BASE_NETWORK || "sepolia";
  if (mode !== "mainnet" && mode !== "sepolia") throw new Error("Invalid BASE_NETWORK.");
  const chainId: EvmChainId = mode === "mainnet" ? 8453 : 84532;
  return {
    url: appUrl(),
    chainId,
    network: networks[chainId],
    rpc: process.env.BASE_RPC_URL || networks[chainId].chain.rpcUrls.default.http[0],
    databaseConfigured: Boolean(process.env.DATABASE_URL),
  };
}
