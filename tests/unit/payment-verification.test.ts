import { describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, erc20Abi, encodeEventTopics, type Hex } from "viem";
import { TronWeb, Types, utils } from "tronweb";
import { networks, nileId } from "../../lib/blockchain/networks";

const rpc = vi.hoisted(() => ({
  getChainId: vi.fn(), getTransaction: vi.fn(), getTransactionReceipt: vi.fn(), getBlock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("viem", async (load) => ({
  ...(await load<typeof import("viem")>()), createPublicClient: () => rpc,
}));

import { baseData, tronIntent, verifyDirectPayment } from "../../lib/payments/verify";

const hash = ("0x" + "a".repeat(64)) as Hex;
const block = ("0x" + "b".repeat(64)) as Hex;
const payer = "0x1111111111111111111111111111111111111111";
const recipient = "0x2222222222222222222222222222222222222222";
const base = { chainId: 84532, token: networks[84532].token, payer, recipient,
  reference: "d".repeat(64), amountAtomic: "999001" } as const;

function fixture() {
  const transaction = { hash, from: payer, to: base.token, input: baseData(base), value: 0n, blockHash: block };
  const log = { address: base.token, logIndex: 2, data: encodeAbiParameters([{ type: "uint256" }], [BigInt(base.amountAtomic)]),
    topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from: payer, to: recipient } }) };
  const receipt = { transactionHash: hash, status: "success", blockNumber: 100n, blockHash: block, logs: [log] };
  rpc.getChainId.mockResolvedValue(84532);
  rpc.getTransaction.mockResolvedValue(transaction);
  rpc.getTransactionReceipt.mockResolvedValue(receipt);
  rpc.getBlock.mockResolvedValue({ hash: block, number: 100n, timestamp: 1_700_000_000n });
  return { transaction, log, receipt };
}

describe("direct testnet payment proofs", () => {
  it("matches a finalized Base transfer to the exact invoice attempt", async () => {
    fixture();
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "verified", hash, logIndex: 2, block: "100" });
    expect(await verifyDirectPayment(hash, { ...base, reference: "c".repeat(64) })).toMatchObject({
      status: "needs_review", associated: false,
    });
    expect(await verifyDirectPayment(hash, { ...base, amountAtomic: "999002" })).toMatchObject({ status: "needs_review" });
  });

  it("rejects wrong networks, non-final or noncanonical receipts and payments that reverted", async () => {
    const { receipt } = fixture();
    rpc.getBlock.mockResolvedValueOnce({ number: 99n });
    expect(await verifyDirectPayment(hash, base)).toEqual({ status: "pending" });
    rpc.getBlock.mockResolvedValueOnce({ number: 100n }).mockResolvedValueOnce({ hash: ("0x" + "9".repeat(64)) });
    expect(await verifyDirectPayment(hash, base)).toEqual({ status: "pending" });
    rpc.getTransactionReceipt.mockResolvedValueOnce({ ...receipt, status: "reverted" });
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "failed" });
    rpc.getChainId.mockResolvedValueOnce(8453);
    await expect(verifyDirectPayment(hash, base)).rejects.toMatchObject({ code: "rpc_network_mismatch" });
    expect(await verifyDirectPayment(hash, { ...base, chainId: 8453 })).toMatchObject({ status: "needs_review" });
  });

  it("requires one exact event from the configured token", async () => {
    const { receipt, log } = fixture();
    rpc.getTransactionReceipt.mockResolvedValueOnce({ ...receipt, logs: [log, log] });
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "needs_review", associated: true });
    rpc.getTransactionReceipt.mockResolvedValueOnce({ ...receipt, logs: [{ ...log, address: recipient }] });
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "needs_review", associated: true });
  });

  it("validates Nile signed protobuf bytes, payer, recipient, amount and attempt memo", () => {
    const payerHex = "41" + "11".repeat(20);
    const recipientHex = "41" + "22".repeat(20);
    const token = networks[nileId].token;
    const terms = { ...base, chainId: nileId, token, payer: TronWeb.address.fromHex(payerHex),
      recipient: TronWeb.address.fromHex(recipientHex) } as const;
    const raw_data = {
      contract: [{
        parameter: { value: { owner_address: payerHex,
          contract_address: TronWeb.address.toHex(token).toLowerCase(), data: baseData(base).slice(2, -64) },
          type_url: "type.googleapis.com/protocol.TriggerSmartContract" },
        type: Types.ContractType.TriggerSmartContract,
      }],
      ref_block_bytes: "0001", ref_block_hash: "01".repeat(8), expiration: 1_700_000_050_000,
      timestamp: 1_700_000_000_000, fee_limit: 50_000_000, data: terms.reference,
    };
    const pb = utils.transaction.txJsonToPb({ raw_data });
    const transaction = { visible: false, raw_data, raw_data_hex: utils.transaction.txPbToRawDataHex(pb),
      txID: utils.transaction.txPbToTxID(pb).replace(/^0x/, "") };
    expect(tronIntent(transaction, terms)).toBe(true);
    expect(tronIntent(transaction, { ...terms, payer: terms.recipient })).toBe(false);
    expect(tronIntent(transaction, { ...terms, reference: "0".repeat(64) })).toBe(false);
    expect(tronIntent({ ...transaction, raw_data: { ...raw_data, data: "a".repeat(64) } }, terms)).toBe(false);
    expect(tronIntent({ ...transaction, txID: "a".repeat(64) }, terms)).toBe(false);
  });
});
