"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, QrCode, Wallet, X } from "lucide-react";
import { mutate, RequestError } from "@/lib/client-api";
import { nileId } from "@/lib/blockchain/networks";
import { tronLinkUrl } from "@/lib/blockchain/tron-link";
import { WalletConnectPanel } from "./walletconnect-panel";
import { walletPairing, type PairingSettings } from "./walletconnect-pairing";

const mobileKey = "invoxa.nile.mobile.v2";
const relayKey = "invoxa.nile.walletconnect.v2";
type Mobile = { phase: "discover" | "sign"; expiry: number; link: string };
type Choice = "tokenpocket" | "walletconnect";
const noop = () => () => {};
const empty = () => undefined;

function onPhone() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function mobileState(): Mobile | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(mobileKey) ?? "null") as Mobile | null;
    if (saved && ["discover", "sign"].includes(saved.phase) && saved.expiry > Date.now()
      && saved.link.startsWith("tronlinkoutside://pull.activity?param=")) return saved;
  } catch { /* An unavailable browser store is handled as an expired handoff. */ }
}

export function ConnectTron({ origin, projectId }: { origin: string; projectId?: string }) {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [mobile, setMobile] = useState<Mobile>();
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<Choice>();
  const [error, setError] = useState("");
  const working = useRef(false);
  const home = origin + "/?network=tron-nile";
  const callbackUrl = origin + "/api/auth/tron/callback";
  const settings = useMemo<PairingSettings | undefined>(() => projectId ? { chainId: nileId, origin, projectId } : undefined, [origin, projectId]);
  const pair = settings ? walletPairing(settings) : undefined;
  const pairing = useSyncExternalStore(pair?.subscribe ?? noop, pair?.snapshot ?? empty, empty);

  const remember = useCallback((next?: Mobile) => {
    try {
      if (next) sessionStorage.setItem(mobileKey, JSON.stringify(next));
      else sessionStorage.removeItem(mobileKey);
    } catch { /* Keep the in-memory handoff active. */ }
    setMobile(next);
  }, []);

  const prepareSign = useCallback(async (wallet: string) => {
    const { message, actionId } = await mutate<{ message: string; actionId: string }>("/api/auth/tron/challenge", {
      address: wallet, mobile: true,
    });
    remember({ phase: "sign", expiry: Date.now() + 4.5 * 60_000,
      link: tronLinkUrl(home, origin, { action: "sign", signType: "signStr", loginAddress: wallet, message, actionId, callbackUrl }) });
  }, [callbackUrl, home, origin, remember]);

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
      sessionStorage.removeItem(relayKey);
      setChoice(undefined);
      setBusy(false);
      working.current = false;
    }
  }, [origin, projectId]);

  useEffect(() => {
    if (!pair) return;
    let active = true;
    const resume = async () => {
      const expiry = Number(sessionStorage.getItem(relayKey));
      if (expiry <= Date.now() || document.hidden || working.current || pair.snapshot().open) return;
      await pair.ready().catch(() => {});
      if (active && pair.current() && Number(sessionStorage.getItem(relayKey)) > Date.now()) {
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

  useEffect(() => {
    let checking = false;
    const poll = async () => {
      if (document.hidden || checking || working.current) return;
      const saved = mobile ?? mobileState();
      if (!saved) return;
      setOpen(true);
      setMobile(saved);
      if (saved.expiry <= Date.now()) {
        remember();
        setError("The TronLink request expired. Start again.");
        return;
      }
      checking = true;
      try {
        if (saved.phase === "discover") {
          const result = await mutate<{ address?: string }>("/api/auth/tron/discover", { action: "status" });
          if (result.address) await prepareSign(result.address);
        } else {
          const result = await mutate<{ ok?: boolean }>("/api/auth/tron/verify", {});
          if (result.ok) {
            remember();
            window.location.replace("/overview");
          }
        }
      } catch (cause) {
        if (cause instanceof RequestError && !cause.message.startsWith("Unable to reach")) {
          remember();
          setError(cause.message);
        }
      } finally { checking = false; }
    };
    const schedule = () => { void poll(); };
    const timer = window.setInterval(schedule, 8000);
    window.addEventListener("pageshow", schedule);
    document.addEventListener("visibilitychange", schedule);
    queueMicrotask(schedule);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pageshow", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [mobile, prepareSign, remember]);

  async function start() {
    if (working.current) return;
    if (!onPhone() || window.tron?.isTronLink || window.tronLink || window.tronWeb) {
      await authenticate("tronlink");
      return;
    }
    setError("");
    setBusy(true);
    working.current = true;
    try {
      const { actionId } = await mutate<{ actionId: string }>("/api/auth/tron/discover", { action: "start" });
      remember({ phase: "discover", expiry: Date.now() + 4.5 * 60_000,
        link: tronLinkUrl(home, origin, { action: "login", actionId, callbackUrl }) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare the TronLink request.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  function connectRelay(next: Choice) {
    if (!pair || busy || working.current) return;
    setChoice(next);
    setError("");
    sessionStorage.setItem(relayKey, String(Date.now() + 5 * 60_000));
    if (pair.current()) void authenticate("walletconnect");
    else void pair.open();
  }

  function reset() {
    sessionStorage.removeItem(relayKey);
    pair?.close();
    remember();
    setChoice(undefined);
    setAddress("");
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
        </> : mobile ? <div className="wallet-options">
          <p className="dialog-status" role="status">{mobile.phase === "discover"
            ? "Approve the connection in TronLink, then return here to continue."
            : "Sign the INVOXA message in TronLink, then return here to finish signing in."}</p>
          <a className="button button-primary" href={mobile.link}>{mobile.phase === "discover" ? "Open TronLink" : "Sign in TronLink"}</a>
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
              <QrCode size={22} /> WalletConnect <ArrowRight size={15} className="wallet-arrow" />
            </button>
          </>}
          {error && <details className="wallet-manual">
            <summary>TronLink connection help</summary>
            <a className="text-link" href={tronLinkUrl(home, origin, { action: "open" })}>Open INVOXA inside TronLink</a>
            <label htmlFor="nile-sign-in-address">TRON Nile wallet address</label>
            <input id="nile-sign-in-address" className="field-input" autoComplete="off" spellCheck={false}
              value={address} onChange={(event) => setAddress(event.target.value)} />
            <button className="button button-secondary" type="button" disabled={busy || !address}
              onClick={() => void prepareSign(address.trim()).catch((cause) => setError(String(cause)))}>Prepare sign-in</button>
          </details>}
        </div>}
        {busy && <p className="dialog-status" role="status">Continue in your wallet.</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
