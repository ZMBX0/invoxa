import type { ChainId } from "@/lib/blockchain/networks";

export type PaymentTerms = Readonly<{
  reference: string;
  chainId: ChainId;
  token: string;
  recipient: string;
  payer: string;
  amountAtomic: string;
}>;

export type PaymentVerification =
  | { status: "pending"; observed?: "not_seen" | "included"; hash?: string }
  | { status: "failed" | "needs_review"; reason: string; associated: boolean }
  | { status: "verified"; hash: string; logIndex: number; block: string; confirmedAt: Date };

export const checkout = Object.freeze({
  message: "Online payments are currently unavailable for this invoice.",
});
