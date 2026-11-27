import "server-only";
import { createHash } from "node:crypto";
import { TronWeb, utils, type Types } from "tronweb";
import { createPublicClient, decodeFunctionData, encodeFunctionData, parseAbi, erc20Abi, http, isAddressEqual, parseEventLogs, type Address, type Hex } from "viem";
import { networks, nileId, nileChainId } from "@/lib/blockchain/networks";
import { tronHex } from "@/lib/blockchain/tron-address";
import { AppError } from "@/lib/http";
import type { PaymentTerms, PaymentVerification } from "./adapter";

const transfer = erc20Abi.find((item) => item.type === "event" && item.name === "Transfer")!;
const transferTopic = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
// MetaMask Delegation Framework, verified deployment used by sponsored Base Sepolia payments.
const delegationManager = "0xdb9b1e94b5b69df7e401ddbede43491141047db3";
const metaMaskDelegateCode = "0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b";
const redeemedDelegationTopic = "0x40dadaa36c6c2e3d7317e24757451ffb2d603d875f0ad5e92c5dd156573b1873";
const redeemAbi = parseAbi(["function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)"]);

function delegatedBaseCall(data: Hex, terms: PaymentTerms) {
  try {
    const { args: [permissions, modes, calls] } = decodeFunctionData({ abi: redeemAbi, data });
    const expected = "0x" + terms.token.slice(2) + "0".repeat(64) + baseData(terms).slice(2);
    return permissions.length === 1 && permissions[0] !== "0x"
      && modes.length === 1 && modes[0] === "0x" + "0".repeat(64)
      && calls.length === 1 && calls[0].toLowerCase() === expected.toLowerCase()
      && encodeFunctionData({ abi: redeemAbi, args: [permissions, modes, calls] }).toLowerCase() === data.toLowerCase();
  } catch { return false; }
}
const nileRpc = "https://nile.trongrid.io";
const pending = { status: "pending" } as const;
const mismatch = (reason: string, associated = false) => ({ status: "needs_review", reason, associated }) as const;
const reverted = { status: "failed", reason: "The transaction reverted on-chain.", associated: true } as const;

export function baseData(terms: PaymentTerms): Hex {
  return (encodeFunctionData({
    abi: erc20Abi, functionName: "transfer", args: [terms.recipient as Address, BigInt(terms.amountAtomic)],
  }) + terms.reference) as Hex;
}

