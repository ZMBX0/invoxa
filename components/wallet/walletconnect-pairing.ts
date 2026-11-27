"use client";

import type { SignClient } from "@walletconnect/sign-client";
import type { EvmChainId } from "@/lib/blockchain/networks";
import { nileChainId, nileId } from "@/lib/blockchain/networks";

import { approvedWallet, walletOptions, type WalletChoice } from "./wallet-routes";

export type PairingPurpose = "signin" | "checkout";
export type PairingSettings = { purpose?: PairingPurpose; chainId: EvmChainId | typeof nileId; origin: string; projectId: string };
type Client = Awaited<ReturnType<typeof SignClient.init>>;
type Session = ReturnType<Client["session"]["get"]>;
type Snapshot = { open: boolean; uri?: string; error?: string; step?: "relay" | "proposal" };
const closed: Snapshot = { open: false };
const clients = new Map<string, Promise<Client>>();
const pairings = new Map<string, WalletPairing>();

export function bounded<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(message)), ms);
    void work.then(
      (result) => { clearTimeout(timeout); resolve(result); },
      (error: unknown) => { clearTimeout(timeout); reject(error); },
    );
  });
}

function scope(settings: PairingSettings) {
  return settings.chainId + ":" + (settings.purpose ?? "signin");
}

function clientFor(settings: PairingSettings) {
  const { origin, projectId } = settings;
  const key = origin + "|" + projectId + "|" + scope(settings);
  let pending = clients.get(key);
  if (!pending) {
    const initialize = import("@walletconnect/sign-client").then(({ SignClient }) => SignClient.init({
      projectId, customStoragePrefix: "invoxa:v3:" + scope(settings), relayUrl: "wss://relay.walletconnect.org",
      metadata: { name: "INVOXA", description: "Stablecoin invoicing", url: origin,
        icons: [origin + "/icons/pwa-192.png"] },
    }));
    pending = bounded(initialize, 18_000, "WalletConnect relay could not be reached. Check your connection and try again.").catch((error: unknown) => {
      clients.delete(key);
      throw error;
    });
    clients.set(key, pending);
  }
  return pending;
}

export class WalletPairing {
  private state: Snapshot = closed;
  private client?: Client;
  private topic?: string;
  private selection?: WalletChoice;
  private attempt = 0;
  private readonly listeners = new Set<() => void>();
  private readonly namespace;
  private readonly chain;
  private readonly methods;
  private readonly events;

  constructor(private readonly settings: PairingSettings) {
    const tron = settings.chainId === nileId;
    this.namespace = tron ? "tron" : "eip155";
    this.chain = this.namespace + ":" + (tron ? nileChainId : settings.chainId);
    this.methods = settings.purpose === "checkout" ? [tron ? "tron_signTransaction" : "eth_sendTransaction"]
      : tron ? ["tron_signMessage", "tron_signTransaction"] : ["personal_sign", "eth_sendTransaction"];
    this.events = ["accountsChanged", "chainChanged"];
  }

  snapshot = () => this.state;
  serverSnapshot = () => closed;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private set(next: Snapshot) {
    this.state = next;
    this.notify();
  }

  private notify = () => { this.listeners.forEach((listen) => listen()); };

  private rememberTopic(topic?: string) {
    this.topic = topic;
    try {
      const key = "invoxa.wc.topic.v3:" + scope(this.settings) + ":" + this.settings.projectId;
      const storage = this.settings.purpose === "checkout" ? localStorage : sessionStorage;
      if (topic) storage.setItem(key, topic);
      else storage.removeItem(key);
    } catch { /* The in-memory session still works. */ }
  }

  private account(session: Session) {
    if (session.expiry * 1000 <= Date.now()) return;
    const access = [session.namespaces[this.chain], session.namespaces[this.namespace]].filter(Boolean);
    for (const scope of access) {
      const account = scope.accounts.find((value) => value.startsWith(this.chain + ":"));
      if (account && this.methods.every((method) => scope.methods.includes(method))) {
        return account.slice(this.chain.length + 1);
      }
    }
  }

  async ready() {
    if (this.client) return;
    if (window.location.origin !== this.settings.origin) throw new Error("Open the configured INVOXA origin to connect a wallet.");
    const client = await clientFor(this.settings);
    if (this.client) return;
    this.client = client;
    try {
      const storage = this.settings.purpose === "checkout" ? localStorage : sessionStorage;
      this.topic = storage.getItem("invoxa.wc.topic.v3:" + scope(this.settings) + ":" + this.settings.projectId) ?? undefined;
    }
    catch { /* Storage may be disabled in private browsing. */ }
    client.on("session_update", this.notify);
    client.on("session_delete", this.notify);
    client.on("session_expire", this.notify);
  }

