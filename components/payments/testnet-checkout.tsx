"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import type { Address, Hex } from "viem";
import type { Types } from "tronweb";
import { networks, nileId, transactionUrl } from "@/lib/blockchain/networks";
import { tronLinkUrl } from "@/lib/blockchain/tron-link";
import { mutate } from "@/lib/client-api";
import { WalletConnectPanel, WalletReturnLink } from "@/components/wallet/walletconnect-panel";
import { walletPairing } from "@/components/wallet/walletconnect-pairing";

type Wallet = "tronlink" | "tokenpocket" | "browser" | "walletconnect";
type Attempt = { reference: string; hash?: string; rejected?: boolean; baseSubmitted?: boolean };
type Status = { status: string; hash?: string; reason?: string; observed?: "not_seen" | "included"; resumable?: boolean };
type Start = { reference: string; payer?: string; token: string; data?: Hex; hash?: string; transaction?: Types.Transaction };
type Rpc = { request(input: { method: string; params?: unknown[] }): Promise<unknown> };
const baseHash = /^0x[0-9a-f]{64}$/i;
const baseChain = "0x14a34";
const settled = (status?: Status) => !!status && ["verified", "needs_review", "failed"].includes(status.status);

function approvalDeclined(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? error.code : undefined;
  return code === 4001 || code === 5000;
}

function readNileApproval(result: unknown, transaction: Types.Transaction) {
  if (typeof result === "string" && result.toLowerCase() === transaction.txID) return undefined;
  if (result && typeof result === "object") {
    if ("txID" in result && (typeof result.txID !== "string" || result.txID.toLowerCase() !== transaction.txID)
      || "raw_data_hex" in result && (typeof result.raw_data_hex !== "string"
        || result.raw_data_hex.toLowerCase() !== transaction.raw_data_hex.toLowerCase())) {
      throw new Error("The wallet changed the Nile transaction. Check its activity before approving again.");
    }
    if ("txID" in result && !("signature" in result)) return undefined;
    if ("signature" in result) result = result.signature;
  }
  if (Array.isArray(result) && result.length === 1) result = result[0];
  if (typeof result !== "string" || !/^(?:0x)?[0-9a-f]{130}$/i.test(result)) {
    throw new Error("The wallet did not return a valid authorization for the prepared payment.");
  }
  return result.replace(/^0x/i, "");
}

