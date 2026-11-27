import type { Types } from "tronweb";

export const nileFields = [
  "txID", "raw_data_hex", "visible", "fee_limit", "expiration", "timestamp",
  "ref_block_bytes", "ref_block_hash", "data", "contract", "Permission_id", "other_raw_data", "return_shape",
] as const;
export type NileField = typeof nileFields[number];

type Fields = Record<string, unknown>;
const object = (value: unknown): Fields | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Fields : undefined;
const normalizeHex = (value: unknown) => typeof value === "string" ? value.replace(/^0x/i, "").toLowerCase() : "";
const txId = /^[0-9a-f]{64}$/;
const same = (x: unknown, y: unknown): boolean => {
  if (x === y) return true;
  if (Array.isArray(x) && Array.isArray(y)) return x.length === y.length && x.every((value, index) => same(value, y[index]));
  const a = object(x);
  const b = object(y);
  return !!a && !!b && Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
};

export function readNileApproval(value: unknown, prepared: Types.Transaction) {
  const result = object(value);
  const transaction = object(result?.transaction) ?? object(result?.signedTransaction) ?? result;
  const changes: NileField[] = [];
  const raw = object(transaction?.raw_data);
  const original = prepared.raw_data as unknown as Fields;

  if (transaction?.txID !== undefined && transaction.txID !== prepared.txID) changes.push("txID");
  if (transaction?.raw_data_hex !== undefined && transaction.raw_data_hex !== prepared.raw_data_hex) changes.push("raw_data_hex");
  if (transaction?.visible !== undefined && transaction.visible !== prepared.visible) changes.push("visible");
  if (raw) {
    for (const field of ["fee_limit", "expiration", "timestamp", "ref_block_bytes", "ref_block_hash", "data", "contract"] as const) {
      if (!same(raw[field], original[field])) changes.push(field);
    }
    const permission = (raw: Fields) => Array.isArray(raw.contract) ? object(raw.contract[0])?.Permission_id : undefined;
    if (!same(permission(raw), permission(original))) changes.push("Permission_id");
    if (Object.keys(raw).some(field => !Object.hasOwn(original, field))) changes.push("other_raw_data");
  }
  const rawSignature = transaction?.signature ?? result?.signature ?? (result ? undefined : value);
  const signature = normalizeHex(Array.isArray(rawSignature) && rawSignature.length === 1 ? rawSignature[0] : rawSignature);
  const hash = normalizeHex(transaction?.txID ?? transaction?.txid ?? transaction?.result ?? value);
  if (/^[0-9a-f]{130}$/.test(signature)) {
    // Some wallet bridges serialize metadata differently. The server checks the actual signature
    // against the canonical original or the one supported fee-only variant.
    const feeLimit = typeof raw?.fee_limit === "number" && Number.isSafeInteger(raw.fee_limit) ? raw.fee_limit : undefined;
    const changedBody = txId.test(hash) && hash !== prepared.txID;
    if (changedBody && (!txId.test(hash) || feeLimit === undefined || !changes.includes("fee_limit")
      || changes.some(field => !["txID", "raw_data_hex", "visible", "fee_limit"].includes(field)))) {
      return { changes, error: "The wallet changed the signed Nile instructions. Check its activity before trying again." } as const;
    }
    return { changes, hash: txId.test(hash) ? hash : prepared.txID, signature,
      feeLimit: changedBody ? feeLimit : undefined } as const;
  }
  if (signature === "" && hash === prepared.txID) return { changes, hash } as const;
  return { changes: changes.length ? changes : ["return_shape"] as NileField[],
    error: "The wallet did not return the expected Nile authorization. Check its activity before trying again." } as const;
}
