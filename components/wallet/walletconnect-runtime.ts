"use client";

import { createAppKit } from "@reown/appkit";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { base, baseSepolia } from "@reown/appkit/networks";
import { getConnection, sendTransaction, signMessage, switchChain, watchConnection } from "wagmi/actions";
import type { MobileWalletRuntime } from "@/lib/auth/mobile-wallet";
import type { EvmChainId } from "@/lib/blockchain/networks";

type Settings = { chainId: EvmChainId; origin: string; projectId: string };
let initialized: Promise<MobileWalletRuntime> | undefined;

export function getMobileWallet(settings: Settings) {
  initialized ??= initialize(settings).catch((error: unknown) => {
    initialized = undefined;
    throw error;
  });
  return initialized;
}

async function initialize({ chainId, origin, projectId }: Settings): Promise<MobileWalletRuntime> {
  if (window.location.origin !== origin) throw new Error("Open the official INVOXA address to connect a mobile wallet.");

  const network = chainId === 84532 ? baseSepolia : base;
  const adapter = new WagmiAdapter({ projectId, networks: [network], multiInjectedProviderDiscovery: false });
  const appKit = createAppKit({
    adapters: [adapter],
    networks: [network],
    defaultNetwork: network,
    projectId,
    metadata: {
      name: "INVOXA",
      description: "Sign in to your INVOXA invoicing workspace.",
      url: origin,
      icons: [origin + "/icons/pwa-192.png"],
    },
    themeMode: "light",
    themeVariables: { "--w3m-accent": "#0040FF", "--w3m-font-family": "Geist, Arial, sans-serif" },
    allWallets: "SHOW",
    enableInjected: false,
    enableCoinbase: false,
    enableReconnect: true,
    enableNetworkSwitch: false,
    enableWalletConnect: true,
    experimental_preferUniversalLinks: true,
    features: {
      analytics: false,
      email: false,
      socials: false,
      swaps: false,
      onramp: false,
      history: false,
    },
  });

  await appKit.ready();
  const config = adapter.wagmiConfig;
  function connection() {
    const current = getConnection(config);
    return current.status === "connected" && current.connector.id === "walletConnect" ? current : undefined;
  }

  return {
    account() {
      const current = connection();
      return current && { address: current.address, chainId: current.chainId };
    },
    subscribe(listener) {
      const unwatch = watchConnection(config, { onChange: listener });
      const unsubscribe = appKit.subscribeState(listener);
      return () => { unwatch(); unsubscribe(); };
    },
    pickerOpen: () => appKit.isOpen(),
    async openPicker() { await appKit.open({ view: "Connect", namespace: "eip155" }); },
    async closePicker() { await appKit.close(); },
    async switchNetwork() {
      const current = connection();
      if (!current) throw new Error("Connect your mobile wallet again.");
      await switchChain(config, { chainId, connector: current.connector });
    },
    async sendPayment(address, token, data) {
      const current = connection();
      if (!current || current.address.toLowerCase() !== address.toLowerCase() || current.chainId !== 84532 || chainId !== 84532) {
        throw new Error("Use the same wallet on Base Sepolia to pay this invoice.");
      }
      return sendTransaction(config, { account: address, connector: current.connector, chainId, to: token, data, value: 0n });
    },
    async sign(address, message) {
      const current = connection();
      if (!current || current.address.toLowerCase() !== address.toLowerCase() || current.chainId !== chainId) {
        throw new Error("Your wallet account or network changed. Start sign-in again.");
      }
      return signMessage(config, { account: address, connector: current.connector, message });
    },
  };
}
