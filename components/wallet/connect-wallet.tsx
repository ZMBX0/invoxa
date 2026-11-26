"use client";

import { useState } from "react";
import Image from "next/image";
import { ArrowRight, LoaderCircle, Wallet } from "lucide-react";
import { toast } from "sonner";
import { WagmiProvider, createConfig, createStorage, http, useConfig, useConnect, useConnectors, useSwitchChain } from "wagmi";
import { injected } from "wagmi/connectors";
import { signMessage } from "wagmi/actions";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { networks, type ChainId } from "@/lib/blockchain/networks";
import { mutate } from "@/lib/client-api";

function walletLogo(icon?: string) {
  // Render connector-provided SVGs only as images, never as document markup.
  if (icon && icon.length <= 512_000 && /^data:image\/(?:png|webp|jpeg|gif|avif|svg\+xml)(?:;[^,]*)?,/i.test(icon)) {
    return icon;
  }
}

function ConnectDialog({ chainId }: { chainId: ChainId }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [error, setError] = useState("");
  const config = useConfig();
  const connectors = useConnectors();
  const { mutateAsync: connect } = useConnect();
  const { mutateAsync: switchChain } = useSwitchChain();
  const branded = connectors.flatMap((connector) => {
    const logo = walletLogo(connector.icon);
    return connector.id !== "injected" && logo ? [{ connector, logo }] : [];
  });
  const browserWallet = branded.length === 0
    ? connectors.find((connector) => connector.id !== "injected") ?? connectors.find((connector) => connector.id === "injected")
    : undefined;

  async function authenticate(connector: (typeof connectors)[number]) {
    setError("");
    setActive(connector.uid);
    try {
      const provider = await connector.getProvider();
      if (!provider) throw new Error("Open INVOXA in an Ethereum wallet browser, or install a wallet extension and reload.");
      const result = await connect({ connector });
      if (result.chainId !== chainId) await switchChain({ chainId, connector });
      const account = result.accounts[0];
      const { message } = await mutate<{ message: string }>("/api/auth/challenge", { address: account });
      const signature = await signMessage(config, { account, connector, message });
      await mutate("/api/auth/verify", { signature });
      window.location.replace("/overview");
    } catch (cause) {
      const error = cause as Error & { shortMessage?: string };
      if (error.name === "ConnectorAlreadyConnectedError") {
        await connector.disconnect().catch(() => {});
        setError("Reconnect the wallet and try signing in again.");
      } else {
        setError(error.shortMessage || error.message || "The wallet could not be connected.");
      }
      toast.error("Wallet sign-in was not completed.");
      setActive(null);
    }
  }

  return <Dialog.Root open={open} onOpenChange={(value) => { if (!active) { setOpen(value); setError(""); } }}>
    <Dialog.Trigger className="button button-primary entry-cta"><Wallet size={18} /> Connect wallet <ArrowRight size={17} /></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-card">
        <Dialog.Close className="icon-button dialog-close" aria-label="Close" disabled={Boolean(active)}><X size={18} /></Dialog.Close>
        <div className="wallet-dialog-mark" aria-hidden="true"><span /></div>
        <Dialog.Title>Connect your wallet</Dialog.Title>
        <Dialog.Description>Choose a wallet and sign a message to open your workspace on {networks[chainId].label}.</Dialog.Description>
        <div className="wallet-options">
          {branded.map(({ connector, logo }) =>
            <button type="button" className="button button-secondary wallet-option" key={connector.uid}
              onClick={() => authenticate(connector)} disabled={Boolean(active)}>
              <Image className="wallet-logo" src={logo} alt="" width={32} height={32} unoptimized />
              {connector.name}
              {active === connector.uid ? <LoaderCircle size={15} className="wallet-arrow spin" /> :
                <ArrowRight size={15} className="wallet-arrow" />}
            </button>)}
          {browserWallet && <button type="button" className="button button-secondary wallet-option wallet-option-browser"
            onClick={() => authenticate(browserWallet)} disabled={Boolean(active)}>
            Browser wallet
            {active === browserWallet.uid ? <LoaderCircle size={15} className="wallet-arrow spin" /> :
              <ArrowRight size={15} className="wallet-arrow" />}
          </button>}
        </div>
        {active && <p className="dialog-status" role="status">Continue in your wallet.</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

const chains = [networks[8453].chain, networks[84532].chain] as const;
const config = createConfig({ chains, ssr: true, storage: createStorage({}), connectors: [injected()],
  transports: { 8453: http(), 84532: http() } });

export function ConnectWallet({ chainId }: { chainId: ChainId }) {
  const [query] = useState(() => new QueryClient());
  return <WagmiProvider config={config} reconnectOnMount={false}>
    <QueryClientProvider client={query}><ConnectDialog chainId={chainId} /></QueryClientProvider>
  </WagmiProvider>;
}
