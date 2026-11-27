"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { Address, Hex } from "viem";
import type { Types } from "tronweb";
import { networks, nileId, transactionUrl } from "@/lib/blockchain/networks";
import { tronLinkUrl } from "@/lib/blockchain/tron-link";
import { mutate } from "@/lib/client-api";
import { WalletConnectPanel } from "@/components/wallet/walletconnect-panel";
import { walletPairing } from "@/components/wallet/walletconnect-pairing";

type Attempt = { reference: string; hash?: string; baseSubmitted?: boolean };
type Status = { status: string; hash?: string; reason?: string };
type Start = { reference: string; token: string; data?: Hex; hash?: string; transaction?: Types.Transaction };
type Rpc = { request(input: { method: string; params?: unknown[] }): Promise<unknown> };

export function TestnetCheckout({ publicId, origin, chainId, projectId, payable }: {
  publicId: string; origin: string; chainId: 84532 | typeof nileId; projectId?: string; payable: boolean;
}) {
  const router = useRouter();
  const api = "/api/checkout/" + publicId;
  const key = "invoxa.payment." + publicId;
  const [attempt, setAttempt] = useState<Attempt>();
  const [state, setState] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [canPoll, setCanPoll] = useState(true);
  const [error, setError] = useState("");
  const [manualHash, setManualHash] = useState("");
  const [pairing, setPairing] = useState(false);
  const pairSettings = projectId ? { origin, chainId, projectId } : undefined;
  const [payer, setPayer] = useState("");
  const [tronUrl, setTronUrl] = useState("");
  const sending = useRef(false);
  const check = useRef(false);

  useEffect(() => {
    const stored = localStorage.getItem(key);
    if (stored) {
      try {
        const recovered = JSON.parse(stored) as Attempt;
        queueMicrotask(() => setAttempt(recovered));
      } catch {
        localStorage.removeItem(key);
      }
    }
  }, [key]);

  useEffect(() => {
    if (!attempt || !canPoll || (chainId === 84532 && !attempt.hash)) return;
    let active = true;
    async function refresh() {
      if (!attempt || document.hidden || check.current) return;
      check.current = true;
      try {
        const submit = chainId === 84532 && !attempt.baseSubmitted;
        const result = await mutate<Status>(api, submit
          ? { action: "submit-base", reference: attempt.reference, hash: attempt.hash }
          : { action: "status", reference: attempt.reference });
        if (!active) return;
        setError("");
        setState(result);
        if (result.status === "verified" || result.status === "needs_review" || result.status === "failed") {
          setCanPoll(false);
          router.refresh();
        }
      } catch (error) {
        if (active) setError(error instanceof Error ? error.message : "Could not check the transaction.");
      } finally { check.current = false; }
    }
    const schedule = () => { void refresh(); };
    schedule();
    const timer = window.setInterval(schedule, 15_000);
    window.addEventListener("pageshow", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("pageshow", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [api, attempt, canPoll, chainId, router]);

  function remember(next: Attempt) {
    localStorage.setItem(key, JSON.stringify(next));
    setAttempt(next);
    setCanPoll(true);
  }

  function reset() {
    localStorage.removeItem(key);
    setAttempt(undefined);
    setState(undefined);
    setError("");
    setTronUrl("");
  }

  async function run(send: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try { await send(); }
    catch (error) { setError(error instanceof Error ? error.message : "The wallet request did not finish."); }
    finally { setBusy(false); sending.current = false; }
  }

  function begin(address: string) {
    return mutate<Start>(api, { action: "start", payer: address });
  }

  async function base(mobile: boolean) {
    if (mobile) {
      if (!projectId) return;
      const { getMobileWallet } = await import("@/components/wallet/walletconnect-runtime");
      const wallet = await getMobileWallet({ chainId: 84532, origin, projectId });
      const account = wallet.account();
      if (!account) {
        setPairing(true);
        await wallet.openPicker();
        return;
      }
      setPairing(false);
      if (account.chainId !== 84532) await wallet.switchNetwork();
      const prepared = await begin(account.address);
      remember({ reference: prepared.reference });
      const hash = await wallet.sendPayment!(account.address, prepared.token as Address, prepared.data!);
      remember({ reference: prepared.reference, hash });
      return;
    }

    const provider = (window as Window & { ethereum?: Rpc }).ethereum;
    if (!provider) throw new Error("Open this invoice in an Ethereum wallet browser or connect a mobile wallet.");
    if (await provider.request({ method: "eth_chainId" }) !== "0x14a34") {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x14a34" }] });
    }
    if (await provider.request({ method: "eth_chainId" }) !== "0x14a34") throw new Error("Switch to Base Sepolia.");
    const accounts = await provider.request({ method: "eth_requestAccounts" });
    if (!Array.isArray(accounts) || typeof accounts[0] !== "string") throw new Error("Unlock your wallet and connect an account.");
    const prepared = await begin(accounts[0]);
    remember({ reference: prepared.reference });
    if (await provider.request({ method: "eth_chainId" }) !== "0x14a34") throw new Error("The wallet network changed. Select Base Sepolia.");
    const hash = await provider.request({ method: "eth_sendTransaction", params: [
      { from: accounts[0], to: prepared.token, data: prepared.data, value: "0x0", chainId: "0x14a34" },
    ] });
    if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("The wallet did not return a valid transaction ID.");
    remember({ reference: prepared.reference, hash });
  }

  async function nile(wallet: "tronlink" | "walletconnect") {
    if (wallet === "walletconnect" && pairSettings) {
      const pair = walletPairing(pairSettings);
      await pair.ready();
      if (!pair.current()) {
        setPairing(true);
        await pair.open();
        return;
      }
      setPairing(false);
    }
    const { connectTron } = await import("@/components/wallet/tron-runtime");
    const connection = await connectTron(wallet, origin, projectId);
    const prepared = await begin(connection.address);
    if (!prepared.transaction || !prepared.hash) throw new Error("Nile could not prepare the payment.");
    remember({ reference: prepared.reference, hash: prepared.hash });
    const signed = await connection.signTransaction(prepared.transaction);
    if (signed.txID !== prepared.hash || signed.raw_data_hex !== prepared.transaction.raw_data_hex
      || signed.signature?.length !== 1) throw new Error("The wallet did not sign the prepared payment.");
    const result = await mutate<Status>(api, { action: "submit-nile", reference: prepared.reference,
      hash: signed.txID, signature: signed.signature[0].replace(/^0x/, "") });
    setState(result);
  }

  async function prepareTronApp() {
    const prepared = await begin(payer.trim());
    if (!prepared.hash || !prepared.transaction) throw new Error("Nile could not prepare the payment.");
    remember({ reference: prepared.reference, hash: prepared.hash });
    setTronUrl(tronLinkUrl(origin + "/i/" + publicId, origin, {
      action: "sign", signType: "signTransaction", loginAddress: payer.trim(),
      method: "transfer(address,uint256)", data: JSON.stringify(prepared.transaction),
      actionId: crypto.randomUUID(), callbackUrl: origin + "/api/checkout/tron-return",
    }));
  }

  async function report(event: FormEvent) {
    event.preventDefault();
    if (!attempt || !/^0x[0-9a-fA-F]{64}$/.test(manualHash.trim())) {
      setError("Enter the Base Sepolia transaction ID from your wallet.");
      return;
    }
    const hash = manualHash.trim();
    await run(async () => {
      const result = await mutate<Status>(api, { action: "submit-base", reference: attempt.reference, hash });
      setState(result);
      remember({ ...attempt, hash, baseSubmitted: true });
    });
  }

  const terminal = state && ["verified", "needs_review", "failed"].includes(state.status);
  return <div className="checkout-actions">
    {state?.status !== "verified" && payable && !attempt && <>
      <p>Pay with testnet {networks[chainId].currency}. Your wallet will show the network fee before you approve.</p>
      {chainId === nileId ? <>
        <button className="button button-primary" type="button" disabled={busy} onClick={() => void run(() => nile("tronlink"))}>Pay with TronLink</button>
        {projectId && <button className="button button-secondary" type="button" disabled={busy}
          onClick={() => void run(() => nile("walletconnect"))}>Pay with TokenPocket</button>}
        <a className="text-link" href={tronLinkUrl(origin + "/i/" + publicId, origin, { action: "open" })}>Open invoice in TronLink</a>
        <details><summary>Pay in TronLink and return here</summary>
          <form onSubmit={(event) => { event.preventDefault(); void run(prepareTronApp); }}>
            <label htmlFor="tron-payer">Payer’s Nile wallet address</label>
            <input id="tron-payer" className="field-input" value={payer} spellCheck={false} autoComplete="off" onChange={(e) => setPayer(e.target.value)} />
            <button className="button button-secondary" type="submit" disabled={busy || !payer}>Prepare TronLink payment</button>
          </form>
        </details>
      </> : <>
        <button className="button button-primary" type="button" disabled={busy} onClick={() => void run(() => base(false))}>Pay with browser wallet</button>
        {projectId && <button className="button button-secondary" type="button" disabled={busy}
          onClick={() => void run(() => base(true))}>Pay with mobile wallet</button>}
      </>}
    </>}
    {pairing && pairSettings && <div className="checkout-actions">
      <WalletConnectPanel settings={pairSettings} />
      <button type="button" className="text-link" onClick={() => {
        walletPairing(pairSettings).close();
        setPairing(false);
      }}>Close WalletConnect</button>
    </div>}
    {tronUrl && !terminal && <a className="button button-primary" href={tronUrl}>Approve and send in TronLink</a>}
    {busy && <p role="status">Continue in your wallet.</p>}
    {attempt && !terminal && <p role="status">{attempt.hash
      ? "Waiting for on-chain finality. You can return here after approving in your wallet."
      : "If you approved the payment, enter its transaction ID to resume verification."}</p>}
    {attempt?.hash && <a className="text-link" href={transactionUrl(chainId, attempt.hash)} target="_blank" rel="noreferrer">View transaction in explorer</a>}
    {attempt && !attempt.hash && chainId === 84532 && <form onSubmit={(event) => void report(event)}>
      <label htmlFor="checkout-hash">Base Sepolia transaction ID</label>
      <input id="checkout-hash" className="field-input" value={manualHash} spellCheck={false} autoComplete="off" onChange={(e) => setManualHash(e.target.value)} />
      <button className="button button-secondary" type="submit" disabled={busy || !manualHash}>Check payment</button>
    </form>}
    {state?.status === "verified" && <p role="status">Payment verified on-chain.</p>}
    {state?.reason && <p role="status">{state.reason}</p>}
    {attempt && payable && !busy && (!attempt.hash || state?.status === "failed" || (chainId === nileId && state?.status === "needs_review")) && <button type="button" className="text-link" onClick={reset}>
      Start again if no payment was sent
    </button>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </div>;
}
