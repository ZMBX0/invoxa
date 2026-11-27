"use client";

import type { Types } from "tronweb";
import { nileChainId } from "@/lib/blockchain/networks";
import { tronAddress } from "@/lib/blockchain/tron-address";

const tokenPocketId = "20459438007b75f4f4acb98bf29aa3b800550309646d375da5fd4aac6c2a2c66";
export type TronWallet = "tronlink" | "walletconnect";

type Signed = { txID: string; raw_data_hex: string; signature: string[] };
type Adapter = {
  address: string | null;
  connected: boolean;
  connect(): Promise<void>;
  signMessage(message: string): Promise<string>;
  signTransaction(transaction: Types.Transaction): Promise<Signed>;
};

let injected: Promise<Adapter> | undefined;
let walletConnect: Promise<Adapter> | undefined;

export async function connectTron(wallet: TronWallet, origin: string, projectId?: string) {
  let adapter: Adapter;
  let checkNetwork: () => Promise<void>;
  if (wallet === "tronlink") {
    injected ??= import("@tronweb3/tronwallet-adapter-tronlink").then(({ TronLinkAdapter }) => new TronLinkAdapter({
      openAppWithDeeplink: false,
      dappName: "INVOXA", dappIcon: origin + "/icons/pwa-192.png",
    }));
    const tronLink = await injected as import("@tronweb3/tronwallet-adapter-tronlink").TronLinkAdapter;
    adapter = tronLink;
    checkNetwork = async () => {
      if ((await tronLink.network()).chainId !== nileChainId) throw new Error("Switch TronLink to TRON Nile, then try again.");
    };
  } else {
    if (!projectId || window.location.origin !== origin) throw new Error("Open the official INVOXA site to connect a mobile wallet.");
    walletConnect ??= import("@tronweb3/tronwallet-adapter-walletconnect").then(({ WalletConnectAdapter }) => new WalletConnectAdapter({
      network: "Nile",
      options: {
        projectId, metadata: { name: "INVOXA", description: "Testnet invoicing on TRON Nile", url: origin,
          icons: [origin + "/icons/pwa-192.png"] },
      },
      themeMode: "light",
      themeVariables: { "--w3m-accent": "#0040FF", "--w3m-font-family": "Geist, Arial, sans-serif" },
      includeWalletIds: [tokenPocketId], featuredWalletIds: [tokenPocketId], allWallets: "HIDE",
      enableNetworkSwitch: false, enableAnalytics: false, enableInjected: false, enableCoinbase: false,
      enableMobileDeepLink: true, experimental_preferUniversalLinks: true,
    })).catch((error: unknown) => { walletConnect = undefined; throw error; });
    adapter = await walletConnect;
    // The official adapter scopes the account and signing requests to its configured Nile namespace.
    checkNetwork = async () => {};
  }
  if (!adapter.connected) await adapter.connect();
  await checkNetwork();
  if (!adapter.address) throw new Error("No wallet connected. Open your wallet and check that Nile is selected.");
  const address = tronAddress(adapter.address);
  const ensure = async () => {
    if (!adapter.connected || adapter.address !== address) throw new Error("The wallet account changed. Connect again.");
    await checkNetwork();
  };
  return {
    address,
    async signMessage(message: string) { await ensure(); return adapter.signMessage(message); },
    async signTransaction(transaction: Types.Transaction) { await ensure(); return adapter.signTransaction(transaction); },
  };
}
