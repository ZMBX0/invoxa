"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, Wallet, X } from "lucide-react";
import { mutate, RequestError } from "@/lib/client-api";
import { tronLinkUrl } from "@/lib/blockchain/tron-link";
import type { TronWallet } from "./tron-runtime";

const pendingKey = "invoxa.nile.auth.expiry";
type Challenge = { message: string; actionId?: string };

export function ConnectTron({ origin, projectId }: { origin: string; projectId?: string }) {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const working = useRef(false);
  const home = origin + "/?network=tron-nile";

  useEffect(() => {
    let checking = false;
    const poll = async () => {
      const expiry = Number(sessionStorage.getItem(pendingKey));
      if (!expiry || document.hidden || checking) return;
      if (expiry < Date.now()) {
        sessionStorage.removeItem(pendingKey);
        setWaiting(false);
        setOpen(true);
        setError("The wallet request expired. Start again or open INVOXA inside TronLink.");
        return;
      }
      setOpen(true);
      setWaiting(true);
      checking = true;
      try {
        const result = await mutate<{ ok?: boolean }>("/api/auth/tron/verify", {});
        if (result.ok) {
          sessionStorage.removeItem(pendingKey);
          window.location.replace("/overview");
        }
      } catch (error) {
        if (error instanceof RequestError && !error.message.startsWith("Unable to reach")) {
          sessionStorage.removeItem(pendingKey);
          setWaiting(false);
          setError(error.message);
        }
      } finally {
        checking = false;
      }
    };
    const schedule = () => { void poll(); };
    const timer = window.setInterval(schedule, 8000);
    window.addEventListener("pageshow", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pageshow", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, []);

  async function connect(wallet: TronWallet) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      const { connectTron } = await import("./tron-runtime");
      const session = await connectTron(wallet, origin, projectId);
      const { message } = await mutate<Challenge>("/api/auth/tron/challenge", { address: session.address });
      await mutate("/api/auth/tron/verify", { signature: await session.signMessage(message) });
      window.location.replace("/overview");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not connect. Check your wallet and try again.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function prepare() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      const { message, actionId } = await mutate<Challenge>("/api/auth/tron/challenge", { address: address.trim(), mobile: true });
      if (!actionId) throw new Error("The wallet request could not be prepared.");
      setLink(tronLinkUrl(home, origin, { action: "sign", signType: "signStr",
        loginAddress: address.trim(), message, actionId, callbackUrl: origin + "/api/auth/tron/callback" }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start TronLink.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger className="button button-primary entry-cta"><Wallet size={18} /> Connect wallet <ArrowRight size={17} /></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-card">
        <Dialog.Close className="icon-button dialog-close" aria-label="Close"><X size={18} /></Dialog.Close>
        <div className="wallet-dialog-mark" aria-hidden="true"><span /></div>
        <Dialog.Title>Connect your wallet</Dialog.Title>
        <Dialog.Description>Sign in on TRON Nile with a testnet wallet.</Dialog.Description>
        {waiting ? <div className="wallet-options">
          <p className="dialog-status" role="status">Approve the message in TronLink, then return to this browser or PWA. Your sign-in will resume here.</p>
          <button type="button" className="button button-secondary" onClick={() => {
            sessionStorage.removeItem(pendingKey);
            setWaiting(false);
            setLink("");
          }}>Start again</button>
        </div> : <div className="wallet-options">
          <button type="button" className="button button-secondary wallet-option" disabled={busy} onClick={() => void connect("tronlink")}>
            <Image className="wallet-logo" src="/wallets/tronlink.png" alt="" width={32} height={32} unoptimized />
            TronLink <ArrowRight size={15} className="wallet-arrow" />
          </button>
          {projectId && <button type="button" className="button button-secondary wallet-option" disabled={busy}
            onClick={() => void connect("walletconnect")}>
            <Image className="wallet-logo" src="/wallets/tokenpocket.png" alt="" width={32} height={32} unoptimized />
            TokenPocket via WalletConnect <ArrowRight size={15} className="wallet-arrow" />
          </button>}
          <a className="text-link" href={tronLinkUrl(home, origin, { action: "open" })}>Open INVOXA in TronLink</a>
          <details className="wallet-manual">
            <summary>Sign with TronLink and return here</summary>
            <label htmlFor="nile-sign-in-address">TRON Nile wallet address</label>
            <input id="nile-sign-in-address" className="field-input" value={address} autoComplete="off" spellCheck={false}
              onChange={(event) => { setAddress(event.target.value); setLink(""); }} />
            {link ? <a className="button button-secondary" href={link} onClick={() => {
              sessionStorage.setItem(pendingKey, String(Date.now() + 4 * 60 * 1000));
              setWaiting(true);
            }}>Sign in TronLink</a> : <button className="button button-secondary" type="button" disabled={busy || !address}
              onClick={() => void prepare()}>Prepare sign-in</button>}
          </details>
          <a className="text-link" href="https://www.tronlink.org/" target="_blank" rel="noreferrer">Get TronLink</a>
        </div>}
        {busy && <p className="dialog-status" role="status">Continue in your wallet.</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