export function baseClient() {
  return createPublicClient({
    chain: networks[84532].chain,
    transport: http(process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org", { timeout: 8000, retryCount: 0 }),
  });
}

async function verifyBase(hash: Hex, terms: PaymentTerms): Promise<PaymentVerification> {
  const chain = baseClient();
  if (await chain.getChainId() !== 84532 || terms.chainId !== 84532 || terms.token !== networks[84532].token) {
    throw new AppError(503, "rpc_network_mismatch", "Base Sepolia verification is unavailable.");
  }
  const tx = await chain.getTransaction({ hash }).catch((error: Error) => {
    if (error.name === "TransactionNotFoundError") return null;
    throw error;
  });
  if (!tx) return { ...pending, observed: "not_seen" };
  const direct = tx.to && isAddressEqual(tx.to, terms.token as Address)
    && isAddressEqual(tx.from, terms.payer as Address) && tx.input.toLowerCase() === baseData(terms).toLowerCase();
  const delegated = tx.to && isAddressEqual(tx.to, delegationManager) && delegatedBaseCall(tx.input, terms);
  if (tx.hash !== hash || tx.value !== 0n || (!direct && !delegated)) {
    return mismatch("This transaction cannot be matched to the invoice. Do not pay again until the recipient checks the transaction ID.");
  }
  const receipt = await chain.getTransactionReceipt({ hash }).catch((error: Error) => {
    if (error.name === "TransactionReceiptNotFoundError") return null;
    throw error;
  });
  if (!receipt || receipt.transactionHash !== hash || receipt.blockHash !== tx.blockHash) return { ...pending, observed: "not_seen" };
  const finalized = await chain.getBlock({ blockTag: "finalized" });
  const included = { ...pending, observed: "included" } as const;
  const isFinal = receipt.blockNumber <= finalized.number;
  const block = await chain.getBlock({ blockNumber: receipt.blockNumber });
  if (block.hash !== receipt.blockHash) return included;
  if (receipt.status !== "success") return isFinal ? reverted : included;
  if (delegated) {
    const approvals = receipt.logs.filter((entry) =>
      isAddressEqual(entry.address, delegationManager) && entry.topics[0] === redeemedDelegationTopic);
    const root = "0x" + terms.payer.slice(2).padStart(64, "0");
    const redeemer = "0x" + tx.from.slice(2).padStart(64, "0");
    const code = await chain.getCode({ address: terms.payer as Address, blockNumber: receipt.blockNumber });
    if (approvals.length !== 1 || approvals[0].topics[1]?.toLowerCase() !== root.toLowerCase()
      || approvals[0].topics[2]?.toLowerCase() !== redeemer.toLowerCase() || code?.toLowerCase() !== metaMaskDelegateCode) {
      return isFinal ? mismatch("The sponsored transaction could not be attributed to the supported MetaMask account.", true) : included;
    }
  }
  const logs = parseEventLogs({ abi: [transfer], logs: receipt.logs.filter((log) =>
    isAddressEqual(log.address, terms.token as Address)) });
  const log = logs[0];
  if (logs.length !== 1 || log.logIndex === null || !isAddressEqual(log.args.from, terms.payer as Address)
    || !isAddressEqual(log.args.to, terms.recipient as Address) || log.args.value !== BigInt(terms.amountAtomic)) {
    return isFinal ? mismatch("Finalized receipt does not contain one exact USDC transfer.", true) : included;
  }
  if (!isFinal) return { ...included, hash };
  return { status: "verified", hash, logIndex: log.logIndex, block: block.number.toString(), confirmedAt: new Date(Number(block.timestamp) * 1000) };
}

async function indexedBaseHashes(terms: PaymentTerms, started: Date) {
  const query = new URLSearchParams({ type: "ERC-20", filter: "from", token: terms.token });
  try {
    const res = await fetch("https://base-sepolia.blockscout.com/api/v2/addresses/" + encodeURIComponent(terms.payer)
      + "/token-transfers?" + query, { cache: "no-store", signal: AbortSignal.timeout(4500) });
    if (!res.ok) return [];
    const rows = await res.json() as { items?: { from?: { hash?: string }; to?: { hash?: string };
      token?: { address_hash?: string }; total?: { value?: string }; timestamp?: string; transaction_hash?: string }[] };
    if (!Array.isArray(rows.items)) return [];
    const hashes = rows.items.filter(item =>
      item.from?.hash?.toLowerCase() === terms.payer && item.to?.hash?.toLowerCase() === terms.recipient
      && item.token?.address_hash?.toLowerCase() === terms.token && item.total?.value === terms.amountAtomic
      && Date.parse(item.timestamp ?? "") >= started.getTime() - 5000)
      .map(item => item.transaction_hash?.toLowerCase()).filter((hash): hash is Hex => !!hash && /^0x[0-9a-f]{64}$/.test(hash));
    return [...new Set(hashes)].slice(0, 5);
  } catch { return []; }
}

// The index is used only to locate hashes. The Base RPC still verifies the exact payment and finality.
export async function findRecentBasePayment(terms: PaymentTerms, started?: Date): Promise<PaymentVerification> {
  const chain = baseClient();
  if (terms.chainId !== 84532 || terms.token !== networks[84532].token || await chain.getChainId() !== 84532) {
    throw new AppError(503, "rpc_network_mismatch", "Base Sepolia verification is unavailable.");
  }
  const indexed = started ? await indexedBaseHashes(terms, started) : [];
  const hashes = indexed.length ? indexed : await recentRpcHashes(chain, terms);
  const results = await Promise.all(hashes.map((hash) => verifyBase(hash, terms)));
  const verified = results.filter((result) => result.status === "verified");
  if (verified.length > 1) return mismatch("Multiple matching transfers were found. Ask the recipient to review this payment.", true);
  const included = results.filter(result => result.status === "pending" && result.hash);
  if (included.length > 1 || (included.length && verified.length)) return { ...pending, observed: "included" };
  return verified[0] ?? included[0] ?? { ...pending, observed: "not_seen" };
}

async function recentRpcHashes(chain: ReturnType<typeof baseClient>, terms: PaymentTerms) {
  const tip = await chain.getBlockNumber();
  const first = tip >= 1_000n ? tip - 999n : 0n;
  // The public Base RPC limits eth_getLogs to 200 blocks per call.
  const queries = [];
  for (let fromBlock = first; fromBlock <= tip; fromBlock += 200n) {
    const toBlock = fromBlock + 199n < tip ? fromBlock + 199n : tip;
    queries.push(chain.getLogs({
      address: terms.token as Address, event: transfer, strict: true,
      args: { from: terms.payer as Address, to: terms.recipient as Address },
      fromBlock, toBlock,
    }));
  }
  const logs = (await Promise.all(queries)).flat();
  return [...new Set(logs.filter((entry) => entry.args.value === BigInt(terms.amountAtomic))
    .map((entry) => entry.transactionHash))].reverse().slice(0, 5);
}

export async function nilePost<T>(path: string, body: object) {
  const response = await fetch(nileRpc + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(process.env.TRON_NILE_API_KEY
      ? { "TRON-PRO-API-KEY": process.env.TRON_NILE_API_KEY } : {}) },
    body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new AppError(503, "tron_rpc_unavailable", "TRON Nile is temporarily unavailable.");
  return await response.json() as T;
}

async function assertNile() {
  const data = await nilePost<{ result?: string }>("/jsonrpc", { jsonrpc: "2.0", method: "eth_chainId", params: [], id: 1 });
  if (data.result !== nileChainId) throw new AppError(503, "rpc_network_mismatch", "TRON Nile verification is unavailable.");
}

type ChainTransaction = Types.Transaction & {
  ret?: { contractRet?: string }[];
  raw_data: Types.Transaction["raw_data"] & { data?: string };
};
type NileLog = { address: string; topics: string[]; data: string };
type TransactionInfo = {
  id?: string; blockNumber?: number; blockTimeStamp?: number; result?: string; receipt?: { result?: string };
  log?: NileLog[];
};

export function nileTransferIndex(entries: NileLog[], terms: PaymentTerms) {
  const token = tronHex(terms.token).slice(2);
  const logs = entries.map((log, index) => ({ ...log, index })).filter((log) =>
    log.address.toLowerCase().replace(/^41(?=[0-9a-f]{40}$)/, "") === token
      && log.topics[0]?.toLowerCase() === transferTopic);
  const log = logs[0];
  if (logs.length === 1 && log.topics.length === 3
    && log.topics[1].toLowerCase() === tronHex(terms.payer).slice(2).padStart(64, "0")
    && log.topics[2].toLowerCase() === tronHex(terms.recipient).slice(2).padStart(64, "0")
    && log.data.toLowerCase() === BigInt(terms.amountAtomic).toString(16).padStart(64, "0")) return log.index;
}

export function tronIntent(transaction: ChainTransaction, terms: PaymentTerms) {
  try {
    const [call] = transaction.raw_data.contract;
    const value = call.parameter.value as unknown as Record<string, unknown>;
    const computedHash = createHash("sha256").update(Buffer.from(transaction.raw_data_hex, "hex")).digest("hex");
    // txCheck confirms the displayed JSON encodes the same protobuf that is signed.
    return /^[0-9a-f]+$/i.test(transaction.raw_data_hex) && computedHash === transaction.txID
      && utils.transaction.txCheck(transaction)
      && transaction.raw_data.contract.length === 1 && call.type === "TriggerSmartContract"
      && transaction.raw_data.data?.toLowerCase() === terms.reference
      && value.owner_address === tronHex(terms.payer) && value.contract_address === tronHex(terms.token)
      && !value.call_value && !value.call_token_value && !value.token_id
      && value.data === "a9059cbb" + tronHex(terms.recipient).slice(2).padStart(64, "0")
        + BigInt(terms.amountAtomic).toString(16).padStart(64, "0");
  } catch { return false; }
}

export async function buildNileTransaction(terms: PaymentTerms) {
  await assertNile();
  const client = new TronWeb({ fullHost: nileRpc, headers: process.env.TRON_NILE_API_KEY
    ? { "TRON-PRO-API-KEY": process.env.TRON_NILE_API_KEY } : {} });
  const built = await client.transactionBuilder.triggerSmartContract(terms.token, "transfer(address,uint256)", {
    feeLimit: 50_000_000,
  }, [
    { type: "address", value: terms.recipient }, { type: "uint256", value: terms.amountAtomic },
  ], terms.payer);
  if (!built.result?.result || !built.transaction) {
    throw new AppError(409, "tron_transfer_unavailable", "Nile could not prepare the transfer. Check your USDT and TRX balances.");
  }
  const extended = await client.transactionBuilder.extendExpiration(built.transaction, 240);
  const transaction = await client.transactionBuilder.addUpdateData(extended, terms.reference, "hex");
  if (!tronIntent(transaction, terms)) throw new AppError(503, "invalid_tron_transaction", "The Nile request could not be validated.");
  return transaction;
}

export function bindNileApproval(original: Types.Transaction, hash: string, signature: string, feeLimit?: number) {
  let transaction = original;
  if (hash !== original.txID) {
    if (!Number.isSafeInteger(feeLimit) || !feeLimit || feeLimit < 1 || feeLimit > (original.raw_data.fee_limit ?? 0)) {
      throw new AppError(409, "signed_transaction_changed", "The wallet changed the payment or raised its approved fee limit.");
    }
    const raw_data = { ...original.raw_data, fee_limit: feeLimit };
    const pb = utils.transaction.txJsonToPb({ ...original, raw_data });
    transaction = { ...original, raw_data, raw_data_hex: utils.transaction.txPbToRawDataHex(pb),
      txID: utils.transaction.txPbToTxID(pb).replace(/^0x/, "") };
  }
  if (transaction.txID !== hash) throw new AppError(409, "signed_transaction_changed", "The wallet changed more than the supported fee field.");
  return { ...transaction, signature: [signature] } as Types.SignedTransaction;
}

export async function checkNileApproval(signed: Types.SignedTransaction) {
  await assertNile();
  const result = await nilePost<{ result?: { code?: string }; permission?: { threshold?: number };
    current_weight?: number; transaction?: { txid?: string } }>("/wallet/getsignweight", signed);
  if (result.transaction?.txid?.toLowerCase() !== signed.txID || !result.permission?.threshold
    || (result.current_weight ?? 0) < result.permission.threshold || ![undefined, "ENOUGH_PERMISSION"].includes(result.result?.code)) {
    throw new AppError(409, "invalid_wallet_signature", "Nile could not verify this wallet's signature and permission for the prepared transfer.");
  }
}

export async function broadcastNile(signed: ChainTransaction, terms: PaymentTerms, boundId: string) {
  if (signed.txID !== boundId || !tronIntent(signed, terms)) {
    throw new AppError(409, "signed_transaction_changed", "The wallet changed the payment instructions.");
  }
  await assertNile();
  const result = await nilePost<{ result?: boolean; code?: string }>("/wallet/broadcasttransaction", signed);
  if (!result.result && result.code !== "DUP_TRANSACTION_ERROR") {
    const message = result.code === "TRANSACTION_EXPIRATION_ERROR" || result.code === "TAPOS_ERROR"
      ? "Nile rejected the expired wallet approval. INVOXA will check the original transaction before unlocking a retry."
      : "Nile did not accept the signed payment. Check the wallet's activity before retrying.";
    throw new AppError(409, "broadcast_failed", message);
  }
}

async function findNileBroadcast(terms: PaymentTerms, start: number, expiration: number): Promise<PaymentVerification | undefined> {
  const query = new URLSearchParams({ only_confirmed: "true", only_from: "true", contract_address: terms.token,
    min_timestamp: String(start), max_timestamp: String(expiration), limit: "50" });
  const response = await fetch(nileRpc + "/v1/accounts/" + encodeURIComponent(terms.payer) + "/transactions/trc20?" + query, {
    headers: process.env.TRON_NILE_API_KEY ? { "TRON-PRO-API-KEY": process.env.TRON_NILE_API_KEY } : {},
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  const list = await response.json() as { success?: boolean; meta?: { fingerprint?: string };
    data?: { from: string; to: string; value: string; transaction_id: string }[] };
  if (!response.ok || !list.success || !Array.isArray(list.data)) {
    throw new AppError(503, "tron_rpc_unavailable", "Nile could not check for another wallet submission.");
  }
  const hashes = [...new Set(list.data.filter(row => row.from === terms.payer && row.to === terms.recipient
    && row.value === terms.amountAtomic && /^[0-9a-f]{64}$/.test(row.transaction_id)).map(row => row.transaction_id))];
  if (hashes.length > 5 || list.meta?.fingerprint) return mismatch("Nile returned multiple possible payments. Ask the recipient to review them.");
  const proofs = await Promise.all(hashes.map(hash => verifyNile(hash, terms)));
  const exact = proofs.filter(proof => proof.status === "verified");
  if (exact.length === 1 && proofs.every(proof => proof.status !== "pending")) return exact[0];
  if (proofs.some(proof => proof.status === "pending") && exact.length <= 1) return { ...pending, observed: "included" };
  if (hashes.length) return mismatch("A Nile transfer may match the payer and amount but could not be uniquely tied to this invoice. Ask the recipient to review it.");
}

async function verifyNile(hash: string, terms: PaymentTerms, expiration?: number, start?: number): Promise<PaymentVerification> {
  await assertNile();
  if (terms.chainId !== nileId || terms.token !== networks[nileId].token) return mismatch("Unexpected Nile token.");
  const [tx, receipt] = await Promise.all([
    nilePost<ChainTransaction>("/walletsolidity/gettransactionbyid", { value: hash }),
    nilePost<TransactionInfo>("/walletsolidity/gettransactioninfobyid", { value: hash }),
  ]);
  if (!tx.txID || !receipt.id) {
    if (tx.txID === hash || receipt.id === hash) return { ...pending, observed: "included" };
    const full = await nilePost<Partial<ChainTransaction>>("/wallet/gettransactionbyid", { value: hash });
    if (full.txID === hash) return { ...pending, observed: "included" };
    if (expiration && expiration <= Date.now()) {
      const head = await nilePost<{ block_header?: { raw_data?: { timestamp?: number } } }>("/walletsolidity/getnowblock", {});
      const time = head.block_header?.raw_data?.timestamp;
      if (typeof time === "number" && time >= expiration) {
        // Recheck after reading the solidified head so a lagging first lookup cannot unlock another attempt.
        const confirmed = await nilePost<Partial<ChainTransaction>>("/walletsolidity/gettransactionbyid", { value: hash });
        if (confirmed.txID === hash) return { ...pending, observed: "included" };
        if (Object.keys(full).length === 0 && Object.keys(confirmed).length === 0) {
          const recovered = await findNileBroadcast(terms, start ?? expiration - 300_000, expiration);
          return recovered ?? { status: "failed", reason: "The Nile approval expired without a payment on-chain. You can try again.", associated: false };
        }
      }
    }
    return { ...pending, observed: "not_seen" };
  }
  if (tx.txID !== hash || receipt.id !== hash || !tronIntent(tx, terms)) {
    return mismatch("The solidified transaction does not match the invoice payment.");
  }
  if (tx.ret?.length !== 1 || tx.ret[0].contractRet !== "SUCCESS" || receipt.receipt?.result !== "SUCCESS"
    || (receipt.result && receipt.result !== "SUCCESS")) return reverted;
  const logIndex = nileTransferIndex(receipt.log ?? [], terms);
  if (logIndex === undefined || !Number.isSafeInteger(receipt.blockNumber) || !Number.isSafeInteger(receipt.blockTimeStamp)) {
    return mismatch("Solidified receipt does not contain one exact USDT transfer.", true);
  }
  return { status: "verified", hash, logIndex, block: String(receipt.blockNumber), confirmedAt: new Date(receipt.blockTimeStamp!) };
}

export function verifyDirectPayment(hash: string, terms: PaymentTerms, expiration?: number, start?: number): Promise<PaymentVerification> {
  if (terms.chainId === 84532 && /^0x[0-9a-f]{64}$/.test(hash)) return verifyBase(hash as Hex, terms);
  if (terms.chainId === nileId && /^[0-9a-f]{64}$/.test(hash)) return verifyNile(hash, terms, expiration, start);
  return Promise.resolve(mismatch("Invalid testnet transaction ID."));
}
