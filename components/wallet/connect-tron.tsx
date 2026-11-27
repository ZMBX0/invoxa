"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, Wallet, X } from "lucide-react";
import { mutate } from "@/lib/client-api";
import { nileId } from "@/lib/blockchain/networks";
import { tronLinkUrl } from "@/lib/blockchain/tron-link";
import { WalletConnectPanel, WalletReturnLink } from "./walletconnect-panel";
import { walletPairing, type PairingSettings } from "./walletconnect-pairing";

const relayKey = "invoxa.nile.walletconnect.v3";
type Choice = "tokenpocket" | "walletconnect";
const noop = () => () => {};
const empty = () => undefined;

function onPhone() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function relayExpiry(next?: number | null) {
  try {
    if (next === undefined) return Number(sessionStorage.getItem(relayKey));
    if (next === null) sessionStorage.removeItem(relayKey);
    else sessionStorage.setItem(relayKey, String(next));
  } catch { /* Pairing still works in this tab when storage is unavailable. */ }
  return 0;
}

export function ConnectTron({ origin, projectId }: { origin: string; projectId?: string }) {
  const [open, setOpen] = useState(false);
  const [openInTronLink, setOpenInTronLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<Choice>();
  const [error, setError] = useState("");
  const working = useRef(false);
  const attemptExpiry = useRef(0);
  const home = origin + "/?network=tron-nile";
  const settings = useMemo<PairingSettings | undefined>(() => projectId ? { chainId: nileId, origin, projectId } : undefined, [origin, projectId]);
  const pair = settings ? walletPairing(settings) : undefined;
  const pairing = useSyncExternalStore(pair?.subscribe ?? noop, pair?.snapshot ?? empty, empty);

  const authenticate = useCallback(async (wallet: "tronlink" | "walletconnect") => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      const { connectTron } = await import("./tron-runtime");
      const session = await connectTron(wallet, origin, projectId);
      const { message } = await mutate<{ message: string }>("/api/auth/tron/challenge", { address: session.address });
      await mutate("/api/auth/tron/verify", { signature: await session.signMessage(message) });
      window.location.replace("/overview");
    } catch (cause) {
      setError(typeof cause === "string" ? cause : cause instanceof Error ? cause.message : "Wallet sign-in failed. Try again.");
    } finally {
      attemptExpiry.current = 0;
      relayExpiry(null);
      setChoice(undefined);
      setBusy(false);
      working.current = false;
    }
  }, [origin, projectId]);

  useEffect(() => {
    if (!pair) return;
    let active = true;
    const resume = async () => {
      const expiry = attemptExpiry.current || relayExpiry();
      if (expiry <= Date.now() || document.hidden || working.current || pair.snapshot().open) return;
      await pair.ready().catch(() => {});
      if (active && pair.current() && (attemptExpiry.current || relayExpiry()) > Date.now()) {
        setOpen(true);
        await authenticate("walletconnect");
      }
    };
    const handle = () => { void resume(); };
    const unsubscribe = pair.subscribe(handle);
    window.addEventListener("pageshow", handle);
    document.addEventListener("visibilitychange", handle);
    queueMicrotask(handle);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener("pageshow", handle);
      document.removeEventListener("visibilitychange", handle);
    };
  }, [authenticate, pair]);

  function start() {
    if (working.current) return;
    if (onPhone() && !window.tron?.isTronLink && !window.tronLink && !window.tronWeb) {
      setError("");
      setOpenInTronLink(true);
      return;
    }
    void authenticate("tronlink");
  }

  function connectRelay(next: Choice) {
    if (!pair || busy || working.current) return;
    setChoice(next);
    setError("");
    attemptExpiry.current = Date.now() + 5 * 60_000;
    relayExpiry(attemptExpiry.current);
    void pair.open(next === "tokenpocket" ? "tokenpocket" : undefined);
  }

  function reset() {
    attemptExpiry.current = 0;
    relayExpiry(null);
    pair?.close();
    setOpenInTronLink(false);
    setChoice(undefined);
    setError("");
  }

  const inPairing = Boolean(choice && settings && pairing?.open);
  return <Dialog.Root open={open} onOpenChange={(next) => {
    if (!next && busy) return;
    if (!next) reset();
    setOpen(next);
  }}>
    <Dialog.Trigger className="button button-primary entry-cta"><Wallet size={18} /> Connect wallet <ArrowRight size={17} /></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-card">
        <Dialog.Close className="icon-button dialog-close" disabled={busy} aria-label="Close"><X size={18} /></Dialog.Close>
        <div className="wallet-dialog-mark" aria-hidden="true"><span /></div>
        <Dialog.Title>Connect your wallet</Dialog.Title>
        <Dialog.Description>Sign in on TRON Nile with a testnet wallet.</Dialog.Description>
        {inPairing && settings ? <>
          <WalletConnectPanel settings={settings} walletOnly={choice === "tokenpocket"} />
          <button className="text-link" type="button" onClick={reset}>Back to wallet options</button>
        </> : openInTronLink ? <div className="wallet-options">
          <p className="dialog-status">Select Nile in TronLink, then open INVOXA in its built-in browser and connect there.</p>
          <a className="button button-primary" href={tronLinkUrl(home, origin, { action: "open" })}>Open INVOXA in TronLink</a>
          <button className="text-link" type="button" onClick={reset}>Back to wallet options</button>
        </div> : <div className="wallet-options">
          <button type="button" disabled={busy} className="button button-secondary wallet-option" onClick={() => void start()}>
            <Image className="wallet-logo" src="/wallets/tronlink.png" alt="" width={32} height={32} unoptimized />
            TronLink <ArrowRight size={15} className="wallet-arrow" />
          </button>
          {settings && <>
            <button className="button button-secondary wallet-option" type="button" disabled={busy} onClick={() => connectRelay("tokenpocket")}>
              <Image className="wallet-logo" src="/wallets/tokenpocket.png" alt="" width={32} height={32} unoptimized />
              TokenPocket <ArrowRight size={15} className="wallet-arrow" />
            </button>
            <button className="button button-secondary wallet-option" type="button" disabled={busy} onClick={() => connectRelay("walletconnect")}>
              <Image className="wallet-logo" src="/wallets/walletconnect.svg" alt="" width={32} height={32} unoptimized /> WalletConnect <ArrowRight size={15} className="wallet-arrow" />
            </button>
          </>}
          {error && <a className="text-link" href={tronLinkUrl(home, origin, { action: "open" })}>Open INVOXA in TronLink</a>}
        </div>}
        {busy && <p className="dialog-status" role="status">Continue in your wallet.</p>}
        {busy && choice && settings && <WalletReturnLink settings={settings} />}
        {error && <p className="field-error" role="alert">{error}</p>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
