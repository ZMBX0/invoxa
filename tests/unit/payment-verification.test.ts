import { describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, erc20Abi, encodeEventTopics, encodeFunctionData, parseAbi, type Hex } from "viem";
import { TronWeb, Types, utils } from "tronweb";
import { networks, nileChainId, nileId } from "../../lib/blockchain/networks";
import { readNileApproval } from "../../lib/payments/nile-approval";

const rpc = vi.hoisted(() => ({
  getChainId: vi.fn(), getTransaction: vi.fn(), getTransactionReceipt: vi.fn(), getBlock: vi.fn(), getCode: vi.fn(), getLogs: vi.fn(), getBlockNumber: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("viem", async (load) => ({
  ...(await load<typeof import("viem")>()), createPublicClient: () => rpc,
}));

import { baseData, bindNileApproval, findRecentBasePayment, nileTransferIndex, tronIntent, verifyDirectPayment } from "../../lib/payments/verify";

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
    expect(await verifyDirectPayment(hash, base)).toEqual({ status: "pending", observed: "included", hash });
    rpc.getBlock.mockResolvedValueOnce({ number: 100n }).mockResolvedValueOnce({ hash: ("0x" + "9".repeat(64)) });
    expect(await verifyDirectPayment(hash, base)).toEqual({ status: "pending", observed: "included" });
    rpc.getTransactionReceipt.mockResolvedValueOnce({ ...receipt, status: "reverted" });
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "failed" });
    rpc.getChainId.mockResolvedValueOnce(8453);
    await expect(verifyDirectPayment(hash, base)).rejects.toMatchObject({ code: "rpc_network_mismatch" });
    expect(await verifyDirectPayment(hash, { ...base, chainId: 8453 })).toMatchObject({ status: "needs_review" });
  });

  it("verifies a single sponsored MetaMask call with the exact reference and payer", async () => {
    const { transaction, receipt, log } = fixture();
    const to = "0xdb9b1e94b5b69df7e401ddbede43491141047db3";
    const abi = parseAbi(["function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)"]);
    const mode = ("0x" + "0".repeat(64)) as Hex;
    const call = (base.token + "0".repeat(64) + baseData(base).slice(2)) as Hex;
    const calldata = (calls: Hex[], executionMode = mode) => encodeFunctionData({ abi, args: [["0x12"], [executionMode], calls] });
    const wrapped = { ...transaction, from: recipient, to, input: calldata([call]) };
    const redeemed = { address: to, topics: [
      "0x40dadaa36c6c2e3d7317e24757451ffb2d603d875f0ad5e92c5dd156573b1873",
      "0x" + payer.slice(2).padStart(64, "0"),
      "0x" + recipient.slice(2).padStart(64, "0"),
    ] };
    rpc.getTransaction.mockResolvedValue(wrapped);
    rpc.getTransactionReceipt.mockResolvedValue({ ...receipt, logs: [log, redeemed] });
    rpc.getCode.mockResolvedValue("0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b");
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "verified" });
    expect(await verifyDirectPayment(hash, { ...base, reference: "e".repeat(64) })).toMatchObject({ status: "needs_review" });
    rpc.getTransaction.mockResolvedValueOnce({ ...wrapped, input: calldata([call, call]) });
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "needs_review" });
    rpc.getTransaction.mockResolvedValueOnce({ ...wrapped, input: calldata([call], ("0x01" + "0".repeat(62)) as Hex) });
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "needs_review" });
    rpc.getCode.mockResolvedValueOnce("0x00");
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "needs_review", associated: true });
    rpc.getTransactionReceipt.mockResolvedValueOnce({ ...receipt, logs: [log] });
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "needs_review", associated: true });
  });

  it("discovers a recent Base payment only when exact proof exists", async () => {
    fixture();
    rpc.getBlockNumber.mockResolvedValue(2_000n);
    rpc.getLogs.mockResolvedValue([{ transactionHash: hash, args: { value: BigInt(base.amountAtomic) } }]);
    expect(await findRecentBasePayment(base)).toMatchObject({ status: "verified", hash });
    expect(rpc.getLogs).toHaveBeenCalledWith(expect.objectContaining({
      args: { from: payer, to: recipient }, fromBlock: 1_001n, toBlock: 1_200n,
    }));
    expect(rpc.getLogs).toHaveBeenCalledWith(expect.objectContaining({ fromBlock: 1_801n, toBlock: 2_000n }));
    expect(await findRecentBasePayment({ ...base, reference: "e".repeat(64) })).toEqual({ status: "pending", observed: "not_seen" });
  });

  it("recovers an older indexed Base hash only with independently verified invoice calldata", async () => {
    const { receipt } = fixture();
    const started = new Date("2026-11-27T19:58:00Z");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [{
      from: { hash: payer }, to: { hash: recipient }, token: { address_hash: base.token },
      total: { value: base.amountAtomic }, timestamp: "2026-11-27T19:58:52Z", transaction_hash: hash,
    }] })));
    try {
      rpc.getBlock.mockResolvedValueOnce({ number: receipt.blockNumber - 1n });
      expect(await findRecentBasePayment(base, started)).toEqual({ status: "pending", observed: "included", hash });
      expect(await findRecentBasePayment(base, started)).toMatchObject({ status: "verified", hash });
      expect(await findRecentBasePayment({ ...base, reference: "e".repeat(64) }, started))
        .toEqual({ status: "pending", observed: "not_seen" });
    } finally { vi.unstubAllGlobals(); }
  });

  it("requires one exact event from the configured token", async () => {
    const { receipt, log } = fixture();
    rpc.getTransactionReceipt.mockResolvedValueOnce({ ...receipt, logs: [log, log] });
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "needs_review", associated: true });
    rpc.getTransactionReceipt.mockResolvedValueOnce({ ...receipt, logs: [{ ...log, address: recipient }] });
    expect(await verifyDirectPayment(hash, base)).toMatchObject({ status: "needs_review", associated: true });
  });

  it("distinguishes unbroadcast Nile transactions from inclusion and safe expiry", async () => {
    const id = "a".repeat(64);
    const expiration = Date.now() - 1000;
    const terms = { ...base, chainId: nileId, token: networks[nileId].token } as const;
    let full = {};
    let seenAfterHead = {};
    let solidTime = expiration - 1;
    let readHead = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === "/jsonrpc") return Response.json({ result: nileChainId });
      if (path.startsWith("/v1/accounts/")) return Response.json({ success: true, data: [] });
      if (path === "/wallet/gettransactionbyid") return Response.json(full);
      if (path === "/walletsolidity/getnowblock") {
        readHead = true;
        return Response.json({ block_header: { raw_data: { timestamp: solidTime } } });
      }
      if (path === "/walletsolidity/gettransactionbyid" && readHead) return Response.json(seenAfterHead);
      return Response.json({});
    }));
    try {
      expect(await verifyDirectPayment(id, terms, expiration)).toEqual({ status: "pending", observed: "not_seen" });
      full = { txID: id };
      expect(await verifyDirectPayment(id, terms, expiration)).toEqual({ status: "pending", observed: "included" });
      full = {};
      solidTime = expiration + 1000;
      readHead = false;
      seenAfterHead = { txID: id };
      expect(await verifyDirectPayment(id, terms, expiration)).toEqual({ status: "pending", observed: "included" });
      readHead = false;
      seenAfterHead = {};
      expect(await verifyDirectPayment(id, terms, expiration)).toMatchObject({ status: "failed", associated: false });
    } finally { vi.unstubAllGlobals(); }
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

    const signature = "9".repeat(130);
    const normalized = readNileApproval({ transaction: { ...transaction, txID: "0X" + transaction.txID.toUpperCase(),
      raw_data_hex: "0x" + transaction.raw_data_hex.toUpperCase(), signature: ["0x" + signature] } }, transaction);
    expect(normalized).toMatchObject({ hash: transaction.txID, signature, changes: ["txID", "raw_data_hex"] });

    const adjustedRaw = { ...raw_data, fee_limit: 45_000_000 };
    const changed = utils.transaction.txJsonToPb({ raw_data: adjustedRaw });
    const adjusted = { ...transaction, raw_data: adjustedRaw, raw_data_hex: utils.transaction.txPbToRawDataHex(changed),
      txID: utils.transaction.txPbToTxID(changed).replace(/^0x/, ""), signature: [signature] };
    const parsed = readNileApproval(adjusted, transaction);
    expect(parsed).toMatchObject({ hash: adjusted.txID, feeLimit: 45_000_000, changes: ["txID", "raw_data_hex", "fee_limit"] });
    expect(bindNileApproval(transaction, adjusted.txID, signature, 45_000_000)).toEqual(adjusted);
    expect(() => bindNileApproval(transaction, adjusted.txID, signature, 55_000_000)).toThrow();
    expect(() => bindNileApproval(transaction, adjusted.txID, signature, 44_000_000)).toThrow();
    expect(readNileApproval({ ...adjusted, raw_data: { ...adjustedRaw, data: "0".repeat(64) } }, transaction))
      .toMatchObject({ error: expect.any(String), changes: ["txID", "raw_data_hex", "fee_limit", "data"] });

    const log = { address: TronWeb.address.toHex(token).slice(2).toLowerCase(), topics: [
      "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      payerHex.slice(2).padStart(64, "0"), recipientHex.slice(2).padStart(64, "0"),
    ], data: BigInt(terms.amountAtomic).toString(16).padStart(64, "0") };
    expect(nileTransferIndex([log], terms)).toBe(0);
    expect(nileTransferIndex([log, log], terms)).toBeUndefined();
    expect(nileTransferIndex([log], { ...terms, amountAtomic: "1" })).toBeUndefined();
  });
});
