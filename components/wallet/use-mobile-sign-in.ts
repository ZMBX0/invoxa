"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { EvmChainId } from "@/lib/blockchain/networks";
import { createMobileSignIn } from "@/lib/auth/mobile-wallet";
import { mutate } from "@/lib/client-api";

function sessionStorageValue(key: string, next?: string | null) {
  try {
    if (next === undefined) return window.sessionStorage.getItem(key);
    if (next === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, next);
  } catch {
    // Private browsing may block storage. The current page can still complete sign-in.
  }
  return null;
}

export function useMobileSignIn(chainId: EvmChainId, origin: string, projectId?: string) {
  const flow = useMemo(() => {
    const key = "invoxa.walletconnect.login.v1." + chainId + "." + projectId;
    return createMobileSignIn({
      chainId,
      async load() {
        if (!projectId) throw new Error("Mobile wallet connection is not configured.");
        const { getMobileWallet } = await import("./walletconnect-runtime");
        return getMobileWallet({ chainId, origin, projectId });
      },
      visible: () => document.visibilityState === "visible",
      read: () => sessionStorageValue(key),
      save: (next) => { sessionStorageValue(key, next); },
      async challenge(address) {
        const result = await mutate<{ message: string }>("/api/auth/challenge", { address });
        return result.message;
      },
      async verify(signature) { await mutate("/api/auth/verify", { signature }); },
      complete: () => window.location.replace("/overview"),
    });
  }, [chainId, origin, projectId]);

  useEffect(() => {
    if (!projectId) return;
    flow.restore();
    document.addEventListener("visibilitychange", flow.resume);
    window.addEventListener("pageshow", flow.resume);
    window.addEventListener("focus", flow.resume);
    return () => {
      document.removeEventListener("visibilitychange", flow.resume);
      window.removeEventListener("pageshow", flow.resume);
      window.removeEventListener("focus", flow.resume);
      flow.detach();
    };
  }, [flow, projectId]);

  const state = useSyncExternalStore(flow.subscribe, flow.snapshot, flow.serverSnapshot);
  return { state, start: flow.start, cancel: flow.cancel };
}
