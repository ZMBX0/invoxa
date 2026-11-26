import type { Address, Hash } from "viem";
import type { ChainId } from "@/lib/blockchain/networks";

export type PaymentTerms = Readonly<{
  reference: string;
  chainId: ChainId;
  token: Address;
  recipient: Address;
  amountAtomic: bigint;
}>;

export type PaymentVerification =
  | { status: "pending" | "not_found" }
  | { status: "failed" | "needs_review"; reason: string }
  | {
      status: "verified";
      reference: string;
      chainId: ChainId;
      token: Address;
      recipient: Address;
      payer: Address;
      amountAtomic: bigint;
      transactionHash: Hash;
      logIndex: number;
      blockNumber: bigint;
    };

export interface PaymentAdapter {
  verify(providerPaymentId: string, expected: PaymentTerms): Promise<PaymentVerification>;
}

// Keep the checkout closed until a verified provider adapter is explicitly wired.
export const checkout = Object.freeze({
  state: "disabled",
  message: "Online payments are currently unavailable for this invoice.",
} as const);
