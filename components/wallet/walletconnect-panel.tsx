"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import { CopyButton } from "@/components/ui/client-controls";
import { nileId } from "@/lib/blockchain/networks";
import { walletPairing, type PairingSettings } from "./walletconnect-pairing";

const tokenPocket = { name: "TokenPocket", icon: "/wallets/tokenpocket.png", pairingUrl: "tpoutside://wc?uri=" };
const metaMask = { name: "MetaMask", icon: "/wallets/metamask.png", pairingUrl: "metamask://wc?uri=" };
const rainbow = { name: "Rainbow", icon: "/wallets/rainbow.png", pairingUrl: "rainbow://wc?uri=" };

export function WalletConnectPanel({ settings, walletOnly = false }: { settings: PairingSettings; walletOnly?: boolean }) {
  const pair = walletPairing(settings);
  const state = useSyncExternalStore(pair.subscribe, pair.snapshot, pair.serverSnapshot);
  const [qr, setQr] = useState<{ uri: string; image: string }>();
  useEffect(() => {
    const uri = state.uri;
    if (!uri) return;
    let active = true;
    void import("qrcode").then((module) => module.toDataURL(uri, { width: 216, margin: 3 })).then((image) => {
      if (active) setQr({ uri, image });
    }).catch(() => {});
    return () => { active = false; };
  }, [state.uri]);

  if (state.error) return <div className="wallet-options">
    <p className="field-error" role="alert">{state.error}</p>
    <button className="button button-secondary" type="button" onClick={() => { pair.close(); void pair.open(); }}>Try again</button>
  </div>;
  if (!state.open && pair.current()) return <p role="status" className="dialog-status">Wallet connected. Continue in INVOXA.</p>;
  if (!state.uri) return <p className="dialog-status" role="status">{state.step === "proposal" ? "Creating a pairing code…" : "Connecting to the WalletConnect relay…"}</p>;
  const wallets = settings.chainId === nileId ? [tokenPocket] : [metaMask, rainbow];
  return <div className="wallet-options">
    <p className="dialog-status">{walletOnly ? "Open TokenPocket to approve TRON Nile." : "Scan with a wallet that supports the selected testnet."}</p>
    {wallets.map((wallet) => <a key={wallet.name} className="button button-secondary wallet-option"
      href={wallet.pairingUrl + encodeURIComponent(state.uri!)}>
      <Image src={wallet.icon} alt="" width={32} height={32} className="wallet-logo" unoptimized />
      Open {wallet.name}
    </a>)}
    {!walletOnly && qr?.uri === state.uri && <Image className="wallet-qr" src={qr.image} width={216} height={216} alt="WalletConnect pairing QR code" unoptimized />}
    {!walletOnly && <CopyButton value={state.uri} label="Copy pairing link" feedback="Pairing link copied" />}
    <p className="dialog-status">After approving, return here to sign in your wallet. Use the app switcher if it stays open.</p>
  </div>;
}
