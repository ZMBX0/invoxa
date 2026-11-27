import type { Address, Hex } from "viem";

type Account = { address: Address; chainId: number | undefined };

export interface MobileWalletRuntime {
  account(): Account | undefined;
  subscribe(listener: () => void): () => void;
  pickerOpen(): boolean;
  openPicker(): Promise<void>;
  closePicker(): Promise<void>;
  switchNetwork(): Promise<void>;
  sendPayment?(address: Address, token: Address, data: Hex): Promise<Hex>;
  sign(address: Address, message: string): Promise<Hex>;
}

type Phase = "idle" | "loading" | "picker" | "waiting" | "signing" | "verifying" | "retry";
type Snapshot = { phase: Phase; error?: string };
type Attempt = { stage: "connect" | "sign"; expiresAt: number };

const idle: Snapshot = { phase: "idle" };
const attemptDuration = 10 * 60 * 1000;

type Dependencies = {
  chainId: number;
  load(): Promise<MobileWalletRuntime>;
  visible(): boolean;
  read(): string | null;
  save(value: string | null): void;
  challenge(address: Address): Promise<string>;
  verify(signature: Hex): Promise<void>;
  complete(): void;
};

export function createMobileSignIn(deps: Dependencies) {
  let state = idle;
  let attempt: Attempt | undefined;
  let generation = 0;
  let signing = false;
  let runtime: MobileWalletRuntime | undefined;
  let unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();

  function update(next: Snapshot) {
    if (state.phase === next.phase && state.error === next.error) return;
    state = next;
    listeners.forEach((listener) => listener());
  }

  function save(next?: Attempt) {
    attempt = next;
    deps.save(next ? JSON.stringify(next) : null);
  }

  function reset() {
    generation++;
    signing = false;
    save();
  }

  function failed(message: string) {
    reset();
    update({ phase: "retry", error: message });
  }

  function message(cause: unknown, fallback: string) {
    if (cause instanceof Error && /reject|denied|cancelled|canceled/i.test(cause.message)) {
      return "The wallet request was declined. You can try again.";
    }
    return cause instanceof Error && cause.message ? cause.message : fallback;
  }

  async function authenticate(wallet: MobileWalletRuntime, address: Address) {
    signing = true;
    const run = generation;
    save({ stage: "sign", expiresAt: Date.now() + attemptDuration });
    update({ phase: "signing" });
    const stillActive = () => generation === run;
    const currentAccountMatches = () => {
      const account = wallet.account();
      return account?.address.toLowerCase() === address.toLowerCase() && account.chainId === deps.chainId;
    };

    try {
      if (wallet.account()?.chainId !== deps.chainId) await wallet.switchNetwork();
      if (!stillActive()) return;
      if (!currentAccountMatches()) throw new Error("Switch to the required network and use the same account to continue.");
      const challenge = await deps.challenge(address);
      if (!stillActive()) return;
      if (!currentAccountMatches()) throw new Error("Your wallet account or network changed. Start sign-in again.");
      const signature = await wallet.sign(address, challenge);
      if (!stillActive()) return;
      if (!currentAccountMatches()) throw new Error("Your wallet account or network changed. Start sign-in again.");
      update({ phase: "verifying" });
      await deps.verify(signature);
      if (!stillActive()) return;
      reset();
      deps.complete();
    } catch (cause) {
      if (stillActive()) failed(message(cause, "Wallet sign-in failed. Please try again."));
    }
  }

  function resume() {
    if (!attempt || signing || !runtime || state.phase === "loading") return;
    if (attempt.expiresAt <= Date.now()) {
      failed("This connection attempt expired. Choose a wallet to try again.");
      void runtime.closePicker().catch(() => {});
      return;
    }
    if (runtime.pickerOpen()) {
      update({ phase: "picker" });
      return;
    }
    const account = runtime.account();
    if (account && deps.visible()) {
      void authenticate(runtime, account.address);
    } else {
      update({ phase: "waiting" });
    }
  }

  async function load(run: number) {
    const timer = setTimeout(() => {
      if (generation === run) failed("Mobile wallet setup timed out. Check your connection and try again.");
    }, 25_000);
    let wallet: MobileWalletRuntime;
    try {
      wallet = await deps.load();
    } finally {
      clearTimeout(timer);
    }
    if (generation !== run) return;
    runtime = wallet;
    unsubscribe ??= wallet.subscribe(resume);
    return wallet;
  }

  async function start() {
    if (signing || state.phase === "loading" || state.phase === "picker") return;
    const run = ++generation;
    save({ stage: "connect", expiresAt: Date.now() + attemptDuration });
    update({ phase: "loading" });
    try {
      const wallet = await load(run);
      if (!wallet) return;
      const account = wallet.account();
      if (account && deps.visible()) {
        void authenticate(wallet, account.address);
        return;
      }
      update({ phase: "picker" });
      await wallet.openPicker();
      if (generation === run) resume();
    } catch (cause) {
      if (generation === run) failed(message(cause, "Unable to open the wallet list. Please try again."));
    }
  }

  function restore() {
    if (attempt || signing) return;
    try {
      const saved = JSON.parse(deps.read() ?? "null") as Partial<Attempt> | null;
      if (!saved || (saved.stage !== "connect" && saved.stage !== "sign")
        || typeof saved.expiresAt !== "number" || saved.expiresAt <= Date.now()
        || saved.expiresAt > Date.now() + attemptDuration) {
        deps.save(null);
        return;
      }
      if (saved.stage === "sign") {
        failed("The page was reloaded during signing. Continue to request a fresh signature.");
        return;
      }
      const run = ++generation;
      save({ stage: "connect", expiresAt: saved.expiresAt });
      update({ phase: "loading" });
      void load(run).then((wallet) => {
        if (!wallet) return;
        update({ phase: "waiting" });
        resume();
      }).catch((cause) => {
        if (generation === run) failed(message(cause, "Could not restore the wallet session."));
      });
    } catch {
      deps.save(null);
    }
  }

  return {
    snapshot: () => state,
    serverSnapshot: () => idle,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    restore,
    resume,
    start,
    cancel() {
      if (state.phase === "verifying") return;
      reset();
      update(idle);
      void runtime?.closePicker().catch(() => {});
    },
    detach() {
      unsubscribe?.();
      unsubscribe = undefined;
      generation++;
      attempt = undefined;
      signing = false;
      state = idle;
    },
  };
}
