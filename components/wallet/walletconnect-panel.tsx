"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import { CopyButton } from "@/components/ui/client-controls";
import { walletPairing, type PairingSettings } from "./walletconnect-pairing";
import { walletOptions } from "./wallet-routes";

const phoneQuery = "(pointer: coarse) and (max-width: 1024px)";
const isPhone = () => window.matchMedia(phoneQuery).matches;
const serverDesktop = () => false;
function subscribePhone(change: () => void) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

export function WalletReturnLink({ settings }: { settings: PairingSettings }) {
  const mobile = useSyncExternalStore(subscribePhone, isPhone, serverDesktop);
  const wallet = walletPairing(settings).returnWallet();
  return mobile && wallet ? <a className="button button-secondary" href={wallet.scheme}>Open {wallet.name} to approve</a> : null;
}

export function WalletConnectPanel({ settings, walletOnly = false }: { settings: PairingSettings; walletOnly?: boolean }) {
  const pair = walletPairing(settings);
  const state = useSyncExternalStore(pair.subscribe, pair.snapshot, pair.serverSnapshot);
  const mobile = useSyncExternalStore(subscribePhone, isPhone, serverDesktop);
  const [showQr, setShowQr] = useState(false);
  const [qr, setQr] = useState<{ uri: string; image: string }>();
  const qrVisible = !mobile || showQr;
  useEffect(() => {
    const uri = state.uri;
    if (!uri || !qrVisible) return;
    let active = true;
    void import("qrcode").then((module) => module.toDataURL(uri, { width: 216, margin: 3 })).then((image) => {
      if (active) setQr({ uri, image });
    }).catch(() => {});
    return () => { active = false; };
  }, [qrVisible, state.uri]);

  if (state.error) return <div className="wallet-options">
    <p className="field-error" role="alert">{state.error}</p>
    <button className="button button-secondary" type="button" onClick={() => {
      pair.close();
      void pair.open(walletOnly ? "tokenpocket" : undefined);
    }}>Try again</button>
  </div>;
  if (!state.open && pair.current()) return <p role="status" className="dialog-status">Wallet connected. Continue in INVOXA.</p>;
  const uri = state.uri;
  if (!uri) return <p className="dialog-status" role="status">{state.step === "proposal" ? "Creating a pairing code…" : "Connecting to the WalletConnect relay…"}</p>;
  const wallets = walletOptions(settings.chainId);
  return <div className="wallet-options">
    {wallets.map((wallet) => <a key={wallet.id} className="button button-secondary wallet-option"
      href={wallet.scheme + "wc?uri=" + encodeURIComponent(uri)} onClick={() => pair.choose(wallet.id)}>
      <Image src={wallet.icon} alt="" width={32} height={32} className="wallet-logo" unoptimized />
      Open {wallet.name}
    </a>)}
    {mobile && !showQr && <button type="button" className="text-link" onClick={() => setShowQr(true)}>Show pairing QR code</button>}
    {qrVisible && qr?.uri === uri && <Image className="wallet-qr" src={qr.image} width={216} height={216} alt="WalletConnect pairing QR code" unoptimized />}
    {qrVisible && <CopyButton value={uri} label="Copy pairing link" feedback="Pairing link copied" />}
    <p className="dialog-status">After approving, return here to continue. Use the app switcher if needed.</p>
  </div>;
}