  current() {
    const client = this.client;
    if (!client || !this.topic || !client.session.keys.includes(this.topic)) return;
    const session = client.session.get(this.topic);
    const address = this.account(session);
    return address ? { address, session } : undefined;
  }

  choose(wallet: WalletChoice) {
    if (this.state.open && walletOptions(this.settings.chainId).some((option) => option.id === wallet)) this.selection = wallet;
  }

  returnWallet() {
    const session = this.current()?.session;
    return session ? approvedWallet(this.settings.chainId, session.peer.metadata.name) : undefined;
  }

  async open(wallet?: WalletChoice) {
    if (this.state.open) return;
    const attempt = ++this.attempt;
    this.selection = undefined;
    this.rememberTopic();
    this.set({ open: true, step: "relay" });
    if (wallet) this.choose(wallet);
    try {
      await this.ready();
      if (attempt !== this.attempt) return;
      const client = this.client!;
      this.rememberTopic();
      const relay = client.core.relayer;
      if (!relay.connected) await bounded(relay.transportOpen(), 8_000, "WalletConnect relay is unavailable. Try again.");
      if (attempt !== this.attempt) return;
      this.set({ open: true, step: "proposal" });
      // This WalletConnect proposal requests one exact chain and the methods needed by INVOXA.
      const { uri, approval } = await bounded(client.connect({ optionalNamespaces: {
        [this.namespace]: { chains: [this.chain], methods: this.methods, events: this.events },
      } }), 18_000, "WalletConnect could not create a pairing. Try again.");
      if (!uri) throw new Error("WalletConnect did not return a pairing code. Try again.");
      if (attempt === this.attempt) this.set({ open: true, uri });
      void bounded(approval(), 180_000, "The wallet pairing expired. Generate a new QR code.").then(async (session) => {
        if (attempt !== this.attempt) {
          await client.disconnect({ topic: session.topic, reason: { code: 6000, message: "Pairing cancelled" } }).catch(() => {});
          return;
        }
        if (!this.account(session)) throw new Error("This wallet did not approve the required testnet and signing methods.");
        if (this.selection && approvedWallet(this.settings.chainId, session.peer.metadata.name)?.id !== this.selection) {
          await client.disconnect({ topic: session.topic, reason: { code: 6000, message: "Wallet selection did not match" } }).catch(() => {});
          throw new Error("The connected wallet did not match your selection. Choose the same wallet and try again.");
        }
        this.rememberTopic(session.topic);
        this.set(closed);
      }).catch((error: unknown) => {
        if (attempt === this.attempt) this.set({ open: true, error: pairingError(error) });
      });
    } catch (error) {
      if (attempt === this.attempt) this.set({ open: true, error: pairingError(error) });
    }
  }

  close() {
    this.attempt++;
    if (this.state.open) this.set(closed);
  }

  async request<T>(address: string, method: string, params: unknown): Promise<T> {
    const current = this.current();
    if (!this.client || !current || (this.namespace === "tron" ? current.address !== address : current.address.toLowerCase() !== address.toLowerCase()) || !this.methods.includes(method)) {
      throw new Error("The wallet session changed. Reconnect it on the invoice network.");
    }
    // The SDK otherwise launches a global, previously stored wallet URI on request.
    // INVOXA only offers explicit, allowlisted return links in the current flow.
    const { WALLETCONNECT_DEEPLINK_CHOICE } = await import("@walletconnect/sign-client");
    await this.client.core.storage.removeItem(WALLETCONNECT_DEEPLINK_CHOICE);
    return bounded(this.client.request<T>({
      chainId: this.chain, topic: current.session.topic, request: { method, params },
    }), 180_000, "The wallet did not respond. Return to INVOXA and try again.");
  }
}

function pairingError(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  if (/reject|declin/i.test(text)) return "The wallet declined the request. Try again when ready.";
  if (/expired|testnet|WalletConnect relay|could not create a pairing|did not return a pairing code|wallet did not match/i.test(text)) return text;
  return "WalletConnect could not connect. Check your network or try another supported wallet.";
}

export function walletPairing(settings: PairingSettings) {
  const key = settings.origin + "|" + settings.projectId + "|" + scope(settings);
  let pairing = pairings.get(key);
  if (!pairing) {
    pairing = new WalletPairing(settings);
    pairings.set(key, pairing);
  }
  return pairing;
}
