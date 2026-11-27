"use client";

import { isAddress, stringToHex, type Hex } from "viem";
import type { MobileWalletRuntime } from "@/lib/auth/mobile-wallet";
import type { EvmChainId } from "@/lib/blockchain/networks";
import { walletPairing, type PairingPurpose } from "./walletconnect-pairing";

type Settings = { purpose?: PairingPurpose; chainId: EvmChainId; origin: string; projectId: string };

export async function getMobileWallet(settings: Settings): Promise<MobileWalletRuntime> {
  const pair = walletPairing(settings);
  await pair.ready();

  return {
    account() {
      const address = pair.current()?.address;
      return address && isAddress(address) ? { address, chainId: settings.chainId } : undefined;
    },
    subscribe: pair.subscribe,
    pickerOpen: () => pair.snapshot().open,
    openPicker: () => pair.open(),
    async closePicker() { pair.close(); },
    async switchNetwork() {
      throw new Error("Reconnect the wallet and approve the requested Base network.");
    },
    sendPayment(address, token, data) {
      if (settings.chainId !== 84532) throw new Error("Payments require Base Sepolia.");
      return pair.request<Hex>(address, "eth_sendTransaction", [{
        from: address, to: token, data, value: "0x0", chainId: "0x14a34",
      }]);
    },
    sign: (address, message) => pair.request<Hex>(address, "personal_sign", [stringToHex(message), address]),
  };
}