export function TestnetCheckout({ publicId, origin, chainId, projectId, payable }: {
  publicId: string; origin: string; chainId: 84532 | typeof nileId; projectId?: string; payable: boolean;
}) {
  const router = useRouter();
  const api = "/api/checkout/" + publicId;
  const key = "invoxa.payment." + publicId;
  const invoiceUrl = origin + "/i/" + publicId;
  const [attempt, setAttempt] = useState<Attempt>();
  const [state, setState] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [checkError, setCheckError] = useState("");
  const [manualHash, setManualHash] = useState("");
  const [dialog, setDialog] = useState(false);
  const [mobileLinks, setMobileLinks] = useState({ tronLink: false, tokenPocket: false });
  const [pairing, setPairing] = useState<Wallet>();
  const [approvalWallet, setApprovalWallet] = useState<Wallet>();
  const pairSettings = useMemo(() => projectId ? { origin, chainId, projectId, purpose: "checkout" as const } : undefined,
    [origin, chainId, projectId]);
  const sending = useRef(false);
  const checking = useRef(false);

  useEffect(() => {
    function restore() {
      try {
        const stored = localStorage.getItem(key) ?? sessionStorage.getItem(key);
        setAttempt(stored ? JSON.parse(stored) as Attempt : undefined);
      } catch { /* Storage may be disabled by the host browser. */ }
      setLoaded(true);
    }
    queueMicrotask(restore);
    function sync(event: StorageEvent) {
      if (event.key === key && !sending.current) restore();
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);

  const terminal = settled(state);
  useEffect(() => {
    if (!attempt || terminal || (chainId === 84532 && attempt.rejected)) return;
    let active = true;
    async function refresh() {
      if (!attempt || document.hidden || sending.current || checking.current) return;
      checking.current = true;
      try {
        const submit = chainId === 84532 && !!attempt.hash && !attempt.baseSubmitted;
        const result = await mutate<Status>(api, submit
          ? { action: "submit-base", reference: attempt.reference, hash: attempt.hash }
          : { action: "status", reference: attempt.reference, discover: chainId === 84532 && !attempt.hash });
        if (!active) return;
        setCheckError("");
        setState(result);
        if (settled(result)) router.refresh();
      } catch {
        if (active) setCheckError("Could not check the network. INVOXA will retry automatically.");
      } finally { checking.current = false; }
    }
    const schedule = () => { void refresh(); };
    schedule();
    const timer = window.setInterval(schedule, chainId === 84532 && !attempt.hash ? 30_000 : 15_000);
    window.addEventListener("pageshow", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("pageshow", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [api, attempt, terminal, chainId, router]);

  function remember(next: Attempt) {
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch {
      try { sessionStorage.setItem(key, JSON.stringify(next)); }
      catch { /* Keep the reference for this checkout while the page stays open. */ }
    }
    setAttempt(next);
  }

  function reset() {
    try { localStorage.removeItem(key); sessionStorage.removeItem(key); }
    catch { /* The in-memory state can still be cleared. */ }
    setAttempt(undefined);
    setState(undefined);
    setError("");
    setManualHash("");
    setCheckError("");
  }

  async function run(send: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try { await send(); }
    catch (error) { setError(error instanceof Error ? error.message : "The wallet request did not finish. Check its activity."); }
    finally { setApprovalWallet(undefined); setBusy(false); sending.current = false; }
  }

  function apply(result: Status) {
    setState(result);
    if (settled(result)) router.refresh();
  }

  async function prepare(address: string) {
    if (!attempt) return mutate<Start>(api, { action: "start", payer: address });
    const result = await mutate<Status & Partial<Start>>(api, { action: "resume", reference: attempt.reference });
    apply(result);
    if (!result.token || !result.reference || !result.payer) return;
    if (chainId === nileId ? address !== result.payer : address.toLowerCase() !== result.payer.toLowerCase()) {
      throw new Error("Use the same account that started this payment.");
    }
    return { ...result, token: result.token, reference: result.reference };
  }

  async function sendBase(address: string, send: (request: Start) => Promise<unknown>) {
    const prepared = await prepare(address);
    if (!prepared?.data) return;
    const current = { reference: prepared.reference };
    remember(current);
    let hash: unknown;
    try { hash = await send(prepared); }
    catch (error) {
      if (!approvalDeclined(error)) throw new Error("The wallet did not return a transaction ID. Check its activity before trying again.");
      remember({ ...current, rejected: true });
      throw new Error("You declined the payment in your wallet. You can try again.");
    }
    if (typeof hash !== "string" || !baseHash.test(hash)) {
      throw new Error("No transaction ID was returned. Check your wallet’s activity.");
    }
    remember({ ...current, hash });
  }

  async function base(wallet: Wallet) {
    if (wallet === "walletconnect" && pairSettings) {
      const { getMobileWallet } = await import("@/components/wallet/walletconnect-runtime");
      const connected = await getMobileWallet({ ...pairSettings, chainId: 84532 });
      const account = connected.account();
      if (!account) throw new Error("Connect a wallet on Base Sepolia first.");
      await sendBase(account.address, (payment) => connected.sendPayment!(account.address, payment.token as Address, payment.data!));
      return;
    }
    const provider = (window as Window & { ethereum?: Rpc }).ethereum;
    if (!provider) throw new Error("Open the invoice in a wallet browser or connect with WalletConnect.");
    if (await provider.request({ method: "eth_chainId" }) !== baseChain) {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: baseChain }] });
    }
    const accounts = await provider.request({ method: "eth_requestAccounts" });
    if (!Array.isArray(accounts) || typeof accounts[0] !== "string") throw new Error("Unlock your wallet and connect an account.");
    const [address] = accounts;
    if (await provider.request({ method: "eth_chainId" }) !== baseChain) throw new Error("Select Base Sepolia and try again.");
    await sendBase(address, async (payment) => {
      if (await provider.request({ method: "eth_chainId" }) !== baseChain) throw new Error("The wallet network changed.");
      return provider.request({ method: "eth_sendTransaction", params: [
        { from: address, to: payment.token, data: payment.data, value: "0x0", chainId: baseChain },
      ] });
    });
  }

  async function nile(wallet: Wallet) {
    const { connectTron } = await import("@/components/wallet/tron-runtime");
    const connection = await connectTron(wallet === "browser" ? "tronlink" : wallet, origin, projectId, "checkout");
    const prepared = await prepare(connection.address);
    if (!prepared?.transaction || !prepared.hash) return;
    remember({ reference: prepared.reference, hash: prepared.hash });
    const signed = await connection.signTransaction(prepared.transaction);
    const signature = readNileApproval(signed, prepared.transaction);
    const result = await mutate<Status>(api, signature
      ? { action: "submit-nile", reference: prepared.reference, hash: prepared.hash, signature }
      : { action: "status", reference: prepared.reference });
    apply(result);
  }

  async function approve(wallet: Wallet) {
    setDialog(false);
    setPairing(undefined);
    setApprovalWallet(wallet);
    if (!attempt || chainId === nileId || attempt.rejected) {
      if (chainId === nileId) await nile(wallet);
      else await base(wallet);
    }
  }

  function choose(wallet: Wallet) {
    void run(async () => {
      if (wallet === "tronlink" && !window.tron?.isTronLink && !window.tronLink) {
        throw new Error("TronLink is unavailable here. Unlock the extension or open the invoice in TronLink’s mobile browser.");
      }
      if (wallet !== "walletconnect" || !pairSettings) return approve(wallet);
      const pair = walletPairing(pairSettings);
      await pair.ready();
      if (pair.current()) return approve(wallet);
      setPairing(wallet);
      void pair.open(chainId === nileId ? "tokenpocket" : undefined);
    });
  }

  const approveAfterPairing = useEffectEvent(() => { void run(() => approve("walletconnect")); });
  useEffect(() => {
    if (!pairing || !pairSettings) return;
    const pair = walletPairing(pairSettings);
    function resume() {
      if (document.hidden || pair.snapshot().open || !pair.current() || sending.current) return;
      approveAfterPairing();
    }
    const unsubscribe = pair.subscribe(resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    queueMicrotask(resume);
    return () => {
      unsubscribe();
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [pairing, pairSettings]);

  function closeDialog(open: boolean) {
    if (!open && busy) return;
    setDialog(open);
    if (open) return;
    if (pairing && pairSettings) walletPairing(pairSettings).close();
    setPairing(undefined);
  }

  async function report(event: FormEvent) {
    event.preventDefault();
    const hash = manualHash.trim();
    if (!attempt || !baseHash.test(hash)) {
      setError("Enter the Base Sepolia transaction ID from your wallet.");
      return;
    }
    await run(async () => {
      const result = await mutate<Status>(api, { action: "submit-base", reference: attempt.reference, hash });
      remember({ reference: attempt.reference, hash, baseSubmitted: true });
      apply(result);
    });
  }

  const isNile = chainId === nileId;
  const tokenPocketLink = "tpdapp://open?params=" + encodeURIComponent(JSON.stringify({ url: invoiceUrl, source: "INVOXA" }));
  const tronLink = tronLinkUrl(invoiceUrl, origin, { action: "open" });
  const tronLinkLabel = <><Image className="wallet-logo" src="/wallets/tronlink.png" alt="" width={32} height={32} unoptimized />TronLink</>;
  const tokenPocketLabel = <><Image className="wallet-logo" src="/wallets/tokenpocket.png" alt="" width={32} height={32} unoptimized />TokenPocket</>;
  const openApproval = () => {
    const mobile = window.matchMedia("(pointer: coarse) and (max-width: 1024px)").matches;
    setMobileLinks({ tronLink: mobile && !window.tron?.isTronLink && !window.tronLink,
      tokenPocket: mobile && !window.tokenpocket });
    setError("");
    setDialog(true);
  };
  const canResume = attempt && payable && !terminal && (isNile ? state?.resumable : attempt.rejected);
  const statusMessage = attempt && !terminal ? state?.observed === "included"
    ? "Payment found. Waiting for blockchain finality."
    : attempt.hash ? isNile
      ? state?.resumable
        ? "Nile has not seen the payment yet. Resume the same wallet approval if it was interrupted."
        : "Checking whether this payment reached Nile. INVOXA will let you know when you can retry."
      : "Looking up this payment on Base Sepolia. Do not send it again."
    : !attempt.rejected && "If you approved the payment, enter its transaction ID from your wallet." : null;
  return <div className="checkout-actions">
    {payable && !attempt && <>
      <p>Testnet payment in {networks[chainId].currency}. Check the network fee before approving.</p>
      <button className="button button-primary" type="button" disabled={!loaded || busy} onClick={openApproval}>Pay</button>
    </>}
    <Dialog.Root open={dialog} onOpenChange={closeDialog}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-card">
          <Dialog.Title>Choose a wallet</Dialog.Title>
          <Dialog.Description>Testnet · {networks[chainId].label}</Dialog.Description>
          {pairing && pairSettings ? <WalletConnectPanel settings={pairSettings} walletOnly={isNile} /> : <div className="wallet-options">
            {isNile ? <>
              {mobileLinks.tronLink ? <a className="button button-secondary wallet-option" href={tronLink}>{tronLinkLabel}</a>
                : <button className="button button-secondary wallet-option" type="button" disabled={busy}
                  onClick={() => choose("tronlink")}>{tronLinkLabel}</button>}
              {mobileLinks.tokenPocket ? <a className="button button-secondary wallet-option" href={tokenPocketLink}>{tokenPocketLabel}</a>
                : <button className="button button-secondary wallet-option" type="button" disabled={busy} onClick={() => {
                  if (window.tokenpocket) choose("tokenpocket");
                  else if (pairSettings) choose("walletconnect");
                  else setError("Open this invoice in TokenPocket and select Nile.");
                }}>{tokenPocketLabel}</button>}
              <p className="dialog-status">Select Nile in your wallet. If your messenger blocks wallet links, open the invoice in Safari or Chrome.</p>
            </> : <button className="button button-secondary wallet-option" type="button" disabled={busy} onClick={() => choose("browser")}>
              Browser wallet
            </button>}
            {projectId && <button className="button button-secondary wallet-option" type="button" disabled={busy} onClick={() => choose("walletconnect")}>
              <Image className="wallet-logo" src="/wallets/walletconnect.svg" alt="" width={32} height={32} unoptimized />WalletConnect
            </button>}
          </div>}
          {error && <p className="field-error" role="alert">{error}</p>}
          <Dialog.Close asChild><button className="text-link" type="button" disabled={busy}>Close</button></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    {busy && !dialog && <p role="status">Approve the payment in your wallet, then return to this invoice.</p>}
    {busy && approvalWallet === "walletconnect" && pairSettings && <WalletReturnLink settings={pairSettings} />}
    {!busy && statusMessage && <p role="status">{statusMessage}</p>}
    {(state?.hash || attempt?.hash) && <a className="text-link" href={transactionUrl(chainId, state?.hash || attempt?.hash || "")} target="_blank" rel="noreferrer">View transaction in explorer</a>}
    {attempt && !attempt.hash && !attempt.rejected && !isNile && !terminal && !busy && <form onSubmit={(event) => void report(event)}>
      <label htmlFor="checkout-hash">Base Sepolia transaction ID</label>
      <input id="checkout-hash" className="field-input" value={manualHash} spellCheck={false} autoComplete="off" onChange={(event) => setManualHash(event.target.value)} />
      <button className="button button-secondary" type="submit" disabled={!manualHash}>Check payment</button>
    </form>}
    {canResume && !busy && <button type="button" className="button button-primary" onClick={openApproval}>Resume wallet approval</button>}
    {state?.status === "verified" && <p role="status">Payment verified on-chain.</p>}
    {state?.reason && <p role="status">{state.reason}</p>}
    {state?.status === "needs_review" && <p>Share the transaction ID with the recipient before making another payment.</p>}
    {state?.status === "failed" && payable && <button type="button" className="button button-primary" onClick={() => { reset(); openApproval(); }}>Try payment again</button>}
    {checkError && !terminal && <p role="status">{checkError}</p>}
    {error && !dialog && <p className="field-error" role="alert">{error}</p>}
  </div>;
}
