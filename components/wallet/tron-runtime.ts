"use client";

import type { Types } from "tronweb";
import { nileChainId, nileId } from "@/lib/blockchain/networks";
import { tronAddress } from "@/lib/blockchain/tron-address";
import { bounded, walletPairing, type PairingPurpose } from "./walletconnect-pairing";

export type TronWallet = "tronlink" | "tokenpocket" | "walletconnect";

const officialNileHosts = new Set(["https://nile.trongrid.io", "https://api.nileex.io"]);

function isOfficialNileHost(value?: string) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && officialNileHosts.has(url.origin);
  } catch { return false; }
}

let tronLink: Promise<import("@tronweb3/tronwallet-adapter-tronlink").TronLinkAdapter> | undefined;
let tokenPocket: Promise<import("@tronweb3/tronwallet-adapter-tokenpocket").TokenPocketAdapter> | undefined;

async function injectedTokenPocket() {
  tokenPocket ??= import("@tronweb3/tronwallet-adapter-tokenpocket")
    .then(({ TokenPocketAdapter }) => new TokenPocketAdapter({ openAppWithDeeplink: false }));
  const wallet = await tokenPocket;
  try { if (!wallet.connected) await wallet.connect(); }
  catch (error) {
    if (error instanceof Error && error.name === "WalletNotFoundError") {
      throw new Error("Install or unlock TokenPocket, open the invoice in its mobile browser, or use WalletConnect.");
    }
    throw error;
  }
  if (!wallet.address) throw new Error("Unlock TokenPocket and open the invoice in its browser.");
  const address = tronAddress(wallet.address);

  async function ensure() {
    if (!wallet.connected || wallet.address !== address) throw new Error("The TokenPocket account changed. Connect again.");
    const injected = window.tokenpocket;
    const tronWeb = injected?.tronWeb || injected?.tron?.tronWeb || undefined;
    if (tronWeb?.defaultAddress?.base58 === address && isOfficialNileHost(tronWeb.fullNode?.host)) return;
    const network = await bounded(wallet.network(), 4000, "TokenPocket could not read its selected network.");
    if (network.chainId !== nileChainId) throw new Error("Select TRON Nile in TokenPocket and try again.");
  }
  await ensure();
  return {
    address,
    async signMessage(message: string) { await ensure(); return wallet.signMessage(message); },
    async signTransaction(transaction: Types.Transaction) { await ensure(); return wallet.signTransaction(transaction); },
  };
}

async function injectedTron(origin: string) {
  tronLink ??= import("@tronweb3/tronwallet-adapter-tronlink").then(({ TronLinkAdapter }) => new TronLinkAdapter({
    openAppWithDeeplink: false, dappName: "INVOXA", dappIcon: origin + "/icons/pwa-192.png",
  }));
  const wallet = await tronLink;
  try { if (!wallet.connected) await wallet.connect(); }
  catch (error) {
    if (error instanceof Error && error.name === "WalletNotFoundError") {
      throw new Error("Install or unlock TronLink, or open this invoice in its mobile browser with Nile selected.");
    }
    throw error;
  }
  if (!wallet.address) throw new Error("Unlock TronLink or install the extension, then try again.");
  const address = tronAddress(wallet.address);

  async function checkNetwork() {
    const extension = window.tron;
    // Use the injected provider when available. Older TronLink versions expose
    // their selected official node through their account-bound TronWeb.
    let chain: unknown;
    try {
      if (extension?.isTronLink) chain = await bounded(
        Promise.resolve(extension.request({ method: "eth_chainId" })), 2000, "TronLink provider unavailable.");
    } catch { /* Older providers may not implement eth_chainId. */ }
    if (typeof chain === "string" && /^0x[0-9a-f]+$/i.test(chain)) {
      if (chain.toLowerCase() === nileChainId) return;
      throw new Error("Select TRON Nile in TronLink and try again.");
    }
    const tronWeb = extension?.isTronLink && extension.tronWeb || window.tronLink?.tronWeb || window.tronWeb;
    if (tronWeb && tronWeb.defaultAddress?.base58 === address && isOfficialNileHost(tronWeb.fullNode?.host)) return;
    try {
      const network = await bounded(wallet.network(), 4000, "TronLink network detection timed out.");
      if (network.chainId === nileChainId) return;
    } catch {
      throw new Error("TronLink could not read its RPC. Select Nile with the official Nile endpoint, then retry.");
    }
    throw new Error("Select TRON Nile in TronLink and try again.");
  }

  async function ensure() {
    if (!wallet.connected || wallet.address !== address) throw new Error("The TronLink account changed. Connect again.");
    await checkNetwork();
  }
  await ensure();
  return {
    address,
    async signMessage(message: string) { await ensure(); return wallet.signMessage(message); },
    async signTransaction(transaction: Types.Transaction) { await ensure(); return wallet.signTransaction(transaction); },
  };
}

export async function connectTron(wallet: TronWallet, origin: string, projectId?: string, purpose?: PairingPurpose) {
  if (wallet === "tronlink") return injectedTron(origin);
  if (wallet === "tokenpocket") return injectedTokenPocket();
  if (!projectId) throw new Error("WalletConnect isn't configured for this environment.");
  const pair = walletPairing({ chainId: nileId, origin, projectId, purpose });
  await pair.ready();
  const current = pair.current();
  if (!current) throw new Error("Pair your wallet with WalletConnect on TRON Nile first.");
  const address = tronAddress(current.address);
  return {
    address,
    async signMessage(message: string) {
      const response = await pair.request<{ signature?: string }>(address, "tron_signMessage", { address, message });
      if (!response?.signature) throw new Error("The wallet did not return a TRON message signature.");
      return response.signature;
    },
    async signTransaction(transaction: Types.Transaction) {
      // Match the documented v1/v2 transaction envelope used by the TRON adapter.
      const params = current.session.sessionProperties?.tron_method_version === "v1"
        ? { address, transaction } : { address, transaction: { transaction } };
      const result = await pair.request<Types.SignedTransaction | { transaction: Types.SignedTransaction }>(
        address, "tron_signTransaction", params,
      );
      return result && typeof result === "object" && "transaction" in result ? result.transaction : result;
    },
  };
}
