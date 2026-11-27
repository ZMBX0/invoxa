import { describe, expect, it } from "vitest";
import { approvedWallet, walletOptions } from "@/components/wallet/wallet-routes";
import { nileId } from "@/lib/blockchain/networks";

describe("wallet return routes", () => {
  it("only offers TokenPocket and excludes EVM wallet routes on Nile", () => {
    expect(walletOptions(nileId).map(({ id }) => id)).toEqual(["tokenpocket"]);
    expect(approvedWallet(nileId, "MetaMask")).toBeUndefined();
    expect(approvedWallet(nileId, "Rainbow Wallet")).toBeUndefined();
    expect(approvedWallet(nileId, "TokenPocket Wallet")?.scheme).toBe("tpoutside://");
  });

  it("only uses allowlisted wallet routes on Base", () => {
    expect(approvedWallet(84532, "MetaMask")?.scheme).toBe("metamask://");
    expect(approvedWallet(84532, "TokenPocket")).toBeUndefined();
    expect(approvedWallet(84532, "Unknown wallet")).toBeUndefined();
  });
});
