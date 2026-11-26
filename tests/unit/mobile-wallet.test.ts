import { describe, expect, it, vi } from "vitest";
import { createMobileSignIn, type MobileWalletRuntime } from "@/lib/auth/mobile-wallet";
import { reownProjectId } from "@/lib/walletconnect/config";

const address = "0x0000000000000000000000000000000000000001";
const address2 = "0x0000000000000000000000000000000000000002";
const signature = "0x1234";
const chainId = 84532;

function fixture(saved?: string) {
  let value = saved ?? null;
  let visible = true;
  let open = false;
  let current: ReturnType<MobileWalletRuntime["account"]>;
  let change = () => {};

  const wallet: MobileWalletRuntime = {
    account: () => current,
    subscribe(listener) { change = listener; return () => { change = () => {}; }; },
    pickerOpen: () => open,
    openPicker: vi.fn(async () => { open = true; change(); }),
    closePicker: vi.fn(async () => { open = false; change(); }),
    switchNetwork: vi.fn(async () => { if (current) current = { ...current, chainId }; }),
    sign: vi.fn<MobileWalletRuntime["sign"]>(async () => signature),
  };

  const complete = vi.fn();
  const verify = vi.fn(async () => {});
  const challenge = vi.fn(async () => "server-issued SIWE message");
  const flow = createMobileSignIn({
    chainId,
    load: async () => wallet,
    visible: () => visible,
    read: () => value,
    save: (next) => { value = next; },
    challenge,
    verify,
    complete,
  });
  return {
    wallet, flow, complete, verify, challenge, stored: () => value,
    active(next: boolean) { visible = next; flow.resume(); },
    closePicker() { open = false; change(); },
    connected(next: ReturnType<MobileWalletRuntime["account"]>) { current = next; change(); },
  };
}

describe("WalletConnect mobile sign-in", () => {
  it("opens the wallet picker and starts one SIWE request after returning to the foreground", async () => {
    const f = fixture();
    await f.flow.start();
    expect(f.flow.snapshot().phase).toBe("picker");
    expect(f.wallet.openPicker).toHaveBeenCalledOnce();
    f.active(false);
    f.connected({ address, chainId: 1 });
    f.closePicker();
    expect(f.flow.snapshot().phase).toBe("waiting");
    expect(f.challenge).not.toHaveBeenCalled();

    f.active(true);
    f.flow.resume();
    await vi.waitFor(() => expect(f.complete).toHaveBeenCalledOnce());
    expect(f.wallet.switchNetwork).toHaveBeenCalledOnce();
    expect(f.challenge).toHaveBeenCalledExactlyOnceWith(address);
    expect(f.wallet.sign).toHaveBeenCalledExactlyOnceWith(address, "server-issued SIWE message");
    expect(f.verify).toHaveBeenCalledExactlyOnceWith(signature);
    expect(f.stored()).toBeNull();
  });

  it("recovers an incomplete connection on reload", async () => {
    const f = fixture(JSON.stringify({ stage: "connect", expiresAt: Date.now() + 50000 }));
    f.connected({ address, chainId });
    f.flow.restore();
    await vi.waitFor(() => expect(f.complete).toHaveBeenCalledOnce());
    expect(f.wallet.openPicker).not.toHaveBeenCalled();
  });

  it("asks for an explicit retry after reloading during signing", async () => {
    const f = fixture(JSON.stringify({ stage: "sign", expiresAt: Date.now() + 50000 }));
    f.connected({ address, chainId });
    f.flow.restore();
    expect(f.flow.snapshot().phase).toBe("retry");
    expect(f.challenge).not.toHaveBeenCalled();
    await f.flow.start();
    await vi.waitFor(() => expect(f.complete).toHaveBeenCalledOnce());
  });

  it("ignores expired or malformed attempts", () => {
    for (const saved of ["invalid", JSON.stringify({ stage: "connect", expiresAt: Date.now() - 1 })]) {
      const f = fixture(saved);
      f.flow.restore();
      expect(f.flow.snapshot().phase).toBe("idle");
      expect(f.stored()).toBeNull();
    }
  });

  it("offers retry on rejection without sending a verification request", async () => {
    const f = fixture();
    f.connected({ address, chainId });
    vi.mocked(f.wallet.sign).mockRejectedValueOnce(new Error("User rejected the request"));
    await f.flow.start();
    await vi.waitFor(() => expect(f.flow.snapshot()).toMatchObject({ phase: "retry", error: expect.stringContaining("declined") }));
    f.flow.resume();
    expect(f.wallet.sign).toHaveBeenCalledOnce();
    expect(f.verify).not.toHaveBeenCalled();
  });

  it("ignores a late wallet response after cancellation", async () => {
    const f = fixture();
    f.connected({ address, chainId });
    let resolve!: (value: typeof signature) => void;
    vi.mocked(f.wallet.sign).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await f.flow.start();
    await vi.waitFor(() => expect(f.wallet.sign).toHaveBeenCalledOnce());
    f.flow.cancel();
    resolve(signature);
    await Promise.resolve();
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.flow.snapshot().phase).toBe("idle");
  });

  it("rejects a signature when the connected wallet account changes", async () => {
    const f = fixture();
    f.connected({ address, chainId });
    vi.mocked(f.wallet.sign).mockImplementationOnce(async () => {
      f.connected({ address: address2, chainId });
      return signature;
    });
    await f.flow.start();
    await vi.waitFor(() => expect(f.flow.snapshot()).toMatchObject({ phase: "retry", error: expect.stringContaining("changed") }));
    expect(f.verify).not.toHaveBeenCalled();
  });

  it("fails closed when no valid Reown project ID is configured", () => {
    expect(reownProjectId(undefined)).toBeUndefined();
    expect(reownProjectId("not-an-id")).toBeUndefined();
    expect(reownProjectId(" " + "c".repeat(32))).toBe("c".repeat(32));
  });
});
